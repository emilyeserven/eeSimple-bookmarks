import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type {
  BulkDeleteResult,
  CreateLocationChainInput,
  CreateLocationInput,
  EntityName,
  LabeledWebsite,
  Location,
  LocationNode,
  LocationRelationUsage,
  LocationTitleCandidate,
  SetLocationAncestorsInput,
  UpdateLocationInput,
} from "@eesimple/types";
import { matchLocationIdsByTitle, slugSourceFromNames } from "@eesimple/types";
import { db } from "@/db";
import { bookmarkLocations, locationRelations, locations, locationTags, type LocationRow } from "@/db/schema";
import { invalidateBookmarkCache } from "@/services/bookmarkCache";
import { geocodeLocation, refreshLocationBoundary } from "@/services/geocoding";
import { bulkDeleteEntities } from "@/services/bulkDelete";
import { deleteTaxonomyAssignmentsForOwner } from "@/services/taxonomyAssignments";
import { deleteEntityNamesForOwner, loadEntityNames, mergeEnglishEntityName } from "@/services/entityNames";
import { resolveWikipediaLinks } from "@/services/wikidataGeocoding";
import { AppError } from "@/utils/errors";
import {
  collectSubtreeIds as collectParentTreeSubtreeIds,
  computeSubtreeBookmarkCounts,
} from "@/utils/parentTree";
import { slugify, uniqueSlug } from "@/utils/slug";

/** Thrown when a reparent would put a location under itself or one of its descendants. */
export class LocationCycleError extends AppError {
  constructor() {
    super("Cannot move a location under itself or one of its descendants", "cycle", 400);
  }
}

/** Distinct-bookmark counts for a location: across its whole subtree, and for the location alone. */
export interface LocationBookmarkCounts {
  /** Distinct bookmarks carrying this location or any descendant. */
  subtree: number;
  /** Distinct bookmarks carrying this location but none of its descendants. */
  own: number;
}

/** Map a DB row (plus optional precomputed counts + associated tag ids) to the shared wire type. */
function toLocation(
  row: LocationRow,
  counts?: LocationBookmarkCounts,
  tagIds?: string[],
  names?: EntityName[],
  relationUsages?: LocationRelationUsage[],
): Location {
  return {
    id: row.id,
    name: row.name,
    names: names ?? [],
    slug: row.slug ?? slugify(row.name),
    description: row.description,
    isFavorite: row.isFavorite,
    alternateNames: row.alternateNames ?? [],
    latitude: row.latitude,
    longitude: row.longitude,
    mapUrl: row.mapUrl,
    plusCode: row.plusCode,
    placeType: row.placeType,
    countryCode: row.countryCode,
    boundary: row.boundary ?? null,
    wikidataId: row.wikidataId,
    usesWikidataCoordinates: row.usesWikidataCoordinates === true,
    hiddenOnMainMap: row.hiddenOnMainMap === true,
    officialLink: row.officialLink,
    wikipediaLinkEn: row.wikipediaLinkEn,
    wikipediaLinkLocal: row.wikipediaLinkLocal,
    sortOrder: row.sortOrder,
    parentId: row.parentId,
    createdAt:
      row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    tagIds,
    bookmarkCount: counts?.subtree,
    ownBookmarkCount: counts?.own,
    locationRelations: relationUsages,
    labeledWebsites: (row.labeledWebsites as LabeledWebsite[] | null) ?? [],
  };
}

/**
 * Load the distinct Location Relations each location's own bookmarks express toward it, keyed by
 * location id. Derived from `bookmark_locations.location_relation_id` joined to `location_relations`
 * (a location row carries no relation of its own). Ordered by the relation's sort weight then name so
 * the Locations listing "Location Relation" sort has a stable representative.
 */
async function locationRelationsByLocation(locationIds: string[]): Promise<Map<string, LocationRelationUsage[]>> {
  const map = new Map<string, LocationRelationUsage[]>();
  if (locationIds.length === 0) return map;
  const rows = await db
    .selectDistinct({
      locationId: bookmarkLocations.locationId,
      id: locationRelations.id,
      name: locationRelations.name,
      slug: locationRelations.slug,
      sortOrder: locationRelations.sortOrder,
    })
    .from(bookmarkLocations)
    .innerJoin(locationRelations, eq(bookmarkLocations.locationRelationId, locationRelations.id))
    .where(inArray(bookmarkLocations.locationId, locationIds))
    .orderBy(asc(locationRelations.sortOrder), asc(locationRelations.name));
  for (const row of rows) {
    const list = map.get(row.locationId) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      slug: row.slug ?? slugify(row.name),
      sortOrder: row.sortOrder,
    });
    map.set(row.locationId, list);
  }
  return map;
}

// The "auto-tag from title" matcher lives in `@eesimple/types`; re-exported so callers/tests can
// import it from `@/services/locations`.
export { matchLocationIdsByTitle };

/**
 * Lightweight id/name/alternate-name listing, used by the title-matching automation. Each location
 * also carries its language-labelled `names` values so the matcher matches a bookmark title written
 * in any script against a location named in another.
 */
export async function listLocationNames(): Promise<LocationTitleCandidate[]> {
  const rows = await db
    .select({
      id: locations.id,
      name: locations.name,
      alternateNames: locations.alternateNames,
      parentId: locations.parentId,
    })
    .from(locations);
  const namesById = await loadEntityNames("location", rows.map(row => row.id));
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    alternateNames: row.alternateNames ?? [],
    names: namesById.get(row.id) ?? [],
    parentId: row.parentId,
  }));
}

/** Compact `{id, name}` listing of every location, for client-side match-or-create flows. */
export async function listLocationsCompact(): Promise<{ id: string;
  name: string; }[]> {
  return db
    .select({
      id: locations.id,
      name: locations.name,
    })
    .from(locations);
}

/**
 * Compute each location's distinct subtree bookmark count and its "own" (no-descendant) count.
 * Pure — operates on in-memory data so it can be unit-tested. Mirrors `computeTagBookmarkCounts`.
 */
export function computeLocationBookmarkCounts(
  all: { id: string;
    parentId: string | null; }[],
  links: { locationId: string;
    bookmarkId: string; }[],
): Map<string, LocationBookmarkCounts> {
  return computeSubtreeBookmarkCounts(all, links.map(link => ({
    nodeId: link.locationId,
    bookmarkId: link.bookmarkId,
  })));
}

/** Existing location slugs, optionally excluding one location id (when renaming). */
async function takenLocationSlugs(excludeId?: string): Promise<string[]> {
  const rows = await db
    .select({
      slug: locations.slug,
    })
    .from(locations)
    .where(excludeId ? ne(locations.id, excludeId) : undefined);
  return rows.map(row => row.slug).filter((slug): slug is string => slug !== null);
}

/** Build a nested tree from a flat location list (roots first). Pure. */
export function buildLocationTree(all: Location[]): LocationNode[] {
  const byId = new Map<string, LocationNode>(all.map(loc => [loc.id, {
    ...loc,
    children: [],
  }]));
  const roots: LocationNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

/** Resolve a location id to the set of ids in its subtree (inclusive). Pure. */
export function collectLocationSubtreeIds(all: Location[], rootId: string): Set<string> {
  return collectParentTreeSubtreeIds(all, rootId);
}

/** Whether reparenting `id` under `newParentId` would create a cycle. Pure helper. */
export function wouldCreateLocationCycle(all: Location[], id: string, newParentId: string): boolean {
  return collectLocationSubtreeIds(all, id).has(newParentId);
}

/** Load the associated (mood/biome) tag ids for a set of locations, keyed by location id. */
async function tagIdsByLocation(locationIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (locationIds.length === 0) return map;
  const rows = await db
    .select({
      locationId: locationTags.locationId,
      tagId: locationTags.tagId,
    })
    .from(locationTags)
    .where(inArray(locationTags.locationId, locationIds));
  for (const row of rows) {
    const list = map.get(row.locationId) ?? [];
    list.push(row.tagId);
    map.set(row.locationId, list);
  }
  return map;
}

export async function listLocations(): Promise<Location[]> {
  const rows = await db.select().from(locations).orderBy(asc(locations.sortOrder), asc(locations.name));
  const links = await db
    .select({
      locationId: bookmarkLocations.locationId,
      bookmarkId: bookmarkLocations.bookmarkId,
    })
    .from(bookmarkLocations);
  const counts = computeLocationBookmarkCounts(rows, links);
  const ids = rows.map(row => row.id);
  const tagMap = await tagIdsByLocation(ids);
  const namesMap = await loadEntityNames("location", ids);
  const relationMap = await locationRelationsByLocation(ids);
  return rows.map(row =>
    toLocation(row, counts.get(row.id), tagMap.get(row.id) ?? [], namesMap.get(row.id), relationMap.get(row.id) ?? []));
}

export async function getLocationTree(): Promise<LocationNode[]> {
  return buildLocationTree(await listLocations());
}

/** Replace the mood/biome tag links for a location inside an existing transaction. */
async function writeLocationTags(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  locationId: string,
  tagIds: string[],
): Promise<void> {
  await tx.delete(locationTags).where(eq(locationTags.locationId, locationId));
  if (tagIds.length > 0) {
    await tx.insert(locationTags).values(tagIds.map(tagId => ({
      locationId,
      tagId,
    })));
  }
}

export async function createLocation(input: CreateLocationInput): Promise<Location> {
  // No `entity_names` rows exist yet (the location has no id), so the English-preference slug rule
  // is applied directly against the create-time candidate rather than via `slugSourceFromNames`.
  const slugSource = input.englishName?.trim() || input.name;
  const slug = uniqueSlug(slugSource, await takenLocationSlugs(), "location");
  const row = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(locations)
      .values({
        name: input.name,
        slug,
        description: input.description ?? null,
        alternateNames: input.alternateNames ?? [],
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        mapUrl: input.mapUrl ?? null,
        plusCode: input.plusCode ?? null,
        placeType: input.placeType ?? null,
        countryCode: input.countryCode ?? null,
        boundary: input.boundary ?? null,
        wikidataId: input.wikidataId ?? null,
        usesWikidataCoordinates: input.usesWikidataCoordinates ?? false,
        hiddenOnMainMap: input.hiddenOnMainMap ?? false,
        officialLink: input.officialLink ?? null,
        wikipediaLinkEn: input.wikipediaLinkEn ?? null,
        wikipediaLinkLocal: input.wikipediaLinkLocal ?? null,
        sortOrder: input.sortOrder ?? 0,
        parentId: input.parentId ?? null,
      })
      .returning();
    if (input.tagIds && input.tagIds.length > 0) {
      await writeLocationTags(tx, inserted.id, input.tagIds);
    }
    return inserted;
  });
  if (input.englishName) await mergeEnglishEntityName("location", row.id, input.englishName);
  // The location tree feeds the cached location-descendant resolver used by condition matching.
  invalidateBookmarkCache();
  return toLocation(row, undefined, input.tagIds ?? []);
}

/** Find an existing location with the given name under the given parent (null = root), if any. */
async function findLocationByNameAndParent(
  name: string,
  parentId: string | null,
): Promise<string | null> {
  const [row] = await db
    .select({
      id: locations.id,
    })
    .from(locations)
    .where(and(
      eq(locations.name, name),
      parentId === null ? isNull(locations.parentId) : eq(locations.parentId, parentId),
    ));
  return row?.id ?? null;
}

/**
 * Resolve an ancestor chain (immediate-parent-first) to the id of the nearest ancestor a leaf should
 * sit under, creating any levels that don't already exist. Ancestors are walked root-first so each
 * one's parent is resolved before it is created; a level whose name already exists under the resolved
 * parent is reused rather than recreated. `anchorParentId` anchors the **top** of the chain to an
 * existing location (a reused ancestor), or `null` to build from the root. Shared by leaf creation
 * (`createLocationWithAncestors`) and reparenting an existing leaf (`setLocationAncestors`).
 */
async function resolveAncestorChain(
  ancestors: CreateLocationInput[],
  anchorParentId: string | null,
): Promise<string | null> {
  const rootFirst = [...ancestors].reverse();
  let parentId: string | null = anchorParentId;
  for (const ancestor of rootFirst) {
    const existing = await findLocationByNameAndParent(ancestor.name, parentId);
    if (existing) {
      parentId = existing;
      continue;
    }
    const created = await createLocation({
      ...ancestor,
      parentId,
    });
    parentId = created.id;
  }
  return parentId;
}

/**
 * Create a location together with its higher-level ancestor chain in one call. Ancestors are given
 * immediate-parent-first; we resolve/create them root-first (reusing any that already exist under
 * the resolved parent), then create the leaf under the nearest ancestor. Returns the leaf location.
 * An optional `parentId` anchors the top of the chain to an existing location (a reused ancestor).
 */
export async function createLocationWithAncestors(input: CreateLocationChainInput): Promise<Location> {
  const parentId = await resolveAncestorChain(input.ancestors ?? [], input.parentId ?? null);
  return createLocation({
    ...input.location,
    parentId,
  });
}

/**
 * Build (or reuse) an ancestor chain **above an existing location** and reparent it under the nearest
 * resolved ancestor. Ancestors are immediate-parent-first; an optional `parentId` anchors the top of
 * the chain to an existing location, or `null` to detach to the root. The anchor is cycle-checked up
 * front (so we never create chain levels for a doomed reparent); the freshly created ancestors can't
 * be descendants of the leaf, so they need no further check. Returns the updated location, or `null`
 * when the id doesn't exist.
 */
export async function setLocationAncestors(
  id: string,
  input: SetLocationAncestorsInput,
): Promise<Location | null> {
  const anchor = input.parentId ?? null;
  if (anchor !== null) {
    if (anchor === id) throw new LocationCycleError();
    const all = await listLocations();
    if (wouldCreateLocationCycle(all, id, anchor)) throw new LocationCycleError();
  }
  const parentId = await resolveAncestorChain(input.ancestors ?? [], anchor);
  return updateLocation(id, {
    parentId,
  });
}

/**
 * Copy every provided (non-`undefined`) editable column from an update input onto a row patch.
 * Pure — the slug (which needs an async lookup) and the tag write are handled by the caller.
 */
export function locationInputToPatch(input: UpdateLocationInput): Partial<LocationRow> {
  const patch: Partial<LocationRow> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description ?? null;
  if (input.alternateNames !== undefined) patch.alternateNames = input.alternateNames;
  if (input.latitude !== undefined) patch.latitude = input.latitude;
  if (input.longitude !== undefined) patch.longitude = input.longitude;
  if (input.mapUrl !== undefined) patch.mapUrl = input.mapUrl;
  if (input.plusCode !== undefined) patch.plusCode = input.plusCode;
  if (input.placeType !== undefined) patch.placeType = input.placeType;
  if (input.countryCode !== undefined) patch.countryCode = input.countryCode;
  if (input.boundary !== undefined) patch.boundary = input.boundary;
  if (input.wikidataId !== undefined) patch.wikidataId = input.wikidataId;
  if (input.usesWikidataCoordinates !== undefined) patch.usesWikidataCoordinates = input.usesWikidataCoordinates;
  if (input.hiddenOnMainMap !== undefined) patch.hiddenOnMainMap = input.hiddenOnMainMap;
  if (input.officialLink !== undefined) patch.officialLink = input.officialLink;
  if (input.wikipediaLinkEn !== undefined) patch.wikipediaLinkEn = input.wikipediaLinkEn;
  if (input.wikipediaLinkLocal !== undefined) patch.wikipediaLinkLocal = input.wikipediaLinkLocal;
  if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
  if (input.parentId !== undefined) patch.parentId = input.parentId;
  if (input.labeledWebsites !== undefined) patch.labeledWebsites = input.labeledWebsites;
  if (input.isFavorite !== undefined) patch.isFavorite = input.isFavorite;
  return patch;
}

/** The re-derived slug when the name or English name changed, else `undefined` (leave slug as-is). */
async function deriveUpdatedLocationSlug(id: string, input: UpdateLocationInput): Promise<string | undefined> {
  // The slug derives from the English name (falling back to the name), so a change to either field
  // re-derives it. Resolve the effective values against the current row/entity_names when absent.
  if (input.name === undefined && input.englishName === undefined) return undefined;
  const [current] = await db
    .select({
      name: locations.name,
    })
    .from(locations)
    .where(eq(locations.id, id));
  if (!current) return undefined;
  const effectiveName = input.name ?? current.name;
  const slugSource = input.englishName !== undefined
    ? (input.englishName?.trim() || effectiveName)
    : slugSourceFromNames((await loadEntityNames("location", [id])).get(id) ?? [], effectiveName);
  return uniqueSlug(slugSource, await takenLocationSlugs(id), "location");
}

export async function updateLocation(id: string, input: UpdateLocationInput): Promise<Location | null> {
  if (input.parentId !== undefined && input.parentId !== null) {
    if (input.parentId === id) throw new LocationCycleError();
    const all = await listLocations();
    if (wouldCreateLocationCycle(all, id, input.parentId)) throw new LocationCycleError();
  }

  const patch = locationInputToPatch(input);
  const slug = await deriveUpdatedLocationSlug(id, input);
  if (slug !== undefined) patch.slug = slug;

  const row = await db.transaction(async (tx) => {
    let updated: LocationRow | undefined;
    if (Object.keys(patch).length > 0) {
      [updated] = await tx.update(locations).set(patch).where(eq(locations.id, id)).returning();
    }
    else {
      [updated] = await tx.select().from(locations).where(eq(locations.id, id));
    }
    if (!updated) return undefined;
    if (input.tagIds !== undefined) {
      await writeLocationTags(tx, id, input.tagIds);
    }
    return updated;
  });
  if (!row) return null;
  if (input.englishName) await mergeEnglishEntityName("location", id, input.englishName);
  // A reparent or a tag-association change feeds condition matching; invalidate the cache.
  invalidateBookmarkCache();
  const tagMap = await tagIdsByLocation([id]);
  return toLocation(row, undefined, tagMap.get(id) ?? []);
}

/**
 * Backfill a location's GeoJSON `boundary` on demand (one geocoder request), caching it on the row.
 * Returns the current location unchanged when a boundary is already stored or none can be resolved.
 * Boundaries are display-only metadata, so this deliberately does NOT invalidate the bookmark cache
 * (mirrors the Card Display Rules / scan-cache carve-out). When `usesWikidataCoordinates` is set, the
 * area is grabbed from Wikidata only — Nominatim is skipped, since this location's lat/long source of
 * truth is Wikidata (e.g. an informal region like 中国地方 with no Nominatim admin boundary).
 */
export async function ensureLocationBoundary(id: string): Promise<Location | null> {
  const [current] = await db.select().from(locations).where(eq(locations.id, id));
  if (!current) return null;
  let row = current;
  if (!current.boundary) {
    const boundary = await refreshLocationBoundary(current.name, current.latitude, current.longitude, {
      source: current.usesWikidataCoordinates === true ? "wikidata" : undefined,
    });
    if (boundary !== null) {
      const [updated] = await db
        .update(locations)
        .set({
          boundary,
        })
        .where(eq(locations.id, id))
        .returning();
      if (updated) row = updated;
    }
  }
  const tagMap = await tagIdsByLocation([id]);
  return toLocation(row, undefined, tagMap.get(id) ?? []);
}

/**
 * Force-refresh a location's coordinates (lat/lon, mapUrl, boundary) by re-geocoding its current
 * name. Unlike `ensureLocationBoundary`, this always writes — even when coordinates are already
 * stored — making it the "force repull" action. Picks the candidate with an area boundary when
 * available, then the one closest to the stored point; falls back to the first result. Returns
 * `null` when the location isn't found; returns the location unchanged when the geocoder returns no
 * results. When `usesWikidataCoordinates` is set, re-geocodes against Wikidata only — Nominatim is
 * skipped, mirroring `ensureLocationBoundary`.
 */
export async function refreshLocationCoordinates(id: string): Promise<Location | null> {
  const [current] = await db.select().from(locations).where(eq(locations.id, id));
  if (!current) return null;

  const {
    results,
  } = await geocodeLocation(current.name, {
    source: current.usesWikidataCoordinates === true ? "wikidata" : undefined,
  });
  const tagMap = await tagIdsByLocation([id]);
  if (results.length === 0) return toLocation(current, undefined, tagMap.get(id) ?? []);

  const withBoundary = results.filter(c => c.boundary != null);
  const pool = withBoundary.length > 0 ? withBoundary : results;

  let chosen = pool[0]!;
  if (current.latitude != null && current.longitude != null) {
    const lat = current.latitude;
    const lon = current.longitude;
    chosen = pool.reduce((best, c) => {
      const d = (c.latitude - lat) ** 2 + (c.longitude - lon) ** 2;
      const bd = (best.latitude - lat) ** 2 + (best.longitude - lon) ** 2;
      return d < bd ? c : best;
    });
  }

  const [updated] = await db
    .update(locations)
    .set({
      latitude: chosen.latitude,
      longitude: chosen.longitude,
      mapUrl: chosen.mapUrl ?? current.mapUrl,
      boundary: chosen.boundary ?? current.boundary,
    })
    .where(eq(locations.id, id))
    .returning();

  if (!updated) return null;
  return toLocation(updated, undefined, tagMap.get(id) ?? []);
}

/**
 * Try to autofill a location's English + local Wikipedia links from Wikidata, using its regular
 * (`name`) and English (`entity_names`) titles to resolve a Wikidata item (reusing a stored
 * `wikidataId` when present). A found link only overwrites a currently-empty field — an existing
 * manual value is never clobbered. Returns `null` when the location isn't found; returns the location
 * unchanged when nothing could be resolved. Display-only metadata, so this deliberately does NOT
 * invalidate the bookmark cache (mirrors `ensureLocationBoundary`).
 */
export async function autofillLocationWikipediaLinks(id: string): Promise<Location | null> {
  const [current] = await db.select().from(locations).where(eq(locations.id, id));
  if (!current) return null;

  const tagMap = await tagIdsByLocation([id]);
  const currentNames = (await loadEntityNames("location", [id])).get(id) ?? [];
  const currentEnglishName = currentNames.find(
    name => name.language.isoCode?.toLowerCase() === "en",
  )?.value ?? null;
  const resolution = await resolveWikipediaLinks(
    current.name,
    currentEnglishName,
    current.wikidataId,
    current.countryCode,
  );

  const nextWikidataId = current.wikidataId ?? resolution.wikidataId;
  const nextEn = current.wikipediaLinkEn ?? resolution.wikipediaLinkEn;
  const nextLocal = current.wikipediaLinkLocal ?? resolution.wikipediaLinkLocal;
  if (nextWikidataId === current.wikidataId && nextEn === current.wikipediaLinkEn
    && nextLocal === current.wikipediaLinkLocal) {
    return toLocation(current, undefined, tagMap.get(id) ?? []);
  }

  const [updated] = await db
    .update(locations)
    .set({
      wikidataId: nextWikidataId,
      wikipediaLinkEn: nextEn,
      wikipediaLinkLocal: nextLocal,
    })
    .where(eq(locations.id, id))
    .returning();
  if (!updated) return null;
  return toLocation(updated, undefined, tagMap.get(id) ?? []);
}

/** Thrown when deleting a location would move a child next to a sibling that already has its name. */
export class LocationReparentNameClashError extends AppError {
  constructor(names: string[]) {
    super(
      `Cannot delete this location: its parent already has a child named ${names.join(", ")}`,
      "locationReparentNameClash",
      409,
      {
        names: names.join(", "),
      },
    );
  }
}

/**
 * Names of `children` that would collide with one of `siblings` (the deleted location's siblings)
 * once the children move up a level. `locations_parent_name_unique` is per parent, so a clash
 * would otherwise surface as a raw unique-violation. Top-level moves (`parentId` NULL) never clash:
 * Postgres treats NULLs as distinct in a unique index.
 */
export function findReparentNameClashes(
  children: { name: string }[],
  siblings: { name: string }[],
): string[] {
  const siblingNames = new Set(siblings.map(sibling => sibling.name));
  return children.map(child => child.name).filter(name => siblingNames.has(name));
}

/**
 * Delete one location. Its direct children are NOT deleted: they move up to the deleted location's
 * parent (or become top-level when it was a root), keeping their own subtrees intact.
 */
export async function deleteLocation(id: string): Promise<boolean> {
  const deleted = await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: locations.id,
        parentId: locations.parentId,
      })
      .from(locations)
      .where(eq(locations.id, id));
    if (!target) return false;

    const children = await tx
      .select({
        id: locations.id,
        name: locations.name,
      })
      .from(locations)
      .where(eq(locations.parentId, id));

    if (children.length > 0 && target.parentId !== null) {
      const siblings = await tx
        .select({
          name: locations.name,
        })
        .from(locations)
        .where(and(eq(locations.parentId, target.parentId), ne(locations.id, id)));
      const clashes = findReparentNameClashes(children, siblings);
      if (clashes.length > 0) throw new LocationReparentNameClashError(clashes);
    }

    if (children.length > 0) {
      // Detach to top level first, then delete, then attach to the grandparent: a child sharing the
      // deleted location's own name (Saga prefecture > Saga city) would otherwise clash with it.
      const childIds = children.map(child => child.id);
      await tx.update(locations).set({
        parentId: null,
      }).where(inArray(locations.id, childIds));
      await tx.delete(locations).where(eq(locations.id, id));
      if (target.parentId !== null) {
        await tx
          .update(locations)
          .set({
            parentId: target.parentId,
          })
          .where(inArray(locations.id, childIds));
      }
    }
    else {
      // FK cascade removes the bookmark_locations and location_tags link rows.
      await tx.delete(locations).where(eq(locations.id, id));
    }
    return true;
  });
  if (deleted) {
    // Genre/mood assignments and names key off (ownerType, ownerId) with no FK on ownerId.
    await deleteTaxonomyAssignmentsForOwner("location", [id]);
    await deleteEntityNamesForOwner("location", [id]);
    invalidateBookmarkCache();
  }
  return deleted;
}

/** Delete many locations, reporting per-item outcomes (each one's children move up a level). */
export function bulkDeleteLocations(ids: string[]): Promise<BulkDeleteResult[]> {
  return bulkDeleteEntities(ids, deleteLocation);
}
