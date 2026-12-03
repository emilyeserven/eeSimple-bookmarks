import { and, eq, inArray, or } from "drizzle-orm";
import type {
  Bookmark,
  BookmarkReadingState,
  ChoicesItem,
  SectionEntry,
  SetBookmarkChoicesInput,
  SetBookmarkProgressInput,
  UpdateBookmarkSectionInput,
  UpdateBookmarkSectionsInput,
} from "@eesimple/types";
import {
  flattenReadingSections,
  nextUnreadSectionId,
  resolveChoiceValues,
  sectionIdsUpTo,
  setSectionCompleted,
  setSectionFavorite,
} from "@eesimple/types";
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
import { CONTENT_STATUS_SLUG } from "@/services/customPropertyRelations";
import { NotFoundError, ValidationError } from "@/utils/errors";

/**
 * Single-value write endpoints (plus a compact read) for a bookmark's custom-property values.
 * Unlike the whole-bookmark `PATCH /api/bookmarks/:id` — where sending `sectionsValues` /
 * `progressValues` / `choicesValues` REPLACES every value of that type on the bookmark — each write
 * here touches only the (bookmark, property) rows it names, so an external caller (an LLM, a script)
 * can mark sections read or set one status without reading and resending everything else.
 * Properties are addressed by id **or slug** (e.g. `content-status`).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `sections` holds an entry (tier-1 or child) with id `entryId`. */
export function sectionsContainEntry(sections: SectionEntry[], entryId: string): boolean {
  return sections.some(entry => entry.id === entryId
    || (entry.children ?? []).some(child => child.id === entryId));
}

/** Apply a {@link UpdateBookmarkSectionInput} patch to each of `entryIds` in one sections list. */
export function applySectionPatch(
  sections: SectionEntry[],
  entryIds: string | string[],
  patch: UpdateBookmarkSectionInput,
): SectionEntry[] {
  let next = sections;
  for (const entryId of Array.isArray(entryIds) ? entryIds : [entryIds]) {
    if (patch.completed !== undefined) next = setSectionCompleted(next, entryId, patch.completed);
    if (patch.isFavorite !== undefined) next = setSectionFavorite(next, entryId, patch.isFavorite);
  }
  return next;
}

interface SectionsRow {
  propertyId: string;
  sections: SectionEntry[];
}

/**
 * Group `ids` by the sections row that holds each one. Throws 404 naming the missing ids, or 400
 * when an id appears in more than one sections property (the caller should pass `propertyId`).
 */
export function groupSectionIdsByRow(rows: SectionsRow[], ids: string[]): Map<SectionsRow, string[]> {
  const groups = new Map<SectionsRow, string[]>();
  const missing: string[] = [];
  for (const id of ids) {
    const owners = rows.filter(row => sectionsContainEntry(row.sections, id));
    if (owners.length === 0) {
      missing.push(id);
      continue;
    }
    if (owners.length > 1) {
      throw new ValidationError("Section id is ambiguous across sections properties; pass propertyId", {
        sectionId: id,
      });
    }
    groups.set(owners[0], [...(groups.get(owners[0]) ?? []), id]);
  }
  if (missing.length > 0) throw new NotFoundError("Section", `Section not found: ${missing.join(", ")}`);
  return groups;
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

/** Load a custom property by id or slug and require it to be of `type`, else 404 / 400. */
async function requireProperty(tx: Tx, ref: string, type: string) {
  const [prop] = await tx.select({
    id: customProperties.id,
    name: customProperties.name,
    type: customProperties.type,
    choicesItems: customProperties.choicesItems,
    itemInItemsSourcePropertyId: customProperties.itemInItemsSourcePropertyId,
  }).from(customProperties).where(UUID_RE.test(ref)
    ? or(eq(customProperties.id, ref), eq(customProperties.slug, ref))
    : eq(customProperties.slug, ref));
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

/** Shared core of the one- and many-section writes. */
async function patchSections(
  id: string,
  resolveIds: (rows: SectionsRow[]) => string[],
  patch: UpdateBookmarkSectionInput,
  propertyRef?: string,
): Promise<Bookmark> {
  await db.transaction(async (tx) => {
    if (!(await touchBookmark(tx, id))) throw new NotFoundError("Bookmark");
    const propertyId = propertyRef ? (await requireProperty(tx, propertyRef, "sections")).id : undefined;
    const rows = (await tx.select({
      propertyId: bookmarkSectionsValues.propertyId,
      sections: bookmarkSectionsValues.sections,
    }).from(bookmarkSectionsValues).where(propertyId
      ? and(eq(bookmarkSectionsValues.bookmarkId, id), eq(bookmarkSectionsValues.propertyId, propertyId))
      : eq(bookmarkSectionsValues.bookmarkId, id))).map(row => ({
      propertyId: row.propertyId,
      sections: row.sections as SectionEntry[],
    }));
    for (const [row, ids] of groupSectionIdsByRow(rows, resolveIds(rows))) {
      await tx.update(bookmarkSectionsValues).set({
        sections: applySectionPatch(row.sections, ids, patch),
      }).where(and(eq(bookmarkSectionsValues.bookmarkId, id), eq(bookmarkSectionsValues.propertyId, row.propertyId)));
    }
    await recomputeDerivedProgress(tx, id);
  });
  return finish(id);
}

/**
 * Set `completed` and/or `isFavorite` on one section entry, found by id across all of the bookmark's
 * sections properties (or only `propertyRef`'s). Completing a tier-1 entry cascades to its
 * children; any Progress property derived from these sections is recomputed.
 */
export async function updateBookmarkSection(
  id: string,
  sectionId: string,
  patch: UpdateBookmarkSectionInput,
  propertyRef?: string,
): Promise<Bookmark> {
  return patchSections(id, () => [sectionId], patch, propertyRef);
}

/** Resolve an {@link UpdateBookmarkSectionsInput}'s `ids` / `upTo` against the bookmark's rows. */
export function resolveSectionsTarget(rows: SectionsRow[], input: UpdateBookmarkSectionsInput): string[] {
  if ((input.ids === undefined) === (input.upTo === undefined)) {
    throw new ValidationError("Give exactly one of ids or upTo");
  }
  if (input.ids) return [...new Set(input.ids)];
  const upTo = input.upTo as string;
  const owners = rows.filter(row => sectionsContainEntry(row.sections, upTo));
  if (owners.length === 0) throw new NotFoundError("Section", `Section not found: ${upTo}`);
  if (owners.length > 1) {
    throw new ValidationError("Section id is ambiguous across sections properties; pass propertyId", {
      sectionId: upTo,
    });
  }
  return sectionIdsUpTo(owners[0].sections, upTo);
}

/**
 * Mark several section entries complete (or incomplete) in one write: an explicit `ids` list, or
 * every entry up to and including `upTo`. All-or-nothing — an unknown id fails the whole write.
 */
export async function updateBookmarkSections(
  id: string,
  input: UpdateBookmarkSectionsInput,
  propertyRef?: string,
): Promise<Bookmark> {
  return patchSections(id, rows => resolveSectionsTarget(rows, input), {
    completed: input.completed ?? true,
  }, propertyRef);
}

/**
 * Upsert one itemInItems (progress) value. `total` defaults to the stored total; a first write must
 * supply it. Refused when the property is derived from an exhaustive sections list — that value is
 * recomputed from the sections on every write, so the caller should complete sections instead.
 */
export async function setBookmarkProgress(
  id: string,
  propertyRef: string,
  input: SetBookmarkProgressInput,
): Promise<Bookmark> {
  await db.transaction(async (tx) => {
    if (!(await touchBookmark(tx, id))) throw new NotFoundError("Bookmark");
    const prop = await requireProperty(tx, propertyRef, "itemInItems");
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
      eq(bookmarkProgressValues.propertyId, prop.id),
    ));
    const total = input.total ?? existing?.total;
    if (total === undefined) throw new ValidationError("total is required when the bookmark has no progress value yet");
    await tx.insert(bookmarkProgressValues).values({
      bookmarkId: id,
      propertyId: prop.id,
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
  propertyRef: string,
  input: SetBookmarkChoicesInput,
): Promise<Bookmark> {
  await db.transaction(async (tx) => {
    if (!(await touchBookmark(tx, id))) throw new NotFoundError("Bookmark");
    const prop = await requireProperty(tx, propertyRef, "choices");
    const items = (prop.choicesItems ?? []) as ChoicesItem[];
    const {
      values, unknown,
    } = resolveChoiceValues(items, input.values);
    if (unknown.length > 0) {
      throw new ValidationError(
        `Unknown option(s) for "${prop.name}": ${unknown.join(", ")}. Valid: ${items.map(item => item.value).join(", ")}`,
      );
    }
    const where = and(eq(bookmarkChoicesValues.bookmarkId, id), eq(bookmarkChoicesValues.propertyId, prop.id));
    if (values.length === 0) {
      await tx.delete(bookmarkChoicesValues).where(where);
      return;
    }
    await tx.insert(bookmarkChoicesValues).values({
      bookmarkId: id,
      propertyId: prop.id,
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

interface ReadingProperty {
  id: string;
  name: string;
  slug: string | null;
  choicesItems: unknown;
  itemInItemsSourcePropertyId: string | null;
}

/** Shape a hydrated bookmark + its properties into a {@link BookmarkReadingState}. Pure. */
export function buildReadingState(
  bookmark: Pick<Bookmark, "id" | "title" | "url" | "sectionsValues" | "progressValues" | "choicesValues">,
  props: ReadingProperty[],
): BookmarkReadingState {
  const byId = new Map(props.map(prop => [prop.id, prop]));
  const sections = bookmark.sectionsValues.flatMap(value => flattenReadingSections(value.propertyId, value.sections));
  let nextUnread: BookmarkReadingState["nextUnread"] = null;
  for (const value of bookmark.sectionsValues) {
    const nextId = nextUnreadSectionId(value.sections);
    if (nextId) {
      nextUnread = sections.find(entry => entry.propertyId === value.propertyId && entry.id === nextId) ?? null;
      break;
    }
  }
  const derivedSources = new Set(bookmark.sectionsValues
    .filter(value => value.exhaustive && value.sections.length > 0)
    .map(value => value.propertyId));
  const progress = bookmark.progressValues.map((value) => {
    const prop = byId.get(value.propertyId);
    return {
      propertyId: value.propertyId,
      propertySlug: prop?.slug ?? null,
      propertyName: prop?.name ?? "",
      current: value.current,
      total: value.total,
      derived: prop?.itemInItemsSourcePropertyId != null && derivedSources.has(prop.itemInItemsSourcePropertyId),
    };
  });
  const choiceValues = new Map(bookmark.choicesValues.map(value => [value.propertyId, value.values]));
  const contentStatus = props.find(prop => prop.slug === CONTENT_STATUS_SLUG);
  if (contentStatus && !choiceValues.has(contentStatus.id)) choiceValues.set(contentStatus.id, []);
  const choices = [...choiceValues].map(([propertyId, values]) => {
    const prop = byId.get(propertyId);
    return {
      propertyId,
      propertySlug: prop?.slug ?? null,
      propertyName: prop?.name ?? "",
      values,
      options: ((prop?.choicesItems ?? []) as ChoicesItem[]).map(item => ({
        value: item.value,
        label: item.label,
      })),
    };
  });
  return {
    id: bookmark.id,
    title: bookmark.title,
    url: bookmark.url,
    sections,
    nextUnread,
    progress,
    choices,
  };
}

/** `GET /api/bookmarks/:id/reading` — the compact reading state, or `null` for an unknown bookmark. */
export async function getBookmarkReadingState(id: string): Promise<BookmarkReadingState | null> {
  const bookmark = await getBookmark(id);
  if (!bookmark) return null;
  const propertyIds = [...new Set([
    ...bookmark.sectionsValues.map(value => value.propertyId),
    ...bookmark.progressValues.map(value => value.propertyId),
    ...bookmark.choicesValues.map(value => value.propertyId),
  ])];
  const props = await db.select({
    id: customProperties.id,
    name: customProperties.name,
    slug: customProperties.slug,
    choicesItems: customProperties.choicesItems,
    itemInItemsSourcePropertyId: customProperties.itemInItemsSourcePropertyId,
  }).from(customProperties).where(propertyIds.length > 0
    ? or(inArray(customProperties.id, propertyIds), eq(customProperties.slug, CONTENT_STATUS_SLUG))
    : eq(customProperties.slug, CONTENT_STATUS_SLUG));
  return buildReadingState(bookmark, props);
}
