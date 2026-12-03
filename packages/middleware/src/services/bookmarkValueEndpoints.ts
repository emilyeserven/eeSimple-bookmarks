import { and, eq } from "drizzle-orm";
import type {
  Bookmark,
  ChoicesItem,
  SectionEntry,
  SetBookmarkChoicesInput,
  SetBookmarkProgressInput,
  UpdateBookmarkSectionInput,
} from "@eesimple/types";
import { resolveChoiceValues, setSectionCompleted, setSectionFavorite } from "@eesimple/types";
import { db } from "@/db";
import {
  bookmarkChoicesValues,
  bookmarkProgressValues,
  bookmarkSectionsValues,
  bookmarks,
  customProperties,
} from "@/db/schema";
import { invalidateBookmarkCache } from "@/services/bookmarkCache";
import { getBookmark } from "@/services/bookmarkCrud";
import { recomputeCalculatedValues, recomputeDerivedProgress, type Tx } from "@/services/bookmarkWrites";
import { NotFoundError, ValidationError } from "@/utils/errors";

/**
 * Single-value write endpoints for a bookmark's custom-property values. Unlike the whole-bookmark
 * `PATCH /api/bookmarks/:id` — where sending `sectionsValues` / `progressValues` / `choicesValues`
 * REPLACES every value of that type on the bookmark — each function here touches exactly one
 * (bookmark, property) row, so an external caller (an LLM, a script) can mark one section read or
 * set one status without first reading and resending everything else.
 */

/** Whether `sections` holds an entry (tier-1 or child) with id `entryId`. */
export function sectionsContainEntry(sections: SectionEntry[], entryId: string): boolean {
  return sections.some(entry => entry.id === entryId
    || (entry.children ?? []).some(child => child.id === entryId));
}

/** Apply a {@link UpdateBookmarkSectionInput} patch to one sections list. */
export function applySectionPatch(
  sections: SectionEntry[],
  entryId: string,
  patch: UpdateBookmarkSectionInput,
): SectionEntry[] {
  let next = sections;
  if (patch.completed !== undefined) next = setSectionCompleted(next, entryId, patch.completed);
  if (patch.isFavorite !== undefined) next = setSectionFavorite(next, entryId, patch.isFavorite);
  return next;
}

/** Bump `updatedAt`; returns false when the bookmark doesn't exist. */
async function touchBookmark(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx.update(bookmarks).set({
    updatedAt: new Date(),
  }).where(eq(bookmarks.id, id)).returning({
    id: bookmarks.id,
  });
  return row !== undefined;
}

/** Load a custom property and require it to be of `type`, else 404 / 400. */
async function requireProperty(tx: Tx, propertyId: string, type: string) {
  const [prop] = await tx.select({
    id: customProperties.id,
    name: customProperties.name,
    type: customProperties.type,
    choicesItems: customProperties.choicesItems,
    itemInItemsSourcePropertyId: customProperties.itemInItemsSourcePropertyId,
  }).from(customProperties).where(eq(customProperties.id, propertyId));
  if (!prop) throw new NotFoundError("Custom property");
  if (prop.type !== type) {
    throw new ValidationError(`Property "${prop.name}" is a ${prop.type} property, not ${type}`);
  }
  return prop;
}

/** Re-read the hydrated bookmark after a committed write, invalidating the match cache first. */
async function finish(id: string): Promise<Bookmark> {
  invalidateBookmarkCache();
  const bookmark = await getBookmark(id);
  if (!bookmark) throw new NotFoundError("Bookmark");
  return bookmark;
}

/**
 * Set `completed` and/or `isFavorite` on one section entry, found by id across all of the bookmark's
 * sections properties (or only `propertyId`'s, when given). Completing a tier-1 entry cascades to
 * its children; any Progress property derived from these sections is recomputed.
 */
export async function updateBookmarkSection(
  id: string,
  sectionId: string,
  patch: UpdateBookmarkSectionInput,
  propertyId?: string,
): Promise<Bookmark> {
  await db.transaction(async (tx) => {
    if (!(await touchBookmark(tx, id))) throw new NotFoundError("Bookmark");
    const rows = await tx.select({
      propertyId: bookmarkSectionsValues.propertyId,
      sections: bookmarkSectionsValues.sections,
    }).from(bookmarkSectionsValues).where(propertyId
      ? and(eq(bookmarkSectionsValues.bookmarkId, id), eq(bookmarkSectionsValues.propertyId, propertyId))
      : eq(bookmarkSectionsValues.bookmarkId, id));
    const owners = rows.filter(row => sectionsContainEntry(row.sections as SectionEntry[], sectionId));
    if (owners.length === 0) throw new NotFoundError("Section");
    if (owners.length > 1) {
      throw new ValidationError("Section id is ambiguous across sections properties; pass propertyId", {
        sectionId,
      });
    }
    const owner = owners[0];
    await tx.update(bookmarkSectionsValues).set({
      sections: applySectionPatch(owner.sections as SectionEntry[], sectionId, patch),
    }).where(and(eq(bookmarkSectionsValues.bookmarkId, id), eq(bookmarkSectionsValues.propertyId, owner.propertyId)));
    await recomputeDerivedProgress(tx, id);
  });
  return finish(id);
}

/**
 * Upsert one itemInItems (progress) value. `total` defaults to the stored total; a first write must
 * supply it. Refused when the property is derived from an exhaustive sections list — that value is
 * recomputed from the sections on every write, so the caller should complete sections instead.
 */
export async function setBookmarkProgress(
  id: string,
  propertyId: string,
  input: SetBookmarkProgressInput,
): Promise<Bookmark> {
  await db.transaction(async (tx) => {
    if (!(await touchBookmark(tx, id))) throw new NotFoundError("Bookmark");
    const prop = await requireProperty(tx, propertyId, "itemInItems");
    if (prop.itemInItemsSourcePropertyId) {
      const [source] = await tx.select({
        exhaustive: bookmarkSectionsValues.exhaustive,
        sections: bookmarkSectionsValues.sections,
      }).from(bookmarkSectionsValues).where(and(
        eq(bookmarkSectionsValues.bookmarkId, id),
        eq(bookmarkSectionsValues.propertyId, prop.itemInItemsSourcePropertyId),
      ));
      if (source?.exhaustive && (source.sections as SectionEntry[]).length > 0) {
        throw new ValidationError(
          `Property "${prop.name}" is derived from this bookmark's sections; mark sections complete instead`,
        );
      }
    }
    const [existing] = await tx.select({
      total: bookmarkProgressValues.total,
    }).from(bookmarkProgressValues).where(and(
      eq(bookmarkProgressValues.bookmarkId, id),
      eq(bookmarkProgressValues.propertyId, propertyId),
    ));
    const total = input.total ?? existing?.total;
    if (total === undefined) throw new ValidationError("total is required when the bookmark has no progress value yet");
    await tx.insert(bookmarkProgressValues).values({
      bookmarkId: id,
      propertyId,
      current: input.current,
      total,
    }).onConflictDoUpdate({
      target: [bookmarkProgressValues.bookmarkId, bookmarkProgressValues.propertyId],
      // textOverride/autoSpace are left as stored.
      set: {
        current: input.current,
        total,
      },
    });
    await recomputeCalculatedValues(tx, id);
  });
  return finish(id);
}

/**
 * Replace one choices property's selection (e.g. Content Status). Entries may be option slugs or
 * labels; an unknown entry is a 400 listing the valid options. An empty array clears the value.
 */
export async function setBookmarkChoices(
  id: string,
  propertyId: string,
  input: SetBookmarkChoicesInput,
): Promise<Bookmark> {
  await db.transaction(async (tx) => {
    if (!(await touchBookmark(tx, id))) throw new NotFoundError("Bookmark");
    const prop = await requireProperty(tx, propertyId, "choices");
    const items = (prop.choicesItems ?? []) as ChoicesItem[];
    const {
      values, unknown,
    } = resolveChoiceValues(items, input.values);
    if (unknown.length > 0) {
      throw new ValidationError(
        `Unknown option(s) for "${prop.name}": ${unknown.join(", ")}. Valid: ${items.map(item => item.value).join(", ")}`,
      );
    }
    const where = and(eq(bookmarkChoicesValues.bookmarkId, id), eq(bookmarkChoicesValues.propertyId, propertyId));
    if (values.length === 0) {
      await tx.delete(bookmarkChoicesValues).where(where);
      return;
    }
    await tx.insert(bookmarkChoicesValues).values({
      bookmarkId: id,
      propertyId,
      values,
    }).onConflictDoUpdate({
      target: [bookmarkChoicesValues.bookmarkId, bookmarkChoicesValues.propertyId],
      set: {
        values,
      },
    });
  });
  return finish(id);
}
