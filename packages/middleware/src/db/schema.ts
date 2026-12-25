import { relations, sql } from "drizzle-orm";
import { type AnyPgColumn, boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { BackupRun, BackupSettings, BookmarkAddFormAdvancedRule, BookmarkFieldSort, BookmarkGraphSettings, BookmarkSort, CardDisplaySection, CardFieldZones, CardZoneLayouts, ConditionTree, EntityLayout, ExtensionFillRuleGroup, HomepageWidget, ImportBlacklistEntry, LabeledWebsite, LocationAlternateName, LocationBoundary, ParseTag, PersonSourceLabelSettings, PlaceTypeColorConfig, PlaceTypeDisplayConfig, PlaceTypeIconConfig, PlaceTypeLevelGroupConfig, ShortenedLink, SocialLink, WebsiteExtensionFillRule, WebsiteParamRule, WebsiteScanObservation } from "@eesimple/types";

/** The non-secret backup fields stored in `app_settings.backup_settings`. */
type StoredBackupSettings = Omit<BackupSettings, "sftpPasswordSet" | "s3SecretAccessKeySet" | "encryptionEnabled">;

/** `bookmarks` table — one row per saved bookmark. Tags now live in `bookmark_tags`. */
export const bookmarks = pgTable("bookmarks", {
  id: uuid("id").primaryKey().defaultRandom(),
  url: text("url"),
  // Original URL before any cleanup was applied; NULL when no cleanup was performed.
  // Nullable so `drizzle-kit push` applies cleanly to existing rows.
  originalUrl: text("original_url"),
  // Optional second link (e.g. a download / read link vs the primary landing page). A passive
  // scalar: it does NOT drive website/YouTube-channel derivation, uniqueness, duplicate checking, or
  // the metadata scan — those stay tied to `url`. Nullable, non-unique = push-safe additive (lone
  // nullable column, no new table).
  secondaryUrl: text("secondary_url"),
  title: text("title").notNull(),
  description: text("description"),
  // Owning category. Nullable at the DB level so `drizzle-kit push` applies cleanly to
  // existing rows; the service layer resolves NULL to the built-in "Default" category.
  categoryId: uuid("category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // The website (built-in taxonomy) this bookmark belongs to, derived from the URL host on save.
  // Nullable so `drizzle-kit push` applies cleanly to existing rows and URLs without a host.
  websiteId: uuid("website_id").references((): AnyPgColumn => websites.id, {
    onDelete: "set null",
  }),
  // The media type (built-in taxonomy) of this bookmark, e.g. "Video". Nullable; user-chosen or
  // auto-set (e.g. to "Video" for a YouTube URL). `set null` so deleting a media type is non-destructive.
  mediaTypeId: uuid("media_type_id").references((): AnyPgColumn => mediaTypes.id, {
    onDelete: "set null",
  }),
  // The YouTube channel (built-in taxonomy) this bookmark belongs to, auto-linked from a video's
  // fetched metadata. Nullable; only set for recognized YouTube videos.
  youtubeChannelId: uuid("youtube_channel_id").references((): AnyPgColumn => youtubeChannels.id, {
    onDelete: "set null",
  }),
  // The newsletter (taxonomy) this bookmark was imported from, set when an item is approved from a
  // newsletter import that has a newsletter selected. Nullable; only set for newsletter-imported
  // bookmarks. `set null` so deleting a newsletter is non-destructive.
  newsletterId: uuid("newsletter_id").references((): AnyPgColumn => newsletters.id, {
    onDelete: "set null",
  }),
  // The import event this bookmark was created from. Set on approval of an import item, or manually
  // from the issue page. Nullable; `set null` so deleting an import is non-destructive. Renamed from
  // `newsletter_import_id` via a guarded `migrate.ts` step.
  importId: uuid("import_id").references((): AnyPgColumn => imports.id, {
    onDelete: "set null",
  }),
  // Direct link to a series on the connected Kavita server (Settings → Connectors). All
  // nullable = push-safe additive; the library id is kept alongside the series id to build the web UI
  // deep link, and the series name is denormalized at link time for display without a Kavita
  // round-trip.
  kavitaSeriesId: integer("kavita_series_id"),
  kavitaLibraryId: integer("kavita_library_id"),
  kavitaSeriesName: text("kavita_series_name"),
  // Direct link to an item on the connected Plex server (Settings → Connectors). All nullable =
  // push-safe additive; the item type and title are denormalized at link time so the deep link and
  // detail display need no Plex round-trip. The web-UI deep link also needs the server's
  // machineIdentifier, resolved (and cached) server-side from Plex's /identity and returned via
  // /api/connectors.
  plexRatingKey: text("plex_rating_key"),
  plexItemType: text("plex_item_type"),
  plexItemTitle: text("plex_item_title"),
  // Media-item identity/metadata (Kavita/Plex/ISBN/podcast-feed/…) so a Book/Movie/Podcast/… can be a
  // first-class bookmark (see #1070). All nullable → push-safe additive (lone nullable columns, no
  // new table). Matchable data → writes must call `invalidateBookmarkCache()` (the normal scalar
  // update path already does).
  isbn: text("isbn"),
  year: integer("year"),
  wikidataId: text("wikidata_id"),
  wikipediaLinkEn: text("wikipedia_link_en"),
  wikipediaLinkLocal: text("wikipedia_link_local"),
  // Podcast source linkage: the RSS/XML feed URL is the canonical sync source; iTunes id/url link
  // the Apple Podcasts entry; Spotify/Pocket Casts are page links; `defaultLinkProvider` picks which
  // one the bookmark links out to.
  feedUrl: text("feed_url"),
  itunesId: integer("itunes_id"),
  itunesUrl: text("itunes_url"),
  spotifyUrl: text("spotify_url"),
  pocketCastsUuid: text("pocket_casts_uuid"),
  pocketCastsUrl: text("pocket_casts_url"),
  defaultLinkProvider: text("default_link_provider"),
  priority: integer("priority").notNull().default(0),
  // Specific reason the last image auto-grab attempt failed. Nullable so `drizzle-kit push`
  // applies cleanly to existing rows (push-safe additive change). NULL means never attempted or
  // the last attempt succeeded.
  imageAutoGrabError: text("image_auto_grab_error"),
  // Link Health (dead-link checker) result of the last on-demand URL reachability check.
  // Display-only maintenance data — NOT matchable, so writes never call
  // `invalidateBookmarkCache()` (the `imageAutoGrabError` precedent). All nullable so
  // `drizzle-kit push` applies cleanly to existing rows (push-safe additive change).
  // "ok" | "broken" | null (never checked).
  linkCheckStatus: text("link_check_status"),
  // HTTP status as a string (e.g. "404") or a LinkCheckErrorKind ("timeout" | "network_error" |
  // "blocked"); null when the last check succeeded.
  linkCheckDetail: text("link_check_detail"),
  linkCheckedAt: timestamp("link_checked_at", {
    withTimezone: true,
  }),
  // "image" | "screenshot" | null. null ("auto") reproduces today's fallback
  // (prefer image, else screenshot). Nullable so `drizzle-kit push` applies cleanly to existing
  // rows (push-safe additive change).
  imageDisplayPreference: text("image_display_preference"),
  // Idempotency marker for the one-time media-taxonomy → bookmark backfill (#1075). NULL on every
  // user-created bookmark; set to `"<sourceTable>:<uuid>"` (e.g. `"movie:…"`, `"mediaProperty:…"`)
  // on a bookmark materialized from a media-taxonomy row so a re-run of the boot step is a no-op.
  // Nullable → push-safe additive (lone nullable column, no new table).
  migrationSource: text("migration_source"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  }),
}, table => [
  unique("bookmarks_url_unique").on(table.url),
  // Partial index over the #1075 migration marker so the backfill's "already migrated?" lookup is
  // cheap. Plain (not unique) — the boot step is single-process and gates on an in-memory map; a
  // unique index would risk a `drizzle-kit push` prompt on an existing populated table.
  index("bookmarks_migration_source_idx").on(table.migrationSource).where(sql`${table.migrationSource} IS NOT NULL`),
  index("bookmarks_category_id_idx").on(table.categoryId),
  index("bookmarks_website_id_idx").on(table.websiteId),
  index("bookmarks_media_type_id_idx").on(table.mediaTypeId),
  index("bookmarks_youtube_channel_id_idx").on(table.youtubeChannelId),
  index("bookmarks_newsletter_id_idx").on(table.newsletterId),
  index("bookmarks_import_id_idx").on(table.importId),
]);

/**
 * `bookmark_images` — 0..N images per bookmark. The image bytes live in object storage (Garage/S3);
 * this table holds only metadata. Surrogate `id` is the primary key (a bookmark can hold several
 * images); exactly one row per bookmark has `isMain = true` — that invariant is enforced in the
 * service layer (a DB partial-unique can't converge under `drizzle-kit push`). Rows cascade away with
 * their bookmark.
 *
 * The `id` PK swap + `isMain`/`sortOrder` columns are pre-applied idempotently in `migrate.ts` (the
 * PK change is destructive and NOT-NULL columns prompt push), so push's diff stays additive.
 */
export const bookmarkImages = pgTable("bookmark_images", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  // Object-storage key the bytes are stored under, e.g. "bookmarks/<bookmarkId>/<imageId>.webp".
  // Legacy single-image rows keep their original "bookmarks/<id>.webp" key; the serving route reads
  // this column rather than reconstructing it, so the two schemes coexist.
  objectKey: text("object_key").notNull(),
  // "image/webp" after the resize/encode pipeline; "image/svg+xml" for a stored-verbatim SVG.
  contentType: text("content_type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  byteSize: integer("byte_size").notNull(),
  // "upload" | "og" — kept as text so new sources can be added without a migration.
  source: text("source").notNull(),
  // Exactly one row per bookmark is the main/primary image (service-enforced). Pre-applied in migrate.ts.
  isMain: boolean("is_main").notNull().default(false),
  // Display order among a bookmark's images (the main image sorts first regardless). Pre-applied in migrate.ts.
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("bookmark_images_bookmark_id_idx").on(table.bookmarkId),
]);

/**
 * `bookmark_copies` — the owned copies of the work a bookmark represents (Kindle, Audible, print, an
 * ebook from another store…), so one book bookmark holds every format you own. Display-only data (no
 * filter or condition reads it), so writes never call `invalidateBookmarkCache()`. New table →
 * pre-created in `migrate.ts` (the push new-table silent-skip trap).
 */
export const bookmarkCopies = pgTable("bookmark_copies", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  // A `BOOK_COPY_FORMATS` member ("kindle" | "audible" | "print" | …) — text so a new format needs no migration.
  format: text("format").notNull(),
  // Free-text store/source, e.g. "amazon.co.jp".
  store: text("store"),
  asin: text("asin"),
  isbn: text("isbn"),
  // Where to open this copy (e.g. the Kindle web-reader link).
  url: text("url"),
  acquiredAt: timestamp("acquired_at", {
    withTimezone: true,
  }),
  note: text("note"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("bookmark_copies_bookmark_id_idx").on(table.bookmarkId),
  index("bookmark_copies_asin_idx").on(table.asin),
]);

/**
 * `bookmark_screenshots` — 0..1 Browserless-captured screenshot per bookmark. Mirrors
 * `bookmark_images`: bytes live in object storage under `bookmarks/{id}-screenshot.webp`; this
 * table holds only metadata. Used as a fallback image when no `og:image` / upload image is set.
 */
export const bookmarkScreenshots = pgTable("bookmark_screenshots", {
  bookmarkId: uuid("bookmark_id").primaryKey().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  objectKey: text("object_key").notNull(),
  contentType: text("content_type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  byteSize: integer("byte_size").notNull(),
  // Always "screenshot" — kept as text so existing infrastructure (source column) stays consistent.
  source: text("source").notNull(),
  // The capture settings last used to take this screenshot, remembered so the edit form can prefill
  // them next time. Nullable: null when a setting wasn't explicitly requested (e.g. the bulk
  // auto-fetch fallback, which calls takeAndStoreScreenshot with no options).
  delayMs: integer("delay_ms"),
  viewportWidth: integer("viewport_width"),
  viewportHeight: integer("viewport_height"),
  scrollDistance: integer("scroll_distance"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

/**
 * `bookmark_reel_archives` — 0..1 self-contained Instagram-reel video capture per bookmark. Mirrors
 * `bookmark_screenshots`: the video bytes live in object storage under `bookmarks/{id}-reel.mp4`;
 * this table holds only metadata. Captured on demand via Browserless (extract the video URL) + a
 * server-side fetch, so the reel survives being deleted from Instagram. `width`/`height`/
 * `durationSeconds` are nullable (not always determinable from the raw stream). Push-safe: this is a
 * new table with no NOT NULL columns added to an existing one, so `drizzle-kit push` applies it
 * without prompting — no `migrate.ts` step needed.
 */
export const bookmarkReelArchives = pgTable("bookmark_reel_archives", {
  bookmarkId: uuid("bookmark_id").primaryKey().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  objectKey: text("object_key").notNull(),
  contentType: text("content_type").notNull(),
  byteSize: integer("byte_size").notNull(),
  width: integer("width"),
  height: integer("height"),
  durationSeconds: integer("duration_seconds"),
  // The Instagram URL the video was captured from (the bookmark's own stored URL at capture time).
  sourceUrl: text("source_url").notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

/**
 * `reel_archive_jobs` — one background reel-capture job per row, mirroring the `imports` queue model.
 * A job archives a single bookmark's Instagram reel; `status` advances queued → processing →
 * complete | failed and powers the header progress indicator (polled while any job is in flight).
 * Push-safe: new table, no NOT NULL column added to an existing one.
 */
export const reelArchiveJobs = pgTable("reel_archive_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  // "queued" | "processing" | "complete" | "failed". Text so a new state needs no migration.
  status: text("status").notNull(),
  // Free-text reason when status = "failed" (e.g. "No reel video was found").
  errorReason: text("error_reason"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("reel_archive_jobs_bookmark_id_idx").on(table.bookmarkId),
]);

/**
 * `media_objects` — a full manifest of every object in the storage bucket, reconciled by the
 * "Scan bucket" action. `objectKey` is the primary key. `bookmarkId` links the object to its
 * bookmark when one exists; the `set null` FK means deleting a bookmark auto-nulls the link, so the
 * row *becomes* an orphan (`bookmarkId IS NULL`) with no extra bookkeeping. `lastSeenAt` is stamped
 * each scan so rows for objects deleted out-of-band can be pruned.
 */
export const mediaObjects = pgTable("media_objects", {
  objectKey: text("object_key").primaryKey(),
  // MIME type derived from the key's extension; nullable since listings don't carry it.
  contentType: text("content_type"),
  // Size in bytes as reported by the store; nullable when unavailable.
  byteSize: integer("byte_size"),
  // Last-modified timestamp from object storage; nullable when unavailable.
  lastModified: timestamp("last_modified", {
    withTimezone: true,
  }),
  // The owning bookmark, or NULL for an orphan. `set null` so deleting a bookmark turns its object
  // into an orphan automatically rather than leaving a dangling reference.
  bookmarkId: uuid("bookmark_id").references(() => bookmarks.id, {
    onDelete: "set null",
  }),
  lastSeenAt: timestamp("last_seen_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("media_objects_bookmark_id_idx").on(table.bookmarkId),
]);

/**
 * `website_favicons` — 0..1 favicon per website. Mirrors `bookmark_images`: the bytes live in object
 * storage under `website-favicons/<id>.webp`; this table holds only metadata. `websiteId` is the
 * primary key (a replace is an upsert) and the row cascades away with its website.
 */
export const websiteFavicons = pgTable("website_favicons", {
  websiteId: uuid("website_id").primaryKey().references((): AnyPgColumn => websites.id, {
    onDelete: "cascade",
  }),
  // Object-storage key the bytes are stored under, e.g. "website-favicons/<id>.webp".
  objectKey: text("object_key").notNull(),
  // Always "image/webp" after the resize/encode pipeline.
  contentType: text("content_type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  byteSize: integer("byte_size").notNull(),
  // "icon" | "og" — how the favicon was sourced; text so new sources can be added without a migration.
  source: text("source").notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

/**
 * `websites` table — the built-in "Websites" taxonomy. One row per distinct host; bookmarks are
 * auto-linked to a website by the host of their URL. Seeded built-ins (e.g. youtube.com → "YouTube")
 * are protected from rename/delete.
 */
export const websites = pgTable("websites", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Normalized host (lower-cased, leading `www.` stripped), e.g. "github.com".
  domain: text("domain").notNull(),
  // Human-friendly name; defaults to the domain on creation and is renamable.
  siteName: text("site_name").notNull(),
  // URL-friendly identifier derived from the domain (e.g. "github" from "github.com"). Nullable at
  // the DB level so `drizzle-kit push` applies cleanly to existing rows; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the website's detail page.
  description: text("description"),
  // Seeded built-ins (e.g. youtube.com) can't be renamed or deleted; auto-created sites can.
  builtIn: boolean("built_in").notNull().default(false),
  // Verified shortened-link domains that resolve to this site (e.g. youtu.be → youtube.com), with
  // optional expansion templates. Drives URL canonicalization instead of hardcoded per-site logic.
  shortenedLinks: jsonb("shortened_links").$type<ShortenedLink[]>().notNull().default(sql`'[]'::jsonb`),
  // Path-scoped query-param whitelist; params outside the matching rule are stripped on canonicalize.
  paramRules: jsonb("param_rules").$type<WebsiteParamRule[]>().notNull().default(sql`'[]'::jsonb`),
  // Query params always stripped from this site's URLs on save (a blacklist, e.g. YouTube's `t`).
  // Applied by the canonicalizer regardless of cleanup mode or paramRules. Nullable (push-safe
  // additive); NULL = none.
  stripParams: jsonb("strip_params").$type<string[]>(),
  // Optional category association; set null when the category is deleted.
  categoryId: uuid("category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // Optional default media type applied to new bookmarks saved from this site. Nullable (push-safe
  // additive); set null when the media type is deleted.
  mediaTypeId: uuid("media_type_id").references((): AnyPgColumn => mediaTypes.id, {
    onDelete: "set null",
  }),
  // Specific reason the last favicon auto-grab attempt failed. Nullable so `drizzle-kit push`
  // applies cleanly to existing rows (push-safe additive change). NULL means never attempted or
  // the last attempt succeeded.
  faviconAutoGrabError: text("favicon_auto_grab_error"),
  // Social media profile links (X, Instagram, Facebook, …). NOT NULL; pre-applied in migrate.ts.
  socialLinks: jsonb("social_links").$type<SocialLink[]>().notNull().default(sql`'[]'::jsonb`),
  // Labeled websites/links (freeform label + URL, optionally a Websites-taxonomy ref). NOT NULL;
  // pre-applied in migrate.ts.
  labeledWebsites: jsonb("labeled_websites").$type<LabeledWebsite[]>().notNull().default(sql`'[]'::jsonb`),
  // Extra names this site appends to bookmark titles (e.g. "GH" for GitHub). Used to strip title
  // suffixes during metadata fetch, mirroring YouTube channel selfIds. Nullable (push-safe additive).
  alternateNames: jsonb("alternate_names").$type<string[]>(),
  // Flags this site as having unreliable redirect resolution. When true, its bookmarks appear in
  // Settings → Redirect Failures for URL correction. NOT NULL; pre-applied in migrate.ts.
  redirectResolutionFailure: boolean("redirect_resolution_failure").notNull().default(false),
  // When true, pasting a bookmark URL from this site scans the page for an ISBN (dedicated
  // Amazon/honto/O'Reilly extractors + a generic scrape) and autofills the ISBN field. Nullable
  // (push-safe additive); NULL = false. This gates all scan-time ISBN detection.
  scanUrlForIsbn: boolean("scan_url_for_isbn"),
  // Per-site rules for the browser extension's "check & fill" mode: CSS-selector-based extraction
  // of field/property/taxonomy values from the live page. Nullable (push-safe additive); NULL = no
  // rules configured. See packages/types/src/extensionFill.ts for the shape.
  extensionFillRules: jsonb("extension_fill_rules").$type<WebsiteExtensionFillRule[]>(),
  // Groups over this site's fill rules (shared/overridden option values). Nullable (push-safe
  // additive); NULL = no groups. See packages/types/src/extensionFillGroups.ts for the shape.
  extensionFillRuleGroups: jsonb("extension_fill_rule_groups").$type<ExtensionFillRuleGroup[]>(),
  // Structural facts the scanner learns about this site (blocks crawlers, needs headless rendering,
  // …) plus operator-added notes. Nullable (push-safe additive); NULL = none. See
  // packages/types/src/websiteScanObservations.ts for the shape.
  scanObservations: jsonb("scan_observations").$type<WebsiteScanObservation[]>(),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("websites_domain_unique").on(table.domain),
  unique("websites_slug_unique").on(table.slug),
  index("websites_category_id_idx").on(table.categoryId),
  index("websites_media_type_id_idx").on(table.mediaTypeId),
]);

/**
 * `media_types` table — the built-in "Media Types" taxonomy. A small, mostly-seeded vocabulary
 * (Video, Article, Podcast, …) classifying what a bookmark is. Unlike websites it isn't URL-derived;
 * a bookmark's media type is chosen in the form or auto-set from fetched metadata.
 */
export const mediaTypes = pgTable("media_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the media type's detail page.
  description: text("description"),
  // Seeded built-ins (Video, Article, …) can't be renamed or deleted; users may add custom ones.
  builtIn: boolean("built_in").notNull().default(false),
  // Hide a built-in (or any) media type from pickers/facets while keeping it resolvable by existing
  // data and identity-lookup code. Nullable (null = false) so it stays a push-safe additive column.
  hidden: boolean("hidden"),
  // Display ordering; lower sorts first. Seeded built-ins get a stable order.
  sortOrder: integer("sort_order").notNull().default(0),
  // Optional Lucide icon name shown in the MediaTypePill on bookmark cards.
  icon: text("icon"),
  // Parent media type for one level of nesting (e.g. Audio > Podcast). NULL means a root type.
  // Nullable, so it is a push-safe additive column. Cascade so deleting a parent removes its children.
  parentId: uuid("parent_id").references((): AnyPgColumn => mediaTypes.id, {
    onDelete: "cascade",
  }),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("media_types_name_unique").on(table.name),
  unique("media_types_slug_unique").on(table.slug),
  index("media_types_parent_id_idx").on(table.parentId),
]);

/**
 * `languages` table — the built-in "Languages" taxonomy. A flat, seeded vocabulary (English,
 * Spanish, Japanese, …) classifying what language a bookmark's content is in. A bookmark's language
 * is chosen in the form or auto-detected from the scanned page / ISBN provider / YouTube metadata.
 */
export const languages = pgTable("languages", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // ISO 639-1 code (e.g. "en") when known; nullable since a fully custom language may not have one.
  // Unique so autofetch can match a detected code to an existing row instead of creating a duplicate.
  isoCode: text("iso_code"),
  // Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the language's detail page.
  description: text("description"),
  // Seeded built-ins (English, Spanish, …) can't be renamed or deleted; users may add custom ones.
  builtIn: boolean("built_in").notNull().default(false),
  // Display ordering; lower sorts first. Seeded built-ins get a stable order.
  sortOrder: integer("sort_order").notNull().default(0),
  // User-marked favorite; favorited languages sort towards the top of language pickers. Added via
  // an idempotent migrate.ts pre-step (NOT NULL + default on an existing populated table would
  // otherwise trip drizzle-kit push's interactive prompt).
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("languages_name_unique").on(table.name),
  unique("languages_slug_unique").on(table.slug),
  unique("languages_iso_code_unique").on(table.isoCode),
]);

/**
 * `language_usage_levels` table — a user-managed vocabulary describing *how* a language is used on an
 * item (see `language_usages`). Grouped by `kind`: `availability` levels (Dub, Subtitles,
 * Explanations…) qualify content entities, `proficiency` levels (Native, Fluent, Learning…) qualify
 * People. Mirrors `place_types` (nullable slug for push-safe addition, backfilled at boot) plus a
 * seeded `builtIn` flag like `languages`. `kind` is free text (not an enum) so a new kind can be
 * added without a migration.
 */
export const languageUsageLevels = pgTable("language_usage_levels", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug"),
  // Free-text description surfaced alongside the level.
  description: text("description"),
  // "availability" | "proficiency"
  kind: text("kind").notNull(),
  builtIn: boolean("built_in").notNull().default(false),
  // Hide a level from pickers/facets while keeping it resolvable by existing usages and identity code
  // (e.g. the "primary language" auto-detect). Nullable (null = false) — push-safe additive column.
  hidden: boolean("hidden"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  // Names are unique per kind (a "Native" availability level and a "Native" proficiency level could
  // coexist, though the seeds don't overlap); slugs are globally unique for routing.
  // A composite `uniqueIndex`, NOT a table `unique()` constraint, on purpose — drizzle-kit 0.31.10
  // re-proposes composite unique CONSTRAINTs on every push, prompting to truncate the populated
  // table and crashing the non-TTY deploy (see the `tags_parent_name_unique` note in migrate.ts).
  uniqueIndex("language_usage_levels_kind_name_unique").on(table.kind, table.name),
  unique("language_usage_levels_slug_unique").on(table.slug),
]);

export type LanguageUsageLevelRow = typeof languageUsageLevels.$inferSelect;

/**
 * `translation_sources` table — a user-managed vocabulary describing *how* a language's
 * translation/script on an item was produced (AI generated, Fan-translated, Professionally
 * translated…), optionally carried by a `language_usages` row. Flat (no `kind` grouping); mirrors
 * `language_usage_levels` otherwise — nullable slug backfilled at boot plus a seeded `builtIn` flag.
 * Names and slugs are single-column unique (push-safe; no composite).
 */
export const translationSources = pgTable("translation_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug"),
  builtIn: boolean("built_in").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("translation_sources_name_unique").on(table.name),
  unique("translation_sources_slug_unique").on(table.slug),
]);

export type TranslationSourceRow = typeof translationSources.$inferSelect;

/**
 * `language_usages` table — associates a language + a usage level with an owner entity, optionally
 * annotated with a free-text `note` (e.g. "sparse") and a `translationSourceId` (how the
 * translation/script was produced). The API-authoritative owner set is `LANGUAGE_USAGE_OWNER_TYPES`
 * in `@eesimple/types` (`bookmark` / `website` / `youtubeChannel` / `person`) — the routes validate
 * against it, so don't mirror it here. Polymorphic on `(ownerType, ownerId)` like
 * `taxonomy_images`; a surrogate `id` PK plus a unique index on the full tuple like
 * `bookmark_relationships`. `languageId`/`usageLevelId` are real FKs; `translationSourceId` is a
 * nullable FK (a non-key qualifier, kept out of the unique index like `note`); `ownerId` is not an
 * FK, so each owner's delete service must call `deleteLanguageUsagesForOwner` to avoid orphans.
 */
export const languageUsages = pgTable("language_usages", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerType: text("owner_type").notNull(),
  ownerId: uuid("owner_id").notNull(),
  languageId: uuid("language_id").notNull().references(() => languages.id, {
    onDelete: "cascade",
  }),
  // No cascade: a usage level's delete is handled by the reassign-or-clear flow in its service.
  usageLevelId: uuid("usage_level_id").notNull().references(() => languageUsageLevels.id),
  // Nullable, no cascade: a translation source's delete reassigns or clears these to null in its service.
  translationSourceId: uuid("translation_source_id").references(() => translationSources.id),
  note: text("note"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("language_usages_owner_idx").on(table.ownerType, table.ownerId),
  // A composite `uniqueIndex`, NOT a table `unique()` constraint — same drizzle-kit push
  // non-convergence as the kind/name index above (and `tags_parent_name_unique`); see migrate.ts.
  uniqueIndex("language_usages_owner_lang_level_unique").on(
    table.ownerType,
    table.ownerId,
    table.languageId,
    table.usageLevelId,
  ),
  index("language_usages_language_id_idx").on(table.languageId),
  index("language_usages_usage_level_id_idx").on(table.usageLevelId),
  index("language_usages_translation_source_id_idx").on(table.translationSourceId),
]);

export type LanguageUsageRow = typeof languageUsages.$inferSelect;

/**
 * The owner entities an `entity_names` row can attach to. Polymorphic (`ownerId` carries no FK),
 * the same trade `language_usages` / `taxonomy_images` make. Mirrors `ENTITY_NAME_OWNER_TYPES` in
 * `@eesimple/types`.
 */
export const ENTITY_NAME_OWNER_TYPES = [
  "bookmark", "category", "tag", "mediaType", "genreMood", "location", "person", "group",
  "book", "podcast", "movie", "tvShow", "episode", "album", "track",
] as const;

/**
 * `entity_names` table — multilingual titles for an owner entity (bookmark or taxonomy term). Each
 * row is one title labelled by a language; the row flagged `isPrimary` mirrors the owner's base
 * `name`/`title` column so every existing query/sort/hydration keeps working untouched (the table is
 * additive). Polymorphic on `(ownerType, ownerId)` like `language_usages`; `languageId` is a real FK
 * (cascade) but `ownerId` is not, so each owner's delete service must call
 * `deleteEntityNamesForOwner` to avoid orphans. See `services/entityNames.ts`.
 */
export const entityNames = pgTable("entity_names", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerType: text("owner_type").notNull(),
  ownerId: uuid("owner_id").notNull(),
  languageId: uuid("language_id").notNull().references(() => languages.id, {
    onDelete: "cascade",
  }),
  value: text("value").notNull(),
  isPrimary: boolean("is_primary").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("entity_names_owner_idx").on(table.ownerType, table.ownerId),
  // At most one name per (owner, language). A composite `uniqueIndex`, NOT a table `unique()`
  // constraint — the same drizzle-kit push non-convergence as `language_usages` (see migrate.ts).
  uniqueIndex("entity_names_owner_language_unique").on(
    table.ownerType,
    table.ownerId,
    table.languageId,
  ),
  index("entity_names_language_id_idx").on(table.languageId),
]);

export type EntityNameRow = typeof entityNames.$inferSelect;

/**
 * `group_types` table — a flat taxonomy classifying groups (e.g. Company, Creator Collaborative,
 * Podcast Multi-Host, Doujin Circle). Referenced by `groups.group_type_id`. Seeded on boot.
 */
export const groupTypes = pgTable("group_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // Nullable so drizzle-kit push applies cleanly to any future rows; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the group type's detail page.
  description: text("description"),
  // Seeded defaults (Company, Doujin Circle, …) are built-ins: non-deletable/non-renameable but
  // hideable. Nullable (null = false) so it stays a push-safe additive column; marked true on the
  // seeds at boot (insert + backfill-by-name in ensureDefaultGroupTypes). Coalesced `?? false`.
  builtIn: boolean("built_in"),
  // Hide a built-in (or any) group type from the picker while keeping it resolvable by existing
  // groups. Nullable (null = false) — push-safe additive column.
  hidden: boolean("hidden"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("group_types_name_unique").on(table.name),
  unique("group_types_slug_unique").on(table.slug),
]);

export type GroupTypeRow = typeof groupTypes.$inferSelect;

/**
 * `groups` table — taxonomy of groups and individuals (groups, studios, labels, …).
 * Bookmarks (especially books / offline items) may be attributed to a group. Optionally
 * linked to a website in the Websites taxonomy, and optionally classified by a group type.
 */
export const groups = pgTable("groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // Nullable so drizzle-kit push applies cleanly to any future rows; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the group's detail page.
  description: text("description"),
  // Optional classifying group type. set null when the group type is deleted. Nullable → push-safe.
  groupTypeId: uuid("group_type_id").references((): AnyPgColumn => groupTypes.id, {
    onDelete: "set null",
  }),
  // Social media profile links. NOT NULL; pre-applied in migrate.ts.
  socialLinks: jsonb("social_links").$type<SocialLink[]>().notNull().default(sql`'[]'::jsonb`),
  // Labeled websites/links (freeform label + URL, optionally a Websites-taxonomy ref). NOT NULL;
  // pre-applied in migrate.ts.
  labeledWebsites: jsonb("labeled_websites").$type<LabeledWebsite[]>().notNull().default(sql`'[]'::jsonb`),
  // Fields absorbed from the former Artists taxonomy (a group/band is a Group). `sort_order` is
  // NOT NULL default 0 → pre-applied in migrate.ts (push would prompt); the rest are nullable → push-safe.
  sortOrder: integer("sort_order").notNull().default(0),
  plexRatingKey: text("plex_rating_key"),
  plexItemType: text("plex_item_type"),
  plexItemTitle: text("plex_item_title"),
  year: integer("year"),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("groups_name_unique").on(table.name),
  unique("groups_slug_unique").on(table.slug),
  index("groups_group_type_id_idx").on(table.groupTypeId),
]);

export type GroupRow = typeof groups.$inferSelect;

/**
 * `group_images` — a single avatar/poster image per group, mirroring `person_images`. The bytes
 * live in object storage; this table holds only metadata. Absorbed alongside the Artists → People/Groups
 * merge so a group creator gets a poster like a solo artist did.
 */
export const groupImages = pgTable("group_images", {
  groupId: uuid("group_id").primaryKey().references(() => groups.id, {
    onDelete: "cascade",
  }),
  objectKey: text("object_key").notNull(),
  contentType: text("content_type").notNull(),
  width: integer("width"),
  height: integer("height"),
  byteSize: integer("byte_size").notNull(),
  // "upload" | "website" | "plex"
  source: text("source").notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

export type GroupImageRow = typeof groupImages.$inferSelect;

/**
 * `relationship_types` table — the "Relationship Types" taxonomy (Similar, Parent/child, Opposite, …)
 * classifying how two bookmarks relate. `directional` types encode a parent→child direction;
 * symmetric types read the same from either side. Seeded built-ins can't be renamed/deleted; users
 * may add their own.
 */
export const relationshipTypes = pgTable("relationship_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the relationship type's detail page.
  description: text("description"),
  // Whether the relationship has a direction (parent→child) rather than being symmetric.
  directional: boolean("directional").notNull().default(false),
  // Seeded built-ins (Similar, Parent/child, Opposite) can't be renamed or deleted.
  builtIn: boolean("built_in").notNull().default(false),
  // Hide a built-in (or any) relationship type from pickers/facets while keeping it resolvable by
  // existing edges and identity code (e.g. the "About" default). Nullable (null = false) — push-safe.
  hidden: boolean("hidden"),
  // Display ordering; lower sorts first.
  sortOrder: integer("sort_order").notNull().default(0),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("relationship_types_name_unique").on(table.name),
  unique("relationship_types_slug_unique").on(table.slug),
]);

/**
 * `youtube_channels` table — the built-in "YouTube Channels" taxonomy. One row per distinct channel;
 * bookmarks for a YouTube video are auto-linked to their channel from the video's fetched metadata.
 */
export const youtubeChannels = pgTable("youtube_channels", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Stable normalized identifier for the channel (its canonical URL/handle path), e.g. "@veritasium".
  channelKey: text("channel_key").notNull(),
  // Human-friendly channel name (from oEmbed `author_name`); renamable.
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the channel's detail page.
  description: text("description"),
  // Optional category association; set null when the category is deleted.
  categoryId: uuid("category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
  // Labeled websites/links (freeform label + URL, optionally a Websites-taxonomy ref). NOT NULL;
  // pre-applied in migrate.ts.
  labeledWebsites: jsonb("labeled_websites").$type<LabeledWebsite[]>().notNull().default(sql`'[]'::jsonb`),
}, table => [
  unique("youtube_channels_key_unique").on(table.channelKey),
  unique("youtube_channels_slug_unique").on(table.slug),
  index("youtube_channels_category_id_idx").on(table.categoryId),
]);

/**
 * `youtube_channel_images` — 0..1 avatar per channel. Mirrors `bookmark_images`: the bytes live in
 * object storage under `youtube-channels/<id>.webp`; this table holds only metadata. `youtubeChannelId`
 * is the primary key (a replace is an upsert) and the row cascades away with its channel.
 */
export const youtubeChannelImages = pgTable("youtube_channel_images", {
  youtubeChannelId: uuid("youtube_channel_id").primaryKey().references((): AnyPgColumn => youtubeChannels.id, {
    onDelete: "cascade",
  }),
  // Object-storage key the bytes are stored under, e.g. "youtube-channels/<id>.webp".
  objectKey: text("object_key").notNull(),
  // Always "image/webp" after the resize/encode pipeline.
  contentType: text("content_type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  byteSize: integer("byte_size").notNull(),
  // "og" | "upload" — kept as text so new sources can be added without a migration.
  source: text("source").notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

/**
 * `youtube_channel_self_ids` — short self-identifiers a channel appends to its video titles
 * (e.g. "SNL" for Saturday Night Live). Used to strip the suffix on metadata fetch.
 */
export const youtubeChannelSelfIds = pgTable("youtube_channel_self_ids", {
  id: uuid("id").primaryKey().defaultRandom(),
  channelId: uuid("channel_id").notNull().references(() => youtubeChannels.id, {
    onDelete: "cascade",
  }),
  value: text("value").notNull(),
}, table => [
  // A `uniqueIndex`, NOT a table `unique()` constraint — see the composite-unique push-prompt rule.
  // `migrate.ts` carries the constraint→index conversion step for existing deployments.
  uniqueIndex("youtube_channel_self_ids_channel_value_unique").on(table.channelId, table.value),
]);

/** `website_tags` join — default tags applied to bookmarks saved for a given website. */
export const websiteTags = pgTable("website_tags", {
  websiteId: uuid("website_id").notNull().references(() => websites.id, {
    onDelete: "cascade",
  }),
  tagId: uuid("tag_id").notNull().references((): AnyPgColumn => tags.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.websiteId, table.tagId],
  }),
  index("website_tags_tag_id_idx").on(table.tagId),
]);

/** `youtube_channel_tags` join — default tags applied to bookmarks saved for a given channel. */
export const youtubeChannelTags = pgTable("youtube_channel_tags", {
  channelId: uuid("channel_id").notNull().references(() => youtubeChannels.id, {
    onDelete: "cascade",
  }),
  tagId: uuid("tag_id").notNull().references((): AnyPgColumn => tags.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.channelId, table.tagId],
  }),
  index("youtube_channel_tags_tag_id_idx").on(table.tagId),
]);

/** `website_youtube_channels` join — YouTube channels associated with a website. Brand-new table; push-safe additive. */
export const websiteYoutubeChannels = pgTable("website_youtube_channels", {
  websiteId: uuid("website_id").notNull().references(() => websites.id, {
    onDelete: "cascade",
  }),
  channelId: uuid("channel_id").notNull().references(() => youtubeChannels.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.websiteId, table.channelId],
  }),
  index("website_youtube_channels_channel_id_idx").on(table.channelId),
]);

/**
 * `newsletters` table — the "Newsletters" taxonomy. One row per newsletter publication
 * (e.g. "Smashing Magazine", "The Pragmatic Engineer"). Selected during a newsletter import; its
 * default category / tags / media type are applied to the bookmarks created on approval. A brand-new
 * table → push-safe additive, no migrate.ts step.
 */
export const newsletters = pgTable("newsletters", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Human-friendly publication name; renamable.
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name, generated on create.
  slug: text("slug").notNull(),
  // Free-text description surfaced on the newsletter's detail page.
  description: text("description"),
  // Optional default category applied to new bookmarks imported from this newsletter; set null when
  // the category is deleted.
  categoryId: uuid("category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // Optional default media type applied to new bookmarks imported from this newsletter; set null when
  // the media type is deleted.
  mediaTypeId: uuid("media_type_id").references((): AnyPgColumn => mediaTypes.id, {
    onDelete: "set null",
  }),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("newsletters_name_unique").on(table.name),
  unique("newsletters_slug_unique").on(table.slug),
  index("newsletters_category_id_idx").on(table.categoryId),
  index("newsletters_media_type_id_idx").on(table.mediaTypeId),
]);

/** `newsletter_tags` join — default tags applied to bookmarks imported from a given newsletter. */
export const newsletterTags = pgTable("newsletter_tags", {
  newsletterId: uuid("newsletter_id").notNull().references(() => newsletters.id, {
    onDelete: "cascade",
  }),
  tagId: uuid("tag_id").notNull().references((): AnyPgColumn => tags.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.newsletterId, table.tagId],
  }),
  index("newsletter_tags_tag_id_idx").on(table.tagId),
]);

/** `tags` table — a self-referencing tree. `parentId` NULL means a root tag. */
export const tags = pgTable("tags", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the tag's detail page.
  description: text("description"),
  parentId: uuid("parent_id").references((): AnyPgColumn => tags.id, {
    onDelete: "cascade",
  }),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
  editableOnCard: boolean("editable_on_card").notNull().default(false),
  /** When `true`, no autofill backfill operation will apply this tag to any bookmark. */
  excludeFromBackfill: boolean("exclude_from_backfill").notNull().default(false),
  // User-starred favorite; starred tags surface in the sidebar Tags flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
}, table => [
  // Sibling names are unique within a parent. NULL parents are distinct in
  // Postgres, so root-level uniqueness is enforced in the service layer instead.
  // NOTE: a uniqueIndex, NOT a table `unique()` constraint, on purpose. drizzle-kit 0.31.10 cannot
  // converge on a COMPOSITE unique CONSTRAINT — every `push` tries to drop+recreate it, and on the
  // populated `tags` table that recreate fires an interactive "truncate?" suggestion that crashes
  // the non-TTY deploy. A unique INDEX converges and applies without prompting. `migrate.ts`
  // migrates existing DBs from the old constraint to this index. Do not change back to `unique()`.
  uniqueIndex("tags_parent_name_unique").on(table.parentId, table.name),
  // Tag slugs are globally unique so each tag has a stable single-segment URL.
  unique("tags_slug_unique").on(table.slug),
]);

/** `bookmark_tag_blacklist` — tags the user has opted out of autofill auto-apply for a specific bookmark. */
export const bookmarkTagBlacklist = pgTable("bookmark_tag_blacklist", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  tagId: uuid("tag_id").notNull().references(() => tags.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.tagId],
  }),
  index("bookmark_tag_blacklist_tag_id_idx").on(table.tagId),
]);

/** `bookmark_tags` join — many-to-many between bookmarks and tags. */
export const bookmarkTags = pgTable("bookmark_tags", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  tagId: uuid("tag_id").notNull().references(() => tags.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.tagId],
  }),
  index("bookmark_tags_tag_id_idx").on(table.tagId),
]);

export const tagsRelations = relations(tags, ({
  one, many,
}) => ({
  parent: one(tags, {
    fields: [tags.parentId],
    references: [tags.id],
    relationName: "tag_parent",
  }),
  children: many(tags, {
    relationName: "tag_parent",
  }),
  bookmarkTags: many(bookmarkTags),
}));

/**
 * `taxonomies` — a user-configurable classification vocabulary (the generic engine that Genres &
 * Moods is migrated into). `hierarchical` = a `parentId` term tree vs a flat list; `singleValue` = at
 * most one term per bookmark vs many. `builtIn` rows (seeded G&M) are non-renamable/-deletable but
 * hideable + demotable to Tags. `hidden`/`custom_layout` are lone nullable columns → push-safe. The
 * table itself is a NEW table → pre-created in migrate.ts (the new-table push trap).
 */
export const taxonomies = pgTable("taxonomies", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  // Tree vs flat vocabulary.
  hierarchical: boolean("hierarchical").notNull().default(true),
  // One-term-per-bookmark vs many (enforced at write time — no per-taxonomy FK column is possible).
  singleValue: boolean("single_value").notNull().default(false),
  // Seeded built-ins (Genres & Moods) can't be renamed/deleted, but can be hidden and demoted.
  builtIn: boolean("built_in").notNull().default(false),
  // Hide from pickers/facets/sidebar while staying resolvable. Nullable (null = false) → push-safe.
  hidden: boolean("hidden"),
  // Serialized lucide-react icon name.
  icon: text("icon"),
  // Whether this taxonomy shows as its own sidebar item.
  showInSidebar: boolean("show_in_sidebar").notNull().default(true),
  // When true, this taxonomy's term pages use their own stored page layout (key `taxonomy:<id>`)
  // instead of the shared generic `taxonomy-term` layout. Nullable (null = false) → push-safe.
  customLayout: boolean("custom_layout"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  // A `uniqueIndex` (not a table `unique()` constraint) so the migrate.ts pre-create can declare it
  // identically with `CREATE UNIQUE INDEX IF NOT EXISTS`, keeping push's diff for this new table empty.
  uniqueIndex("taxonomies_slug_unique").on(table.slug),
]);

/**
 * `taxonomy_terms` — the terms/entries of a taxonomy, a self-referencing tree like `genre_moods`.
 * `parentId` NULL = a root term (always so for a flat taxonomy). Slugs are unique *within* a taxonomy
 * (two taxonomies may both want "action"). Composite uniques are `uniqueIndex()` (never `unique()` —
 * the push composite-unique trap). NEW table → pre-created in migrate.ts.
 */
export const taxonomyTerms = pgTable("taxonomy_terms", {
  id: uuid("id").primaryKey().defaultRandom(),
  taxonomyId: uuid("taxonomy_id").notNull().references(() => taxonomies.id, {
    onDelete: "cascade",
  }),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  description: text("description"),
  parentId: uuid("parent_id").references((): AnyPgColumn => taxonomyTerms.id, {
    onDelete: "cascade",
  }),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  // Sibling names unique within a parent, scoped per taxonomy (unique INDEX, not a constraint).
  uniqueIndex("taxonomy_terms_tax_parent_name_unique").on(table.taxonomyId, table.parentId, table.name),
  // Slug unique within the taxonomy.
  uniqueIndex("taxonomy_terms_tax_slug_unique").on(table.taxonomyId, table.slug),
  index("taxonomy_terms_parent_id_idx").on(table.parentId),
]);

/**
 * `taxonomy_assignments` — the generic polymorphic M:M linking a taxonomy term to any owner (a
 * bookmark or another taxonomy entity), generalizing `genre_mood_assignments`. `taxonomyId` is
 * denormalized (needed for single-value replace scoping + per-taxonomy facet queries). A real FK on
 * the value side (`termId`, cascade); `ownerId` carries NO FK (polymorphic) — owner deletes must
 * clean up their rows in the service layer (mirrors `taxonomy_images` / `genre_mood_assignments`).
 * NEW table → pre-created in migrate.ts.
 */
export const taxonomyAssignments = pgTable("taxonomy_assignments", {
  taxonomyId: uuid("taxonomy_id").notNull(),
  termId: uuid("term_id").notNull().references(() => taxonomyTerms.id, {
    onDelete: "cascade",
  }),
  ownerType: text("owner_type").notNull(),
  ownerId: uuid("owner_id").notNull(),
}, table => [
  primaryKey({
    columns: [table.termId, table.ownerType, table.ownerId],
  }),
  index("taxonomy_assignments_owner_idx").on(table.ownerType, table.ownerId),
  index("taxonomy_assignments_tax_owner_idx").on(table.taxonomyId, table.ownerType, table.ownerId),
]);

export const taxonomiesRelations = relations(taxonomies, ({
  many,
}) => ({
  terms: many(taxonomyTerms),
}));

export const taxonomyTermsRelations = relations(taxonomyTerms, ({
  one, many,
}) => ({
  taxonomy: one(taxonomies, {
    fields: [taxonomyTerms.taxonomyId],
    references: [taxonomies.id],
  }),
  parent: one(taxonomyTerms, {
    fields: [taxonomyTerms.parentId],
    references: [taxonomyTerms.id],
    relationName: "taxonomy_term_parent",
  }),
  children: many(taxonomyTerms, {
    relationName: "taxonomy_term_parent",
  }),
  assignments: many(taxonomyAssignments),
}));

export const taxonomyAssignmentsRelations = relations(taxonomyAssignments, ({
  one,
}) => ({
  term: one(taxonomyTerms, {
    fields: [taxonomyAssignments.termId],
    references: [taxonomyTerms.id],
  }),
}));

/**
 * `locations` table — a self-referencing tree of places (city → region → country). `parentId` NULL
 * means a root location. Carries a romanized title + free-form alternate names, an optional
 * coordinate, a map link, and a Google Plus Code. All new columns are additive / push-safe.
 */
export const locations = pgTable("locations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the location's detail page.
  description: text("description"),
  // Extra names for different romanization styles.
  alternateNames: jsonb("alternate_names").$type<LocationAlternateName[]>().notNull().default(sql`'[]'::jsonb`),
  latitude: real("latitude"),
  longitude: real("longitude"),
  mapUrl: text("map_url"),
  plusCode: text("plus_code"),
  placeType: text("place_type"),
  countryCode: text("country_code"),
  // GeoJSON area outline (Nominatim polygon), nullable → push-safe additive. Backfilled on demand.
  boundary: jsonb("boundary").$type<LocationBoundary>(),
  // The Wikidata QID this location was resolved from, or null. Nullable → push-safe additive.
  wikidataId: text("wikidata_id"),
  // Official site / Wikipedia links. Nullable free-form URLs → push-safe additive.
  officialLink: text("official_link"),
  wikipediaLinkEn: text("wikipedia_link_en"),
  wikipediaLinkLocal: text("wikipedia_link_local"),
  // Whether lat/long came from Wikidata (gates Nominatim out of future refreshes). Nullable rather
  // than NOT NULL DEFAULT false — a NOT NULL column added to an existing table prompts `push` even
  // with a column default (see CLAUDE.md → Database schema changes); null reads as false.
  usesWikidataCoordinates: boolean("uses_wikidata_coordinates"),
  // Whether this location (and its subtree) is hidden from the main all-locations map plot. Nullable
  // (null = false) so it stays a push-safe additive column — a NOT NULL column added to an existing
  // table prompts `push` even with a default (see CLAUDE.md → Database schema changes).
  hiddenOnMainMap: boolean("hidden_on_main_map"),
  sortOrder: integer("sort_order").notNull().default(0),
  // `set null`, not `cascade`: deleting a location must never take its descendants with it.
  // `deleteLocation` reparents the direct children to the grandparent first; this is the safety net.
  parentId: uuid("parent_id").references((): AnyPgColumn => locations.id, {
    onDelete: "set null",
  }),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
  // Labeled websites/links (freeform label + URL, optionally a Websites-taxonomy ref). NOT NULL;
  // pre-applied in migrate.ts.
  labeledWebsites: jsonb("labeled_websites").$type<LabeledWebsite[]>().notNull().default(sql`'[]'::jsonb`),
}, table => [
  // Sibling names unique within a parent — a unique INDEX (not a constraint), same rationale as
  // `tags_parent_name_unique`: a composite unique CONSTRAINT can't converge under `drizzle-kit push`.
  uniqueIndex("locations_parent_name_unique").on(table.parentId, table.name),
  unique("locations_slug_unique").on(table.slug),
]);

/** `bookmark_locations` join — many-to-many between bookmarks and locations. */
export const bookmarkLocations = pgTable("bookmark_locations", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  locationId: uuid("location_id").notNull().references(() => locations.id, {
    onDelete: "cascade",
  }),
  // How this bookmark relates to this specific location (Physical Place / Created In / …), or null.
  // Value-carrying payload on the edge; FK set-nulls when the relation is deleted. Nullable →
  // push-safe additive (pre-added in migrate.ts alongside the new location_relations table).
  locationRelationId: uuid("location_relation_id").references(() => locationRelations.id, {
    onDelete: "set null",
  }),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.locationId],
  }),
  index("bookmark_locations_location_id_idx").on(table.locationId),
  index("bookmark_locations_location_relation_id_idx").on(table.locationRelationId),
]);

/** `bookmark_location_blacklist` — locations the user has opted out of autofill auto-apply for a specific bookmark. */
export const bookmarkLocationBlacklist = pgTable("bookmark_location_blacklist", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  locationId: uuid("location_id").notNull().references(() => locations.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.locationId],
  }),
  index("bookmark_location_blacklist_location_id_idx").on(table.locationId),
]);

/** `location_tags` join — the "looser" tags (mood / biome / …) associated with a location. */
export const locationTags = pgTable("location_tags", {
  locationId: uuid("location_id").notNull().references(() => locations.id, {
    onDelete: "cascade",
  }),
  tagId: uuid("tag_id").notNull().references((): AnyPgColumn => tags.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.locationId, table.tagId],
  }),
  index("location_tags_tag_id_idx").on(table.tagId),
]);

/**
 * `place_types` table — a user-managed vocabulary of place classifications (city, region, country…).
 * The slug is the stored value in `locations.placeType` (no FK). Nullable slug for push-safe
 * addition; every create path writes the slug (the one-time seed/backfill boot steps were retired in
 * issue #862).
 */
export const placeTypes = pgTable("place_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug"),
  // Free-text description surfaced on the place type's detail page.
  description: text("description"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("place_types_name_unique").on(table.name),
  unique("place_types_slug_unique").on(table.slug),
]);

export type PlaceTypeRow = typeof placeTypes.$inferSelect;

/**
 * `location_relations` table — a user-managed vocabulary describing how a bookmark relates to one of
 * its locations (Physical Place, Culture and Tradition, Created In, Inspired By…). Attached per
 * `(bookmark, location)` edge via `bookmark_locations.location_relation_id` (not a field on the
 * location row). Nullable slug for push-safe addition; backfilled at boot. Built-ins are seeded and
 * non-deletable.
 */
export const locationRelations = pgTable("location_relations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug"),
  description: text("description"),
  builtIn: boolean("built_in").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("location_relations_name_unique").on(table.name),
  unique("location_relations_slug_unique").on(table.slug),
]);

export type LocationRelationRow = typeof locationRelations.$inferSelect;

export const locationsRelations = relations(locations, ({
  one, many,
}) => ({
  parent: one(locations, {
    fields: [locations.parentId],
    references: [locations.id],
    relationName: "location_parent",
  }),
  children: many(locations, {
    relationName: "location_parent",
  }),
  bookmarkLocations: many(bookmarkLocations),
  locationTags: many(locationTags),
}));

/**
 * `bookmark_relationships` — typed edges between bookmarks. Each edge carries a `relationshipType`
 * and an optional free-text `label`. For SYMMETRIC types the pair is canonicalized
 * (`bookmarkAId < bookmarkBId`, enforced in the service layer) so it's stored once and reads the
 * same from either side; for DIRECTIONAL types the order encodes direction — `bookmarkAId` is the
 * parent/source and `bookmarkBId` is the child/target. A surrogate `id` PK plus a unique index on
 * `(bookmarkAId, bookmarkBId, relationshipTypeId)` lets a pair carry more than one typed edge while
 * preventing duplicates. All FKs cascade on delete.
 */
export const bookmarkRelationships = pgTable("bookmark_relationships", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookmarkAId: uuid("bookmark_a_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  bookmarkBId: uuid("bookmark_b_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  relationshipTypeId: uuid("relationship_type_id").notNull().references(() => relationshipTypes.id, {
    onDelete: "cascade",
  }),
  // Optional, more specific free-text label for this edge (e.g. "sequel", "same person").
  label: text("label"),
}, table => [
  // A `uniqueIndex`, NOT a table `unique()` constraint — see the composite-unique push-prompt rule.
  // `migrate.ts` carries the constraint→index conversion step for existing deployments.
  uniqueIndex("bookmark_relationships_pair_type_unique").on(
    table.bookmarkAId,
    table.bookmarkBId,
    table.relationshipTypeId,
  ),
  index("bookmark_relationships_bookmark_b_id_idx").on(table.bookmarkBId),
  index("bookmark_relationships_relationship_type_id_idx").on(table.relationshipTypeId),
]);

export const bookmarksRelations = relations(bookmarks, ({
  one, many,
}) => ({
  category: one(categories, {
    fields: [bookmarks.categoryId],
    references: [categories.id],
  }),
  website: one(websites, {
    fields: [bookmarks.websiteId],
    references: [websites.id],
  }),
  mediaType: one(mediaTypes, {
    fields: [bookmarks.mediaTypeId],
    references: [mediaTypes.id],
  }),
  youtubeChannel: one(youtubeChannels, {
    fields: [bookmarks.youtubeChannelId],
    references: [youtubeChannels.id],
  }),
  newsletter: one(newsletters, {
    fields: [bookmarks.newsletterId],
    references: [newsletters.id],
  }),
  import: one(imports, {
    fields: [bookmarks.importId],
    references: [imports.id],
  }),
  bookmarkTags: many(bookmarkTags),
  bookmarkLocations: many(bookmarkLocations),
  bookmarkPeople: many(bookmarkPeople),
  bookmarkGroups: many(bookmarkGroups),
  images: many(bookmarkImages),
  relationsA: many(bookmarkRelationships, {
    relationName: "bookmark_relation_a",
  }),
  relationsB: many(bookmarkRelationships, {
    relationName: "bookmark_relation_b",
  }),
}));

export const mediaTypesRelations = relations(mediaTypes, ({
  one, many,
}) => ({
  bookmarks: many(bookmarks),
  parent: one(mediaTypes, {
    fields: [mediaTypes.parentId],
    references: [mediaTypes.id],
    relationName: "media_type_parent",
  }),
  children: many(mediaTypes, {
    relationName: "media_type_parent",
  }),
}));

export const languagesRelations = relations(languages, ({
  many,
}) => ({
  bookmarks: many(bookmarks),
}));

export const youtubeChannelsRelations = relations(youtubeChannels, ({
  one,
  many,
}) => ({
  bookmarks: many(bookmarks),
  category: one(categories, {
    fields: [youtubeChannels.categoryId],
    references: [categories.id],
  }),
  channelTags: many(youtubeChannelTags),
}));

export const newslettersRelations = relations(newsletters, ({
  one,
  many,
}) => ({
  bookmarks: many(bookmarks),
  category: one(categories, {
    fields: [newsletters.categoryId],
    references: [categories.id],
  }),
  newsletterTags: many(newsletterTags),
}));

export const bookmarkImagesRelations = relations(bookmarkImages, ({
  one,
}) => ({
  bookmark: one(bookmarks, {
    fields: [bookmarkImages.bookmarkId],
    references: [bookmarks.id],
  }),
}));

export const websitesRelations = relations(websites, ({
  one,
  many,
}) => ({
  bookmarks: many(bookmarks),
  category: one(categories, {
    fields: [websites.categoryId],
    references: [categories.id],
  }),
  websiteTags: many(websiteTags),
}));

export const mediaObjectsRelations = relations(mediaObjects, ({
  one,
}) => ({
  bookmark: one(bookmarks, {
    fields: [mediaObjects.bookmarkId],
    references: [bookmarks.id],
  }),
}));

export const bookmarkTagsRelations = relations(bookmarkTags, ({
  one,
}) => ({
  bookmark: one(bookmarks, {
    fields: [bookmarkTags.bookmarkId],
    references: [bookmarks.id],
  }),
  tag: one(tags, {
    fields: [bookmarkTags.tagId],
    references: [tags.id],
  }),
}));

export const bookmarkRelationshipsRelations = relations(bookmarkRelationships, ({
  one,
}) => ({
  bookmarkA: one(bookmarks, {
    fields: [bookmarkRelationships.bookmarkAId],
    references: [bookmarks.id],
    relationName: "bookmark_relation_a",
  }),
  bookmarkB: one(bookmarks, {
    fields: [bookmarkRelationships.bookmarkBId],
    references: [bookmarks.id],
    relationName: "bookmark_relation_b",
  }),
}));

/** `custom_properties` table — user-defined fields that become dynamic bookmark filters. */
export const customProperties = pgTable("custom_properties", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable at the DB level so `drizzle-kit push`
  // applies cleanly to existing rows; the service layer backfills it at boot and always returns a
  // slug on the wire type.
  slug: text("slug"),
  // "number" | "boolean" | "calculate" | "datetime" — kept as text so new kinds can be added later.
  type: text("type").notNull(),
  // The built-in "Video Length" property; built-ins cannot be renamed, retyped, or deleted.
  builtIn: boolean("built_in").notNull().default(false),
  // How a number/calculate value is rendered: "plain" (default) or "duration" (seconds → H:MM:SS).
  // Nullable/text so it's an additive, push-safe column and new formats can be added later.
  numberFormat: text("number_format"),
  // What a `datetime` property captures: "date" | "time" | "datetime". NULL for non-datetime types.
  // Nullable/text so it's an additive, push-safe column.
  dateTimeFormat: text("date_time_format"),
  // When true, a `datetime` property also accepts/displays/enters month-only "YYYY-MM" values
  // (alongside full "YYYY-MM-DD"). Lone defaulted boolean = additive, push-safe (no migrate step).
  dateTimeAllowYearMonth: boolean("date_time_allow_year_month").notNull().default(false),
  // Half-width of the `value ± range` quick-filter window for `number`/`datetime` props, in the
  // value's own units (seconds for duration/datetime). NULL = exact-value match. Nullable/additive.
  quickFilterRange: real("quick_filter_range"),
  // Free-text description surfaced as a hint where the property's field is rendered.
  description: text("description"),
  // Optional guidance injected into the bookmark AI-update prompt for this property. Nullable/additive.
  aiInstructions: text("ai_instructions"),
  // Range-slider bounds for a `number`/`calculate` property; NULL means no bound / derive from data.
  numberMin: real("number_min"),
  numberMax: real("number_max"),
  // Optional unit labels for a `number`/`calculate` value (e.g. "star"/"stars").
  unitSingular: text("unit_singular"),
  unitPlural: text("unit_plural"),
  // Optional prefix shown before a value (e.g. "$"), and labels for the 0 and max ("no limit") values.
  valuePrefix: text("value_prefix"),
  zeroLabel: text("zero_label"),
  maxLabel: text("max_label"),
  // Form placement: showInForm = main area vs. Advanced section (only when not hidden);
  // hiddenFromForm = not shown in the bookmark form at all.
  showInForm: boolean("show_in_form").notNull().default(false),
  hiddenFromForm: boolean("hidden_from_form").notNull().default(false),
  // When true, the property's value is shown on bookmark cards in listings.
  showInListings: boolean("show_in_listings").notNull().default(true),
  // image/file-specific. When true, an image property's uploaded objects count toward the Gallery /
  // storage quota manifest. NOT NULL DEFAULT true → pre-applied in migrate.ts to keep push additive.
  showInGallery: boolean("show_in_gallery").notNull().default(true),
  // image/file-specific. When true, the property's value renders on the bookmark detail page.
  // NOT NULL DEFAULT true → pre-applied in migrate.ts to keep push additive.
  showInDetails: boolean("show_in_details").notNull().default(true),
  // When true, the property applies to every category, including ones created later.
  allCategories: boolean("all_categories").notNull().default(false),
  // When true, the property applies to every media type, including ones created later.
  // NOT NULL on the populated `custom_properties` table → pre-applied in migrate.ts to keep push additive.
  allMediaTypes: boolean("all_media_types").notNull().default(false),
  // When true, the property's value can be edited inline from a bookmark card's "More" menu.
  editableOnCard: boolean("editable_on_card").notNull().default(false),
  // When true, the property appears in the CMD+K command palette for inline editing.
  editableViaCmdk: boolean("editable_via_cmdk").notNull().default(false),
  // When true, the property appears in the Inbox pre-fill defaults box. Nullable/additive (push-safe).
  enabledInInbox: boolean("enabled_in_inbox"),
  // When false, the property is globally inactive: hidden from filters, conditions, category
  // assignment, and the bookmark form. Existing rows default to true via the column default.
  enabled: boolean("enabled").notNull().default(true),
  // When false, this property is hidden from the category defaults editor.
  allowDefault: boolean("allow_default").notNull().default(true),
  // Boolean value-formatting. "yes-no" | "true-false" | "enabled-disabled" | "icons" | "stars" |
  // "custom". null → "yes-no". The per-card display knobs (show-if-false, hide-label, clickable,
  // colon, value-before-label) moved to the Card Display Rule field placements (`CardFieldPlacement`).
  booleanLabelPreset: text("boolean_label_preset"),
  // Custom labels used only when booleanLabelPreset = "custom".
  booleanTrueLabel: text("boolean_true_label"),
  booleanFalseLabel: text("boolean_false_label"),
  // Rating-scale display settings. All nullable (additive, push-safe). Ratings store their value
  // in `bookmark_number_values` like numbers, so only this config is rating-specific.
  // ratingMax: 2–20 (null → 5). ratingAllowZero/Half/ShowLabel: null → false. ratingLabel after stars.
  ratingMax: integer("rating_max"),
  ratingAllowZero: boolean("rating_allow_zero"),
  ratingAllowHalf: boolean("rating_allow_half"),
  ratingShowLabel: boolean("rating_show_label"),
  ratingLabel: text("rating_label"),
  // When true, a ratingScale value may be a range (From/To). Lone nullable column → push-safe additive.
  ratingAllowRange: boolean("rating_allow_range"),
  // Per-number labels for a ratingScale, keyed by level ("0".."ratingMax"). Nullable jsonb → push-safe.
  ratingLabels: jsonb("rating_labels"),
  // Per-category overrides of ratingLabels, keyed by category id (RatingCategoryLabels in
  // @eesimple/types). Nullable jsonb → push-safe additive.
  ratingCategoryLabels: jsonb("rating_category_labels"),
  // How a ratingScale renders: "stars" | "ticks" (null → "stars"). Lone nullable column → push-safe.
  ratingDisplay: text("rating_display"),
  // When true, a ratingScale range fills its start level (inclusive band). Lone nullable → push-safe.
  ratingRangeIncludeStart: boolean("rating_range_include_start"),
  // choices-type config (all nullable → push-safe additive columns for non-choices properties).
  // choicesItems: the property's defined selectable options, stored as a ChoicesItem[] JSON array.
  // choicesDisplay: "checkbox" | "radio" | "combobox" | "dropdown" — how the field renders.
  // choicesMultiple: when true, the user may select more than one value per bookmark.
  choicesItems: jsonb("choices_items"),
  choicesDisplay: text("choices_display"),
  choicesMultiple: boolean("choices_multiple"),
  // itemInItems-type config (all nullable → push-safe additive columns for non-itemInItems properties).
  // Text segments wrapping the two numbers: {beforeText}{current}{betweenText}{total}{afterText}.
  itemInItemsBeforeText: text("item_in_items_before_text"),
  itemInItemsBetweenText: text("item_in_items_between_text"),
  itemInItemsAfterText: text("item_in_items_after_text"),
  // Per-media-type overrides of the text segments, keyed by media-type id
  // (ItemInItemsMediaTypeTexts in @eesimple/types). Nullable jsonb → push-safe additive.
  itemInItemsMediaTypeTexts: jsonb("item_in_items_media_type_texts"),
  // For an itemInItems property: the `sections` property whose completion drives this value
  // (leaf-counted, recomputed on every bookmark value write). NULL = manual entry. Nullable
  // self-FK → push-safe additive.
  itemInItemsSourcePropertyId: uuid("item_in_items_source_property_id").references(
    (): AnyPgColumn => customProperties.id,
    {
      onDelete: "set null",
    },
  ),
  // sections-type config (all nullable → push-safe additive columns).
  sectionsDefaultType: text("sections_default_type"),
  sectionsAllowedTypes: jsonb("sections_allowed_types"),
  // When true, a sections property opts into a second tier (child entries). Lone nullable column.
  sectionsTiered: boolean("sections_tiered"),
  // DEPRECATED: corner placement + overlay styling moved to card_display_rules.field_zones. These
  // columns are retained (no longer read/written) so the boot backfill can migrate their values into
  // the Default rule on first boot and so drizzle-kit push stays additive-only. Drop in a follow-up.
  cardImageCorner: text("card_image_corner"),
  cardImageCornerScale: real("card_image_corner_scale"),
  cardImageCornerMobileScale: real("card_image_corner_mobile_scale"),
  cardImageCornerHideLabel: boolean("card_image_corner_hide_label"),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("custom_properties_slug_unique").on(table.slug),
  index("custom_properties_item_in_items_source_property_id_idx").on(table.itemInItemsSourcePropertyId),
]);

/** `bookmark_number_values` — one numeric value per (bookmark, number/calculate property). */
export const bookmarkNumberValues = pgTable("bookmark_number_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: real("value").notNull(),
  // High end of a ratingScale range value (`value` = low end / From, this = To). NULL = single
  // value (the only shape for number/calculate/itemInItems). Lone nullable column → push-safe additive.
  valueEnd: real("value_end"),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_number_values_property_id_idx").on(table.propertyId),
]);

/** `bookmark_boolean_values` — one true/false value per (bookmark, boolean property). */
export const bookmarkBooleanValues = pgTable("bookmark_boolean_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: boolean("value").notNull(),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_boolean_values_property_id_idx").on(table.propertyId),
]);

/** `bookmark_datetime_values` — one date/time value per (bookmark, datetime property). */
export const bookmarkDateTimeValues = pgTable("bookmark_datetime_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  // Canonical string encoding for the property's DateTimeFormat:
  // "YYYY-MM-DD" | "HH:MM" | "YYYY-MM-DDTHH:MM" (chosen so it sorts lexicographically).
  value: text("value").notNull(),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_datetime_values_property_id_idx").on(table.propertyId),
]);

/**
 * `bookmark_file_values` — one image/file value per (bookmark, image/file property). Mirrors
 * `bookmark_images`: the bytes live in object storage; this table holds only metadata. The composite
 * PK `(bookmarkId, propertyId)` makes a replace an upsert, and both FKs cascade so the row vanishes
 * when its bookmark or property is deleted (the object becomes a Gallery orphan, as bookmark images do).
 */
export const bookmarkFileValues = pgTable("bookmark_file_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  // Object-storage key the bytes are stored under, e.g. "property-files/<bookmarkId>/<propertyId>.webp".
  objectKey: text("object_key").notNull(),
  // MIME type: "image/webp" after the resize/encode pipeline for `image`, the original type for `file`.
  contentType: text("content_type").notNull(),
  byteSize: integer("byte_size").notNull(),
  // Original upload filename (used for `file` downloads); nullable.
  originalFilename: text("original_filename"),
  // Pixel dimensions — set for `image` values, NULL for `file` values.
  width: integer("width"),
  height: integer("height"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_file_values_property_id_idx").on(table.propertyId),
]);

/**
 * `bookmark_choices_values` — selected option values for a `choices` custom property on a bookmark.
 * `values` is a JSON array of selected choice value slugs from the property's `choicesItems`.
 * The composite PK `(bookmarkId, propertyId)` makes a replace an upsert, and both FKs cascade so
 * the row vanishes when its bookmark or property is deleted.
 */
export const bookmarkChoicesValues = pgTable("bookmark_choices_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  // JSON array of selected choice value slugs, e.g. ["reading", "shortlist"].
  values: jsonb("values").notNull(),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_choices_values_property_id_idx").on(table.propertyId),
]);

/**
 * `bookmark_progress_values` — the `current` and `total` counts for an `itemInItems` custom
 * property on a bookmark (e.g. "10 of 100 pages"). The composite PK makes upsert idempotent;
 * both FKs cascade so the row vanishes when its bookmark or property is deleted.
 */
export const bookmarkProgressValues = pgTable("bookmark_progress_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  current: real("current").notNull(),
  total: real("total").notNull(),
  // Per-bookmark override of the itemInItems counter-word text segments (the
  // ItemInItemsMediaTypeTexts element shape `{ beforeText?, betweenText?, afterText? }` in
  // @eesimple/types). Nullable jsonb → push-safe additive lone column; null = inherit the
  // property's media-type override, then its base text.
  textOverride: jsonb("text_override"),
  // Per-bookmark auto-spacing toggle for the counter-word segments. Nullable boolean → push-safe
  // additive lone column; null/true = join segments with spaces (default), false = raw concat.
  autoSpace: boolean("auto_space"),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_progress_values_property_id_idx").on(table.propertyId),
]);

/**
 * `bookmark_sections_values` — section entries list + exhaustive flag per (bookmark, sections property).
 */
export const bookmarkSectionsValues = pgTable("bookmark_sections_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  exhaustive: boolean("exhaustive").notNull().default(false),
  sections: jsonb("sections").notNull().default([]),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_sections_values_property_id_idx").on(table.propertyId),
]);

/**
 * `bookmark_text_values` — plain-text value per (bookmark, text property).
 */
export const bookmarkTextValues = pgTable("bookmark_text_values", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: text("value").notNull(),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.propertyId],
  }),
  index("bookmark_text_values_property_id_idx").on(table.propertyId),
]);

/**
 * `calculate_property_operands` — for a `calculate` property, the `number` properties
 * whose values are summed to produce it. `propertyId` is the calculate property.
 */
export const calculatePropertyOperands = pgTable("calculate_property_operands", {
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  operandPropertyId: uuid("operand_property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.propertyId, table.operandPropertyId],
  }),
  index("calculate_property_operands_operand_property_id_idx").on(table.operandPropertyId),
]);

/** `categories` table — named groups that own bookmarks and group custom properties. */
export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable at the DB level so
  // `drizzle-kit push` applies cleanly to existing rows; the service layer
  // backfills it at boot and always returns a slug on the wire type.
  slug: text("slug"),
  description: text("description"),
  // Lucide icon name (e.g. "Star"); NULL falls back to a default icon in the UI.
  icon: text("icon"),
  // The built-in "Default" category; built-ins cannot be renamed or deleted.
  builtIn: boolean("built_in").notNull().default(false),
  // Whether bookmarks in this category appear on the homepage.
  isHomepage: boolean("is_homepage").notNull().default(false),
  // User-starred favorite; starred categories surface in the sidebar Categories flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("categories_name_unique").on(table.name),
  unique("categories_slug_unique").on(table.slug),
]);

/**
 * `homepage_tags` — tags selected (in Settings → Categories) to surface their bookmarks on
 * the homepage. A bookmark appears on the homepage if it carries one of these tags (or a
 * descendant), unioned with bookmarks in homepage categories.
 */
export const homepageTags = pgTable("homepage_tags", {
  tagId: uuid("tag_id").primaryKey().references(() => tags.id, {
    onDelete: "cascade",
  }),
});

/**
 * `homepage_filter` — the single global condition tree that decides which bookmarks appear on
 * the homepage. Exactly one row (id = 1). This supersedes the older `homepage_tags` +
 * `categories.is_homepage` mechanism, which is now read only to seed this row on first boot.
 */
export const homepageFilter = pgTable("homepage_filter", {
  id: integer("id").primaryKey().default(1),
  conditions: jsonb("conditions").$type<ConditionTree>().notNull(),
});

/**
 * `app_settings` — global application settings singleton (exactly one row, id = 1). Seeded on boot.
 */
export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey().default(1),
  // Generic URL-shortener domains (e.g. bit.ly) that can't be expanded to a vendor; always nudge.
  shortenerIgnoreList: jsonb("shortener_ignore_list").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Domains whose redirect chains should never be followed (e.g. docs.google.com). The redirect
  // resolver skips these when scanning a bookmark URL or processing newsletter imports.
  redirectIgnoreList: jsonb("redirect_ignore_list").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // User-defined query params to strip in addition to TRACKING_PARAMS (e.g. "ref", "source").
  customStripParams: jsonb("custom_strip_params").$type<string[]>(),
  // Imports blacklist: links matching these entries are dropped from future imports. NOT NULL on the
  // populated app_settings table → pre-applied in migrate.ts to keep push additive (renamed from
  // `newsletter_blacklist` via a guarded migrate.ts step; see the ADD COLUMN / RENAME steps).
  importBlacklist: jsonb("import_blacklist").$type<ImportBlacklistEntry[]>().notNull().default(sql`'[]'::jsonb`),
  // Markdown rendered at the top of the homepage.
  homepageText: text("homepage_text").notNull().default(""),
  // Desktop width of the homepage text block: "full" | "half".
  homepageTextWidth: text("homepage_text_width").notNull().default("full"),
  // When true, the Bookmark Quick Add form appears on the homepage.
  bookmarkQuickAddEnabled: boolean("bookmark_quick_add_enabled").notNull().default(false),
  // Desktop width of the homepage Quick Add block: "full" | "half".
  bookmarkQuickAddWidth: text("bookmark_quick_add_width").notNull().default("full"),
  // How the homepage Quick Add form is presented: "collapsible" | "expanded".
  bookmarkQuickAddDisplay: text("bookmark_quick_add_display").notNull().default("collapsible"),
  // When true, the default "Homepage" title and description are hidden on the homepage.
  homepageHeaderHidden: boolean("homepage_header_hidden").notNull().default(false),
  // When false, the homepage text block is hidden even if homepage_text is non-empty.
  homepageTextEnabled: boolean("homepage_text_enabled").notNull().default(true),
  // When true, the Search from Homepage bar appears on the homepage. Nullable (push-safe additive);
  // the service reads it as `?? false`.
  searchEnabled: boolean("search_enabled"),
  // Desktop width of the homepage Search block: "full" | "half". Nullable; coerced via asWidth.
  searchWidth: text("search_width"),
  // Order the top-of-homepage widgets render in. Nullable; resolved via resolveHomepageWidgetOrder.
  widgetOrder: jsonb("widget_order").$type<HomepageWidget[]>(),
  // When on, the left sidebar shows a link to the Coolify instance (opens in a new tab).
  coolifyLinkEnabled: boolean("coolify_link_enabled").notNull().default(false),
  // URL of the Coolify instance shown in the sidebar when coolify_link_enabled is on.
  coolifyUrl: text("coolify_url").notNull().default(""),
  // When on, the left sidebar shows a link to the Swagger/OpenAPI docs at /docs.
  docsLinkEnabled: boolean("docs_link_enabled").notNull().default(false),
  // When on, the left sidebar shows a link to the Storybook UI at /storybook.
  storybookLinkEnabled: boolean("storybook_link_enabled").notNull().default(false),
  // When on, the left sidebar shows a link to the Drizzle Gateway instance (opens in a new tab).
  drizzleGatewayLinkEnabled: boolean("drizzle_gateway_link_enabled").notNull().default(false),
  // URL of the Drizzle Gateway instance shown in the sidebar when drizzle_gateway_link_enabled is on.
  drizzleGatewayUrl: text("drizzle_gateway_url").notNull().default(""),
  // When on, the left sidebar shows a link to the GitHub repository (opens in a new tab).
  githubLinkEnabled: boolean("github_link_enabled").notNull().default(false),
  // --- Sidebar customization (group A): which left-sidebar items/groups are hidden. ---
  // Category IDs hidden in the left sidebar. Empty = all visible.
  hiddenCategoryIds: jsonb("hidden_category_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Category IDs shown under "See More" in the left sidebar (not hidden outright).
  seeMoreCategoryIds: jsonb("see_more_category_ids").$type<string[]>(),
  // Taxonomy item keys hidden in the left sidebar.
  hiddenTaxonomyItems: jsonb("hidden_taxonomy_items").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Taxonomy item keys shown under "See More" in the left sidebar (not hidden outright).
  seeMoreTaxonomyItems: jsonb("see_more_taxonomy_items").$type<string[]>(),
  // Customization item keys hidden in the left sidebar.
  hiddenCustomizationItems: jsonb("hidden_customization_items").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Customization item keys shown under "See More" in the left sidebar (not hidden outright).
  seeMoreCustomizationItems: jsonb("see_more_customization_items").$type<string[]>(),
  // Management item keys hidden in the left sidebar.
  hiddenManagementItems: jsonb("hidden_management_items").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Group keys for entire sidebar sections that are disabled.
  hiddenSidebarGroups: jsonb("hidden_sidebar_groups").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Connector link-out keys hidden from the sidebar's Connectors section. Nullable (read as `?? []`).
  hiddenConnectorLinks: jsonb("hidden_connector_links").$type<string[]>(),
  // Connector link-out keys shown under "See More" in the Connectors section. Nullable (read as `?? []`).
  seeMoreConnectorLinks: jsonb("see_more_connector_links").$type<string[]>(),
  // --- Automation & behavior (group B). ---
  // When on, blurring the bookmark URL field auto-fetches the page title.
  autoFetchTitle: boolean("auto_fetch_title").notNull().default(true),
  // When on, the Add Bookmark Images section starts collapsed and the page image is fetched on save.
  autoFetchImage: boolean("auto_fetch_image").notNull().default(true),
  // When on, saving a bookmark whose title contains a tag's name auto-applies that tag.
  autoApplyTitleTags: boolean("auto_apply_title_tags").notNull().default(false),
  // When on, saving a bookmark whose title contains a location's name auto-applies that location.
  // Nullable (no NOT NULL) so `drizzle-kit push` applies it without an interactive prompt; the
  // service reads it as `?? false`.
  autoApplyTitleLocations: boolean("auto_apply_title_locations"),
  // When on, quick-saves from the PWA share target skip the Inbox and are added directly as
  // bookmarks. Nullable (no NOT NULL) so `drizzle-kit push` applies it without an interactive
  // prompt; the service reads it as `?? false`.
  shareBypassInbox: boolean("share_bypass_inbox"),
  // User-configurable fallback category for new/uncategorized bookmarks. Null = use the seeded
  // built-in "Default" category (ensureDefaultCategory()). Nullable FK → push-safe additive, no
  // migrate.ts step. onDelete: "set null" self-heals back to the seeded default if the configured
  // category is ever deleted.
  defaultCategoryId: uuid("default_category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // Bookmark Graph "Related bookmarks" config: per-dimension weights + max count. Null = defaults.
  // Nullable jsonb = push-safe additive; the resolver merges it over DEFAULT_BOOKMARK_GRAPH_SETTINGS.
  bookmarkGraph: jsonb("bookmark_graph").$type<BookmarkGraphSettings>(),
  // Person `labeledWebsites` label-matching config: which label counts as "website" / "biography"
  // for avatar auto-fetch + social-link detection. Null = defaults ("website" / "biography").
  // Nullable jsonb = push-safe additive; the resolver merges it over DEFAULT_PERSON_SOURCE_LABEL_SETTINGS.
  personSourceLabels: jsonb("person_source_labels").$type<PersonSourceLabelSettings>(),
  // --- Display & detail preferences (group C). ---
  // Bookmark detail image size: "small" | "medium" | "large".
  bookmarkDetailImageSize: text("bookmark_detail_image_size").notNull().default("medium"),
  // Bookmark detail video size: "standard" | "half" | "twoThirds" | "fullwidth".
  bookmarkDetailVideoSize: text("bookmark_detail_video_size").notNull().default("standard"),
  // Bookmark detail layout: "single" | "tabbed".
  bookmarkDetailLayout: text("bookmark_detail_layout").notNull().default("single"),
  // Bookmark card thumbnail size (image-left/row card layout): "small" | "medium" | "large".
  bookmarkCardThumbnailSize: text("bookmark_card_thumbnail_size").notNull().default("medium"),
  // Interface language: "en" | "ja".
  interfaceLanguage: text("interface_language").notNull().default("en"),
  // Retired (filters now live in the always-on listing search box). Columns kept — declared but
  // unread — so `drizzle-kit push` never proposes a destructive DROP; safe to remove in a later
  // migrate.ts drop step. Superseded by `searchBoxPinned`.
  filterLocation: text("filter_location"),
  filtersInDrawer: boolean("filters_in_drawer").notNull().default(false),
  filtersHidden: boolean("filters_hidden").notNull().default(false),
  // When true, the listing search/filters/sort box floats (sticks to the top while the list scrolls).
  searchBoxPinned: boolean("search_box_pinned").notNull().default(false),
  // Width component of the built-in "Cropped" aspect ratio (default 16).
  croppedWidth: integer("cropped_width").notNull().default(16),
  // Height component of the built-in "Cropped" aspect ratio (default 9).
  croppedHeight: integer("cropped_height").notNull().default(9),
  // Per-type icon overrides for the Custom Properties listing. Null = all defaults.
  customPropertyTypeIcons: jsonb("custom_property_type_icons").$type<Record<string, string>>(),
  // Filter facet keys / custom-property ids that are NOT shown by default in the filter rail
  // (added on demand via the "Add filter" control). Null/[] = every filter shows by default.
  onDemandFilters: jsonb("on_demand_filters").$type<string[]>(),
  // User-defined order of filter keys (facet keys + custom-property ids) in the filter rail.
  // Null/[] = default order.
  filterOrder: jsonb("filter_order").$type<string[]>(),
  // Filter keys hidden by default on small (mobile) screens (behave as on-demand there).
  // Null/[] = nothing extra hidden on mobile.
  mobileHiddenFilters: jsonb("mobile_hidden_filters").$type<string[]>(),
  // Default sort (field + direction) applied to bookmark listings when no explicit URL sort param.
  // Null = today's createdAt DESC fallback.
  defaultBookmarkSort: jsonb("default_bookmark_sort").$type<BookmarkFieldSort>(),
  // Language to assume for Han-only (no-kana) names, which are ambiguous Japanese vs. Chinese:
  // "ja" | "zh". Nullable so `drizzle-kit push` stays additive; the resolver defaults it to "ja".
  hanScriptLanguage: text("han_script_language"),
  // The language a multilingual entity's secondary display name is drawn from (breadcrumbs, etc.).
  // Null = auto (English-tagged name, else the first other name).
  secondaryLanguageId: uuid("secondary_language_id").references(() => languages.id, {
    onDelete: "set null",
  }),
  // The language used as the de-emphasized fallback secondary display name / sort fallback when no
  // preferred/secondary-language name matches. Null = English (the historical hardcoded behavior).
  fallbackLanguageId: uuid("fallback_language_id").references(() => languages.id, {
    onDelete: "set null",
  }),
  // Prompt text used to instruct an AI to summarize bookmarks in the AI Summary Queue.
  aiSummarizationPrompt: text("ai_summarization_prompt").notNull().default(""),
  // When on, the generated summarization prompt also asks the AI to suggest tags per bookmark.
  // Lone nullable column = push-safe additive (null coalesced to false in the service).
  aiSummarizationSuggestTags: boolean("ai_summarization_suggest_tags"),
  // Prompt text used to instruct an AI to suggest tags for untagged bookmarks (AI Autotag).
  // Nullable = push-safe additive (null coalesced to "" in the service).
  aiAutotagPrompt: text("ai_autotag_prompt"),
  // When on, the generated autotag prompt lists the user's existing tags so the AI reuses them.
  // Lone nullable column = push-safe additive (null coalesced to false in the service).
  aiAutotagIncludeExistingTags: boolean("ai_autotag_include_existing_tags"),
  // Prompt text used to instruct an AI to reorganize (reparent) the tags under a given parent.
  // Nullable = push-safe additive (null coalesced to "" in the service).
  tagReparentPrompt: text("tag_reparent_prompt"),
  // Prompt template for the bookmark edit AI-update tab (update checked fields via an external AI).
  // Nullable = push-safe additive (null coalesced to "" in the service).
  bookmarkAiUpdatePrompt: text("bookmark_ai_update_prompt"),
  // Prompt template for the AI Bulk Edit action page (update checked fields across many bookmarks).
  // Nullable = push-safe additive (null coalesced to "" in the service).
  aiBulkEditPrompt: text("ai_bulk_edit_prompt"),
  // Tag ids the AI Bulk Edit prompt must not offer to the AI. Nullable jsonb = push-safe additive
  // (null coalesced to [] in the service).
  aiBulkEditExcludedTagIds: jsonb("ai_bulk_edit_excluded_tag_ids").$type<string[]>(),
  // When on (the default), the AI Bulk Edit prompt drops parent tags from the vocabulary and prefers
  // leaf tags. Nullable = push-safe additive (null coalesced to true in the service).
  aiBulkEditPreferLeafTags: boolean("ai_bulk_edit_prefer_leaf_tags"),
  // Reusable preamble for the AI Prompt Builder action page (ask an AI a question about a set of
  // bookmarks). Nullable = push-safe additive (null coalesced to "" in the service).
  aiPromptBuilderPrompt: text("ai_prompt_builder_prompt"),
  // Free-form Markdown note shown in the sidebar footer Scratchpad.
  // Nullable = push-safe additive (null coalesced to "" in the service).
  scratchpadText: text("scratchpad_text"),
  // Hosted metadata provider (Microlink-compatible) configured from Settings → Connectors.
  // Nullable = push-safe additive; env vars are used as fallback when these are null.
  hostedMetadataEndpoint: text("hosted_metadata_endpoint"),
  // API key for the hosted metadata provider; stored encrypted when APP_SECRET is configured.
  hostedMetadataApiKey: text("hosted_metadata_api_key"),
  hostedMetadataProvider: text("hosted_metadata_provider"),
  // ArchiveBox base URL configured from Settings → Connectors. Nullable = push-safe additive;
  // ARCHIVEBOX_ENDPOINT env var is used as fallback when null.
  archiveBoxEndpoint: text("archive_box_endpoint"),
  // Kavita base URL configured from Settings → Connectors. Nullable = push-safe additive;
  // KAVITA_ENDPOINT env var is used as fallback when null.
  kavitaEndpoint: text("kavita_endpoint"),
  // Optional browser-facing URL for the sidebar's Kavita link-out (Settings → Connectors), used
  // when the browser reaches Kavita at a different address than the container does. Nullable =
  // push-safe additive; the sidebar link falls back to kavitaEndpoint when null.
  kavitaSidebarUrl: text("kavita_sidebar_url"),
  // API key for the Kavita server; stored encrypted when APP_SECRET is configured.
  // KAVITA_API_KEY env var is used as fallback when null.
  kavitaApiKey: text("kavita_api_key"),
  // Plex base URL configured from Settings → Connectors. Nullable = push-safe additive;
  // PLEX_ENDPOINT env var is used as fallback when null.
  plexEndpoint: text("plex_endpoint"),
  // X-Plex-Token for the Plex server; stored encrypted when APP_SECRET is configured.
  // PLEX_TOKEN env var is used as fallback when null.
  plexToken: text("plex_token"),
  // API key for the YouTube Data API v3, configured from Settings → Connectors; stored encrypted
  // when APP_SECRET is configured. Nullable = push-safe additive; the YOUTUBE_API_KEY env var is
  // used as fallback when null.
  youtubeApiKey: text("youtube_api_key"),
  // API key for CARTO basemap tiles (the Locations map's borderless style), configured from
  // Settings → Connectors; stored encrypted when APP_SECRET is configured. Nullable = push-safe
  // additive; the CARTO_API_KEY env var is used as fallback when null.
  cartoApiKey: text("carto_api_key"),
  // YouTube embed host preference (Settings → Connectors): true/null = privacy-enhanced
  // youtube-nocookie.com (the default); false = plain youtube.com. Nullable = push-safe additive.
  useNoCookieYoutubeEmbeds: boolean("use_no_cookie_youtube_embeds"),
  // Image-URL blacklist (Settings → Connectors): patterns that exclude matching candidate images
  // from a URL scan. Display/scan-only, never touches the bookmark cache. Nullable = push-safe
  // additive; the service reads `?? []`.
  imageUrlBlacklist: jsonb("image_url_blacklist").$type<string[]>(),
  // Per-Nominatim-placeType map display config (Settings → Locations + the map "Levels" overlay):
  // a sparse Record<placeTypeKey, { displayMode: "pin"|"area", visible, sortOrder }>. Display-only,
  // so it never touches the bookmark cache. Nullable = push-safe additive; the service reads `?? {}`.
  placeTypeDisplay: jsonb("place_type_display").$type<PlaceTypeDisplayConfig>(),
  // Named "level" groups of Nominatim place types (Settings → Locations + the map "Levels" overlay):
  // an ordered array of { id, name, placeTypes[], displayMode, visible, sortOrder }. The source of
  // truth the UI edits; the per-placeType display config the map/sort consume is derived from it.
  // Display-only, so it never touches the bookmark cache. Nullable = push-safe additive.
  placeTypeLevelGroups: jsonb("place_type_level_groups").$type<PlaceTypeLevelGroupConfig>(),
  // Per-Nominatim-placeType map-pin icon overrides (Settings → Locations "Place Type Icons"):
  // a sparse Record<placeTypeKey, lucideIconName>. Configured per place type (not per level group)
  // so types in one group can differ. Display-only, never touches the bookmark cache. Nullable =
  // push-safe additive; the service reads `?? {}`.
  placeTypeIcons: jsonb("place_type_icons").$type<PlaceTypeIconConfig>(),
  // Per-Nominatim-placeType map color overrides (Settings → Locations "Pin Style"): a sparse
  // Record<placeTypeKey, "#rrggbb">. Configured per place type (not per level group) so types in one
  // group can render in distinct colors; resolved override-wins over the group color. Display-only,
  // never touches the bookmark cache. Nullable = push-safe additive; the service reads `?? {}`.
  placeTypeColors: jsonb("place_type_colors").$type<PlaceTypeColorConfig>(),
  // Minimum area (km²) an "area"-mode location's boundary must have to still render as a polygon on
  // the map; smaller boundaries render as a pin instead. 0/null disables the threshold. Nullable =
  // push-safe additive; the service reads `?? 0`.
  minAreaPinThresholdKm2: real("min_area_pin_threshold_km2"),
  // How many bookmarks to show per page on listing pages. Nullable = push-safe additive; the
  // service clamps to a positive integer and falls back to the default (25) when null.
  bookmarksPerPage: integer("bookmarks_per_page"),
  // Scale factor applied to every rendered map pin's size (1 = default size). Nullable = push-safe
  // additive; the service clamps to [MAP_PIN_SCALE_MIN, MAP_PIN_SCALE_MAX] and falls back to 1 when null.
  mapPinScale: real("map_pin_scale"),
  // Default values pre-filled into the "Page screenshot" controls on a bookmark's Edit → Image tab
  // (Settings → Media → Screenshot Defaults). Nullable = push-safe additive; the service clamps and
  // falls back to the hardcoded capture defaults (no delay, 1280x720, no scroll) when null.
  screenshotDefaultDelayMs: integer("screenshot_default_delay_ms"),
  screenshotDefaultWidth: integer("screenshot_default_width"),
  screenshotDefaultHeight: integer("screenshot_default_height"),
  screenshotDefaultScrollDistance: integer("screenshot_default_scroll_distance"),
  // Longest-edge cap (px) and WebP quality (1-100) applied when resizing/compressing a newly
  // processed image (Settings → Display → Media). Nullable = push-safe additive; the service
  // clamps and falls back to the hardcoded pipeline defaults (1200px, quality 80) when null.
  maxImageEdge: integer("max_image_edge"),
  imageQuality: integer("image_quality"),
  // --- Add Bookmark form field placement (Settings → Display → Add Bookmark Form). ---
  // Standard field keys placed in the collapsible Advanced section. Nullable = push-safe additive;
  // the service reads `?? DEFAULT_BOOKMARK_ADD_FORM_SETTINGS.advancedFields` (a stored `[]` is a
  // valid value and is NOT treated as unset).
  bookmarkFormAdvancedFields: jsonb("bookmark_form_advanced_fields").$type<string[]>(),
  // Standard field keys hidden from the Add Bookmark form entirely. Nullable = push-safe additive;
  // same `?? default` / stored-`[]`-is-valid rule as above.
  bookmarkFormHiddenFields: jsonb("bookmark_form_hidden_fields").$type<string[]>(),
  // Placement ("default" | "advanced" | "hidden") per built-in detail custom-property slug, keyed by
  // slug. Nullable = push-safe additive; the service merges this over
  // `DEFAULT_BOOKMARK_ADD_FORM_SETTINGS.builtInPropertyPlacements` so a future built-in that defaults
  // to hidden stays hidden for users with a saved settings row that predates it.
  bookmarkFormBuiltInPlacements: jsonb("bookmark_form_built_in_placements").$type<Record<string, string>>(),
  // Placement ("default" | "advanced" | "hidden") per standard field, keyed by field. Nullable =
  // push-safe additive. The service merges this over
  // `DEFAULT_BOOKMARK_ADD_FORM_SETTINGS.standardFieldPlacements` so a newly-added standard field
  // inherits its default (e.g. hidden) for users with a saved settings row that predates it. This
  // replaces the legacy `bookmarkFormAdvancedFields`/`bookmarkFormHiddenFields` arrays above, which
  // are kept only so an existing row's choices can be derived on first read (see the service).
  bookmarkFormStandardPlacements: jsonb("bookmark_form_standard_placements").$type<Record<string, string>>(),
  // When true, fields a URL/title automation (an Autofill Rule or the URL scan) filled are lifted
  // into the create form's main area regardless of their configured Advanced/Hidden placement.
  // Nullable = push-safe additive; the service reads `?? false`.
  bookmarkFormRevealAutofilledInMain: boolean("bookmark_form_reveal_autofilled_in_main"),
  // Conditional placement overrides for the create form (Settings → Display → Add Bookmark Form →
  // Advanced Rules). Each rule is a condition tree + sparse placement maps; matching rules are
  // overlaid on the base placements. Nullable = push-safe additive (a lone new column, no new table);
  // the service reads `?? []`.
  bookmarkFormAdvancedRules: jsonb("bookmark_form_advanced_rules").$type<BookmarkAddFormAdvancedRule[]>(),
  // Scheduled database backups (Settings → Advanced → Backups). The non-secret config is one jsonb
  // blob the service merges over its defaults; each secret (SFTP password, the app's SFTP private
  // key, the S3 secret key) is its own column so it can be encrypted at rest (`maybeEncrypt`, the
  // connector-key pattern) and never returned; the last run's outcome is display-only status. All
  // nullable = push-safe additive.
  backupSettings: jsonb("backup_settings").$type<Partial<StoredBackupSettings>>(),
  backupSftpPassword: text("backup_sftp_password"),
  backupSftpPrivateKey: text("backup_sftp_private_key"),
  backupS3SecretAccessKey: text("backup_s3_secret_access_key"),
  backupLastRun: jsonb("backup_last_run").$type<BackupRun>(),
});

/**
 * `homepage_sections` — user-defined, ordered sections that appear on the homepage. Each section
 * has its own condition filter; bookmarks matching that filter are shown under the section's title
 * and description. `sort_order` controls the display sequence.
 */
export const homepageSections = pgTable("homepage_sections", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  description: text("description"),
  conditions: jsonb("conditions").$type<ConditionTree>().notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  hideIfEmpty: boolean("hide_if_empty").notNull().default(false),
  columns: integer("columns").notNull().default(2),
  imageMode: boolean("image_mode").notNull().default(true),
  imageCropMode: text("image_crop_mode"),
  imageLayout: text("image_layout").notNull().default("above"),
  imageVisibility: text("image_visibility").notNull().default("shown"),
  viewMode: text("view_mode").notNull().default("cards"),
  // Per-zone field placements for this section's cards (card-body sub-zones + image corners). NULL =
  // fall back to the Default card display rule (legacy sections); concrete once edited. Supersedes
  // hidden_card_fields + corner_overlays. Nullable jsonb = push-safe additive.
  fieldZones: jsonb("field_zones").$type<CardFieldZones>(),
  // Per-body-zone layout (flex vs grid). NULL = fall back to defaults. Nullable jsonb = push-safe.
  cardZoneLayouts: jsonb("card_zone_layouts").$type<CardZoneLayouts>(),
  hiddenCardFields: jsonb("hidden_card_fields").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // When true, custom properties placed in an image corner are overlaid on this section's card
  // images; when false they fall back to badges. NOT NULL on the populated table → pre-applied in
  // migrate.ts to keep push additive.
  cornerOverlays: boolean("corner_overlays").notNull().default(true),
  // When true, the website pill is hidden on this section's cards for a bookmark that also has a
  // YouTube channel. Owned per-section so homepage cards never fall back to the Default card display
  // rule. NOT NULL DEFAULT false on the populated table → pre-applied in migrate.ts to keep push additive.
  hideWebsiteForYouTube: boolean("hide_website_for_youtube").notNull().default(false),
  // Bookmark ordering for this section (matches the Listings page Sort control), or NULL for the
  // default order. Applied client-side. Nullable jsonb = push-safe additive.
  sort: jsonb("sort").$type<BookmarkSort>(),
  // Maximum number of bookmarks to show in this section, applied client-side after sorting, or NULL
  // for no limit. Nullable integer = push-safe additive.
  bookmarkLimit: integer("bookmark_limit"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

/**
 * `card_display_rules` — prioritized rules that override per-card display for bookmarks matching a
 * `conditions` tree. Resolved client-side at render: for each card the highest-priority matching rule
 * supplies each display attribute (layered merge), falling back to the singleton Default rule
 * (`is_default`, always matches, lowest priority, fully concrete). Display columns are nullable so a
 * non-default rule can leave an attribute to "inherit". Unlike `homepage_sections` there are no
 * `columns`/`view_mode` columns — grid column count and card/table view stay page-level. Push-safe:
 * a brand-new table with nullable display columns.
 */
export const cardDisplayRules = pgTable("card_display_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // Nullable so existing rows are push-safe; backfilled to a unique value on boot.
  slug: text("slug"),
  description: text("description"),
  conditions: jsonb("conditions").$type<ConditionTree>().notNull(),
  // Lower sorts first (higher priority). The Default rule is kept pinned last.
  sortOrder: integer("sort_order").notNull().default(0),
  // The singleton baseline rule: always matches, cannot be deleted, carries concrete display values.
  isDefault: boolean("is_default").notNull().default(false),
  // Display overrides. NULL = inherit (fall through to a lower-priority rule / the Default).
  // Per-zone field placements (card / image corners). A field key absent from all zones is hidden;
  // supersedes hidden_card_fields + the per-property corner columns. Nullable jsonb = push-safe.
  fieldZones: jsonb("field_zones").$type<CardFieldZones>(),
  // Per-body-zone layout (flex vs grid). NULL = inherit. Concrete on the Default rule. Nullable jsonb
  // = push-safe additive.
  cardZoneLayouts: jsonb("card_zone_layouts").$type<CardZoneLayouts>(),
  imageMode: text("image_mode"),
  imageVisibility: text("image_visibility"),
  imageLayout: text("image_layout"),
  hideWebsiteForYouTube: boolean("hide_website_for_youtube"),
  // The dynamic card-body sections (Card Display simplification): the single-config replacement for
  // the four fixed body zones in field_zones. Only the Default row uses it; the four image corners
  // continue to live in field_zones (image-* keys). Lone nullable jsonb = push-safe additive.
  sections: jsonb("sections").$type<CardDisplaySection[]>(),
  // DEPRECATED: superseded by field_zones (which folds in visibility + corner placement). Retained
  // so the boot backfill can read it and push stays additive-only. Drop in a follow-up.
  hiddenCardFields: jsonb("hidden_card_fields").$type<string[]>(),
  cornerOverlays: boolean("corner_overlays"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("card_display_rules_slug_unique").on(table.slug),
]);

/**
 * `entity_layouts` — one stored layout per layoutable entity kind (`LayoutableEntityKind` in
 * @eesimple/types), for the per-entity "Page Layouts" editor (#1106). Nullable `layout` jsonb =
 * push-safe additive; an absent row or null layout means "no override" — the client's
 * `resolveLayout` falls back to the kind's code-defined default, so there is no boot seed (unlike
 * `card_display_rules`, which needs a concrete singleton Default row). The server stores/returns
 * this jsonb as opaque data — it validates shape only (`isValidEntityLayout`), never which field
 * keys are legal for a given kind.
 */
export const entityLayouts = pgTable("entity_layouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityKind: text("entity_kind").notNull(),
  layout: jsonb("layout").$type<EntityLayout>(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  // A `uniqueIndex`, NOT a table `unique()` constraint — see the composite-unique push-prompt rule
  // in CLAUDE.md. Single-column here, but kept as an index for consistency with the migrate.ts
  // pre-create step below (declaring it identically in both places keeps push's diff for it empty).
  uniqueIndex("entity_layouts_entity_kind_unique").on(table.entityKind),
]);

/**
 * `imports` — one row per ingest event (paste / fetched URL / uploaded file). Groups the extracted
 * candidate links (`import_items`) so the Inbox review queue can show "review this import's N links".
 * An import optionally belongs to a newsletter publication (its one source today); later sources
 * (e.g. listicles) reuse the same table with `newsletterId` null. Renamed from `newsletter_imports`
 * via a guarded `migrate.ts` step.
 */
export const imports = pgTable("imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  // "paste" | "url" | "upload" — text so a new ingest source needs no migration (mirrors bookmark_images.source).
  source: text("source").notNull(),
  // Optional human label / uploaded filename for the import.
  title: text("title"),
  // The fetched "view in browser" post URL when source = "url"; NULL otherwise.
  sourceUrl: text("source_url"),
  // The newsletter (taxonomy) this import belongs to, chosen in the import form. Its default
  // category / tags / media type are applied to the bookmarks created on approval. Nullable
  // (push-safe additive); set null when the newsletter is deleted.
  newsletterId: uuid("newsletter_id").references((): AnyPgColumn => newsletters.id, {
    onDelete: "set null",
  }),
  // Default category applied to every link approved from this import (per-item override wins).
  // Nullable FK → push-safe additive, no migrate.ts step.
  defaultCategoryId: uuid("default_category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // Background-queue status: "queued" | "processing" | "complete" | "failed". Text so new states
  // need no migration (mirrors `source`). Nullable → push-safe additive; NULL = legacy import
  // created before queuing, treated as complete.
  status: text("status"),
  // Live progress filled in by the worker: total links to process and how many are done. Nullable
  // integers → push-safe additive, no migrate.ts step.
  totalCount: integer("total_count"),
  processedCount: integer("processed_count"),
  // Free-text reason when status = "failed" (e.g. the page fetch failed).
  errorReason: text("error_reason"),
  // Accumulated URLs of items that were approved, blocked, or rejected (appended on each transition).
  // Nullable text[] columns → push-safe additive; NULL coalesces to [] in the service layer.
  // Populated so the URL history survives the Import Settings purge and can later drive rule suggestions.
  allowedUrls: text("allowed_urls").array(),
  blockedUrls: text("blocked_urls").array(),
  rejectedUrls: text("rejected_urls").array(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("imports_newsletter_id_idx").on(table.newsletterId),
  index("imports_default_category_id_idx").on(table.defaultCategoryId),
]);

/**
 * `import_items` — one extracted candidate article link per row, awaiting review in the Inbox.
 * Nothing here is a real bookmark: approving an item creates one via the bookmark service and flags
 * the item for deletion. Staging-only data, so writes here never touch the bookmark evaluation cache.
 * Renamed from `newsletter_import_items` via a guarded `migrate.ts` step.
 */
export const importItems = pgTable("import_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  importId: uuid("import_id").notNull().references(() => imports.id, {
    onDelete: "cascade",
  }),
  // The URL we'll save — the original link after redirect-unwrap + canonicalize. NULL when unwrap
  // failed (the row is kept for review with status = "error").
  url: text("url"),
  // The original (possibly tracker-wrapped) href as extracted from the source.
  rawUrl: text("raw_url").notNull(),
  // Seed title (anchor text, later overwritten by enrichment or a user edit).
  title: text("title"),
  description: text("description"),
  imageUrl: text("image_url"),
  // The surrounding source passage (paragraph + nearest heading) the link was found in. Nullable.
  newsletterContext: text("newsletter_context"),
  // The visible anchor text the link was extracted from.
  anchorText: text("anchor_text"),
  // Per-item category override applied on approval. Nullable FK → push-safe additive.
  categoryId: uuid("category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // "pending" | "approved" | "rejected" | "duplicate" | "error" | "blocked" — text so new states need no migration.
  status: text("status").notNull().default("pending"),
  // Flagged for deletion once a bookmark has been created from it (or it was blocked). The Import
  // Settings purge sweeps marked-for-deletion + blocked rows. NOT NULL DEFAULT false → pre-applied in
  // migrate.ts to keep push additive (see the ADD COLUMN IF NOT EXISTS step).
  markedForDeletion: boolean("marked_for_deletion").notNull().default(false),
  // When status = "duplicate", the existing bookmark this collided with. `set null` so deleting it
  // doesn't cascade away the staged row.
  duplicateBookmarkId: uuid("duplicate_bookmark_id").references((): AnyPgColumn => bookmarks.id, {
    onDelete: "set null",
  }),
  // When status = "approved", the bookmark created from this item.
  createdBookmarkId: uuid("created_bookmark_id").references((): AnyPgColumn => bookmarks.id, {
    onDelete: "set null",
  }),
  // Free-text reason when status = "error".
  errorReason: text("error_reason"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  index("import_items_import_id_idx").on(table.importId),
  index("import_items_category_id_idx").on(table.categoryId),
  index("import_items_duplicate_bookmark_id_idx").on(table.duplicateBookmarkId),
  index("import_items_created_bookmark_id_idx").on(table.createdBookmarkId),
]);

export const importsRelations = relations(imports, ({
  one,
  many,
}) => ({
  items: many(importItems),
  newsletter: one(newsletters, {
    fields: [imports.newsletterId],
    references: [newsletters.id],
  }),
  bookmarks: many(bookmarks),
}));

export const importItemsRelations = relations(importItems, ({
  one,
}) => ({
  import: one(imports, {
    fields: [importItems.importId],
    references: [imports.id],
  }),
}));

/** `property_categories` join — many-to-many between custom properties and categories. */
export const propertyCategories = pgTable("property_categories", {
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  categoryId: uuid("category_id").notNull().references(() => categories.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.propertyId, table.categoryId],
  }),
  index("property_categories_category_id_idx").on(table.categoryId),
]);

/** `property_media_types` join — many-to-many between custom properties and media types. */
export const propertyMediaTypes = pgTable("property_media_types", {
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  mediaTypeId: uuid("media_type_id").notNull().references(() => mediaTypes.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.propertyId, table.mediaTypeId],
  }),
  index("property_media_types_media_type_id_idx").on(table.mediaTypeId),
]);

/**
 * `autofill_rules` — user-defined rules that prefill the Add-Bookmark form. A rule matches a
 * bookmark against its `conditions` tree, then applies a category, tags, and custom-property
 * values (stored in the child tables below).
 */
export const autofillRules = pgTable("autofill_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name (e.g. "github-recipes"). Backfilled at boot.
  slug: text("slug"),
  // Optional free-form description shown alongside the rule.
  description: text("description"),
  // The match predicate tree describing when this rule applies. Nullable only during rollout:
  // existing rows are backfilled from the legacy columns below at boot, then the service always
  // writes it.
  conditions: jsonb("conditions").$type<ConditionTree>(),
  // @deprecated Superseded by `conditions`. Kept (nullable) so existing rows can be backfilled
  // before a follow-up migration drops them.
  field: text("field"),
  operator: text("operator"),
  pattern: text("pattern"),
  // The category this rule assigns; NULL means the rule leaves the category alone.
  setCategoryId: uuid("set_category_id").references((): AnyPgColumn => categories.id, {
    onDelete: "set null",
  }),
  // The media type this rule assigns; NULL means the rule leaves the media type alone.
  setMediaTypeId: uuid("set_media_type_id").references((): AnyPgColumn => mediaTypes.id, {
    onDelete: "set null",
  }),
  // Lower sorts first; later (higher) rules win for single-valued targets when several match.
  sortOrder: integer("sort_order").notNull().default(0),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("autofill_rules_slug_unique").on(table.slug),
  index("autofill_rules_set_category_id_idx").on(table.setCategoryId),
  index("autofill_rules_set_media_type_id_idx").on(table.setMediaTypeId),
]);

/** `autofill_rule_tags` — tiered tags a rule applies to a matching bookmark. */
export const autofillRuleTags = pgTable("autofill_rule_tags", {
  ruleId: uuid("rule_id").notNull().references(() => autofillRules.id, {
    onDelete: "cascade",
  }),
  tagId: uuid("tag_id").notNull().references(() => tags.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.ruleId, table.tagId],
  }),
  index("autofill_rule_tags_tag_id_idx").on(table.tagId),
]);

/** `autofill_rule_locations` — locations a rule applies to a matching bookmark. */
export const autofillRuleLocations = pgTable("autofill_rule_locations", {
  ruleId: uuid("rule_id").notNull().references(() => autofillRules.id, {
    onDelete: "cascade",
  }),
  locationId: uuid("location_id").notNull().references(() => locations.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.ruleId, table.locationId],
  }),
  index("autofill_rule_locations_location_id_idx").on(table.locationId),
]);

/** `autofill_rule_number_values` — number custom-property values a rule applies. */
export const autofillRuleNumberValues = pgTable("autofill_rule_number_values", {
  ruleId: uuid("rule_id").notNull().references(() => autofillRules.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: real("value").notNull(),
  // High end of a ratingScale range default (`value` = low end). Lone nullable column → push-safe.
  valueEnd: real("value_end"),
}, table => [
  primaryKey({
    columns: [table.ruleId, table.propertyId],
  }),
  index("autofill_rule_number_values_property_id_idx").on(table.propertyId),
]);

/** `autofill_rule_boolean_values` — boolean custom-property values a rule applies. */
export const autofillRuleBooleanValues = pgTable("autofill_rule_boolean_values", {
  ruleId: uuid("rule_id").notNull().references(() => autofillRules.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: boolean("value").notNull(),
}, table => [
  primaryKey({
    columns: [table.ruleId, table.propertyId],
  }),
  index("autofill_rule_boolean_values_property_id_idx").on(table.propertyId),
]);

/** `autofill_rule_datetime_values` — date/time custom-property values a rule applies. */
export const autofillRuleDateTimeValues = pgTable("autofill_rule_datetime_values", {
  ruleId: uuid("rule_id").notNull().references(() => autofillRules.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: text("value").notNull(),
}, table => [
  primaryKey({
    columns: [table.ruleId, table.propertyId],
  }),
  index("autofill_rule_datetime_values_property_id_idx").on(table.propertyId),
]);

/** `autofill_rule_exemptions` — bookmarks the user has opted out of backfill for a specific rule. */
export const autofillRuleExemptions = pgTable("autofill_rule_exemptions", {
  ruleId: uuid("rule_id").notNull().references(() => autofillRules.id, {
    onDelete: "cascade",
  }),
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  primaryKey({
    columns: [table.ruleId, table.bookmarkId],
  }),
  index("autofill_rule_exemptions_bookmark_id_idx").on(table.bookmarkId),
]);

/** `import_rules` — ordered rules evaluated against each candidate URL during inbox ingestion. */
export const importRules = pgTable("import_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  conditions: jsonb("conditions").$type<ConditionTree>().notNull(),
  action: text("action").notNull().default("reject"),
  sortOrder: integer("sort_order").notNull().default(0),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("import_rules_slug_unique").on(table.slug),
]);

export type ImportRuleRow = typeof importRules.$inferSelect;

/** `category_number_defaults` — default number property values for new bookmarks in a category. */
export const categoryNumberDefaults = pgTable("category_number_defaults", {
  categoryId: uuid("category_id").notNull().references(() => categories.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: real("value").notNull(),
  // High end of a ratingScale range default (`value` = low end). Lone nullable column → push-safe.
  valueEnd: real("value_end"),
}, table => [
  primaryKey({
    columns: [table.categoryId, table.propertyId],
  }),
  index("category_number_defaults_property_id_idx").on(table.propertyId),
]);

/** `category_boolean_defaults` — default boolean property values for new bookmarks in a category. */
export const categoryBooleanDefaults = pgTable("category_boolean_defaults", {
  categoryId: uuid("category_id").notNull().references(() => categories.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: boolean("value").notNull(),
}, table => [
  primaryKey({
    columns: [table.categoryId, table.propertyId],
  }),
  index("category_boolean_defaults_property_id_idx").on(table.propertyId),
]);

/** `category_datetime_defaults` — default date/time property values for new bookmarks in a category. */
export const categoryDateTimeDefaults = pgTable("category_datetime_defaults", {
  categoryId: uuid("category_id").notNull().references(() => categories.id, {
    onDelete: "cascade",
  }),
  propertyId: uuid("property_id").notNull().references(() => customProperties.id, {
    onDelete: "cascade",
  }),
  value: text("value").notNull(),
}, table => [
  primaryKey({
    columns: [table.categoryId, table.propertyId],
  }),
  index("category_datetime_defaults_property_id_idx").on(table.propertyId),
]);

export const autofillRulesRelations = relations(autofillRules, ({
  one, many,
}) => ({
  category: one(categories, {
    fields: [autofillRules.setCategoryId],
    references: [categories.id],
  }),
  mediaType: one(mediaTypes, {
    fields: [autofillRules.setMediaTypeId],
    references: [mediaTypes.id],
  }),
  tags: many(autofillRuleTags),
  locations: many(autofillRuleLocations),
  numberValues: many(autofillRuleNumberValues),
  booleanValues: many(autofillRuleBooleanValues),
  dateTimeValues: many(autofillRuleDateTimeValues),
}));

export const customPropertiesRelations = relations(customProperties, ({
  many,
}) => ({
  numberValues: many(bookmarkNumberValues),
  booleanValues: many(bookmarkBooleanValues),
  propertyCategories: many(propertyCategories),
  propertyMediaTypes: many(propertyMediaTypes),
}));

export const categoriesRelations = relations(categories, ({
  many,
}) => ({
  bookmarks: many(bookmarks),
  propertyCategories: many(propertyCategories),
  youtubeChannels: many(youtubeChannels),
  websites: many(websites),
}));

export const propertyCategoriesRelations = relations(propertyCategories, ({
  one,
}) => ({
  property: one(customProperties, {
    fields: [propertyCategories.propertyId],
    references: [customProperties.id],
  }),
  category: one(categories, {
    fields: [propertyCategories.categoryId],
    references: [categories.id],
  }),
}));

export const propertyMediaTypesRelations = relations(propertyMediaTypes, ({
  one,
}) => ({
  property: one(customProperties, {
    fields: [propertyMediaTypes.propertyId],
    references: [customProperties.id],
  }),
  mediaType: one(mediaTypes, {
    fields: [propertyMediaTypes.mediaTypeId],
    references: [mediaTypes.id],
  }),
}));

export const websiteTagsRelations = relations(websiteTags, ({
  one,
}) => ({
  website: one(websites, {
    fields: [websiteTags.websiteId],
    references: [websites.id],
  }),
  tag: one(tags, {
    fields: [websiteTags.tagId],
    references: [tags.id],
  }),
}));

export const youtubeChannelTagsRelations = relations(youtubeChannelTags, ({
  one,
}) => ({
  channel: one(youtubeChannels, {
    fields: [youtubeChannelTags.channelId],
    references: [youtubeChannels.id],
  }),
  tag: one(tags, {
    fields: [youtubeChannelTags.tagId],
    references: [tags.id],
  }),
}));

export const bookmarkNumberValuesRelations = relations(bookmarkNumberValues, ({
  one,
}) => ({
  bookmark: one(bookmarks, {
    fields: [bookmarkNumberValues.bookmarkId],
    references: [bookmarks.id],
  }),
  property: one(customProperties, {
    fields: [bookmarkNumberValues.propertyId],
    references: [customProperties.id],
  }),
}));

export const bookmarkBooleanValuesRelations = relations(bookmarkBooleanValues, ({
  one,
}) => ({
  bookmark: one(bookmarks, {
    fields: [bookmarkBooleanValues.bookmarkId],
    references: [bookmarks.id],
  }),
  property: one(customProperties, {
    fields: [bookmarkBooleanValues.propertyId],
    references: [customProperties.id],
  }),
}));

export const calculatePropertyOperandsRelations = relations(calculatePropertyOperands, ({
  one,
}) => ({
  property: one(customProperties, {
    fields: [calculatePropertyOperands.propertyId],
    references: [customProperties.id],
    relationName: "calculate_property",
  }),
  operand: one(customProperties, {
    fields: [calculatePropertyOperands.operandPropertyId],
    references: [customProperties.id],
    relationName: "operand_property",
  }),
}));

/**
 * `saved_filters` — named snapshots of bookmark listing filter state that users can apply to any
 * listing page's filter sidebar in one click.
 */
export const savedFilters = pgTable("saved_filters", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug"),
  description: text("description"),
  filters: jsonb("filters").$type<Record<string, unknown>>().notNull(),
  viewableOnline: boolean("viewable_online").notNull().default(false),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("saved_filters_name_unique").on(table.name),
  unique("saved_filters_slug_unique").on(table.slug),
]);

export type BookmarkRow = typeof bookmarks.$inferSelect;
export type NewBookmarkRow = typeof bookmarks.$inferInsert;
export type BookmarkImageRow = typeof bookmarkImages.$inferSelect;
export type NewBookmarkImageRow = typeof bookmarkImages.$inferInsert;
export type BookmarkScreenshotRow = typeof bookmarkScreenshots.$inferSelect;
export type BookmarkReelArchiveRow = typeof bookmarkReelArchives.$inferSelect;
export type ReelArchiveJobRow = typeof reelArchiveJobs.$inferSelect;
export type MediaObjectRow = typeof mediaObjects.$inferSelect;
export type NewMediaObjectRow = typeof mediaObjects.$inferInsert;
export type WebsiteRow = typeof websites.$inferSelect;
export type NewWebsiteRow = typeof websites.$inferInsert;
export type WebsiteFaviconRow = typeof websiteFavicons.$inferSelect;
export type NewWebsiteFaviconRow = typeof websiteFavicons.$inferInsert;
export type MediaTypeRow = typeof mediaTypes.$inferSelect;
export type NewMediaTypeRow = typeof mediaTypes.$inferInsert;
export type LanguageRow = typeof languages.$inferSelect;
export type NewLanguageRow = typeof languages.$inferInsert;
export type RelationshipTypeRow = typeof relationshipTypes.$inferSelect;
export type NewRelationshipTypeRow = typeof relationshipTypes.$inferInsert;
export type YouTubeChannelRow = typeof youtubeChannels.$inferSelect;
export type NewYouTubeChannelRow = typeof youtubeChannels.$inferInsert;
export type YouTubeChannelImageRow = typeof youtubeChannelImages.$inferSelect;
export type NewYouTubeChannelImageRow = typeof youtubeChannelImages.$inferInsert;
export type YouTubeChannelSelfIdRow = typeof youtubeChannelSelfIds.$inferSelect;
export type NewsletterRow = typeof newsletters.$inferSelect;
export type NewNewsletterRow = typeof newsletters.$inferInsert;
export type TagRow = typeof tags.$inferSelect;
export type NewTagRow = typeof tags.$inferInsert;
export type BookmarkTagRow = typeof bookmarkTags.$inferSelect;
export type TaxonomyRow = typeof taxonomies.$inferSelect;
export type NewTaxonomyRow = typeof taxonomies.$inferInsert;
export type TaxonomyTermRow = typeof taxonomyTerms.$inferSelect;
export type NewTaxonomyTermRow = typeof taxonomyTerms.$inferInsert;
export type TaxonomyAssignmentRow = typeof taxonomyAssignments.$inferSelect;
export type NewTaxonomyAssignmentRow = typeof taxonomyAssignments.$inferInsert;
export type BookmarkRelationshipRow = typeof bookmarkRelationships.$inferSelect;
export type CustomPropertyRow = typeof customProperties.$inferSelect;
export type NewCustomPropertyRow = typeof customProperties.$inferInsert;
export type BookmarkNumberValueRow = typeof bookmarkNumberValues.$inferSelect;
export type BookmarkBooleanValueRow = typeof bookmarkBooleanValues.$inferSelect;
export type BookmarkFileValueRow = typeof bookmarkFileValues.$inferSelect;
export type CalculatePropertyOperandRow = typeof calculatePropertyOperands.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type NewCategoryRow = typeof categories.$inferInsert;
export type PropertyCategoryRow = typeof propertyCategories.$inferSelect;
export type PropertyMediaTypeRow = typeof propertyMediaTypes.$inferSelect;
export type WebsiteTagRow = typeof websiteTags.$inferSelect;
export type YouTubeChannelTagRow = typeof youtubeChannelTags.$inferSelect;
export type HomepageTagRow = typeof homepageTags.$inferSelect;
export type HomepageFilterRow = typeof homepageFilter.$inferSelect;
export type AppSettingsRow = typeof appSettings.$inferSelect;
export type AutofillRuleRow = typeof autofillRules.$inferSelect;
export type NewAutofillRuleRow = typeof autofillRules.$inferInsert;
export type AutofillRuleTagRow = typeof autofillRuleTags.$inferSelect;
export type AutofillRuleLocationRow = typeof autofillRuleLocations.$inferSelect;
export type LocationRow = typeof locations.$inferSelect;
export type NewLocationRow = typeof locations.$inferInsert;
export type AutofillRuleNumberValueRow = typeof autofillRuleNumberValues.$inferSelect;
export type AutofillRuleBooleanValueRow = typeof autofillRuleBooleanValues.$inferSelect;
export type AutofillRuleDateTimeValueRow = typeof autofillRuleDateTimeValues.$inferSelect;
export type CategoryNumberDefaultRow = typeof categoryNumberDefaults.$inferSelect;
export type CategoryBooleanDefaultRow = typeof categoryBooleanDefaults.$inferSelect;
export type CategoryDateTimeDefaultRow = typeof categoryDateTimeDefaults.$inferSelect;
export type SavedFilterRow = typeof savedFilters.$inferSelect;
export type ImportRow = typeof imports.$inferSelect;
export type ImportItemRow = typeof importItems.$inferSelect;

/**
 * `custom_aspect_ratios` — user-defined named aspect ratios that appear alongside the built-in
 * options (Natural, Cropped, Square, OpenGraph) in the Aspect dropdown for bookmark listings.
 */
export const customAspectRatios = pgTable("custom_aspect_ratios", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

export type CustomAspectRatioRow = typeof customAspectRatios.$inferSelect;

/**
 * `pinned_sections` — user-defined, named, reorderable headings that group pinned sidebar items.
 * A pin with a null `section_id` renders in the ungrouped bucket above the sections.
 */
export const pinnedSections = pgTable("pinned_sections", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

export type PinnedSectionRow = typeof pinnedSections.$inferSelect;

/**
 * `pinned_sidebar_items` — entities and saved filters pinned as quick-access links in the sidebar,
 * displayed below the Bookmarks link. Composite unique index prevents duplicates.
 */
export const pinnedSidebarItems = pgTable("pinned_sidebar_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  // Optional grouping heading. `migrate.ts` pre-adds this plain nullable column (new-table-in-release
  // rule); `push` adds the FK constraint afterward (additive, never prompts).
  sectionId: uuid("section_id").references(() => pinnedSections.id, {
    onDelete: "set null",
  }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  // A `uniqueIndex`, NOT a table `unique()` constraint — see the composite-unique push-prompt rule.
  // `migrate.ts` carries the constraint→index conversion step for existing deployments.
  uniqueIndex("pinned_sidebar_items_entity_unique").on(table.entityType, table.entityId),
  index("pinned_sidebar_items_section_id_idx").on(table.sectionId),
]);

export type PinnedSidebarItemRow = typeof pinnedSidebarItems.$inferSelect;

/**
 * `favorite_settings_pages` — Settings (and settings-like management) pages favorited by the user
 * for quick access from the sidebar Settings flyout. Keyed by route `path`; the unique constraint
 * prevents duplicate favorites of the same page.
 */
export const favoriteSettingsPages = pgTable("favorite_settings_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  path: text("path").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("favorite_settings_pages_path_unique").on(table.path),
]);

export type FavoriteSettingsPageRow = typeof favoriteSettingsPages.$inferSelect;

/** `people` table — people or entities credited as creators of bookmarked items. */
export const people = pgTable("people", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // URL-friendly identifier derived from the name. Nullable for clean `push`; backfilled at boot.
  slug: text("slug"),
  // Free-text description surfaced on the person's detail page.
  description: text("description"),
  // Social media profile links. NOT NULL; pre-applied in migrate.ts.
  socialLinks: jsonb("social_links").$type<SocialLink[]>().notNull().default(sql`'[]'::jsonb`),
  // Labeled websites/links (freeform label + URL, optionally a Websites-taxonomy ref). NOT NULL;
  // pre-applied in migrate.ts.
  labeledWebsites: jsonb("labeled_websites").$type<LabeledWebsite[]>().notNull().default(sql`'[]'::jsonb`),
  // Fields absorbed from the former Artists taxonomy (a solo artist is a Person). `sort_order` is
  // NOT NULL default 0 → pre-applied in migrate.ts (push would prompt); the rest are nullable → push-safe.
  sortOrder: integer("sort_order").notNull().default(0),
  plexRatingKey: text("plex_rating_key"),
  plexItemType: text("plex_item_type"),
  plexItemTitle: text("plex_item_title"),
  year: integer("year"),
  // User-starred favorite; surfaced in the sidebar flyout.
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  unique("people_name_unique").on(table.name),
  unique("people_slug_unique").on(table.slug),
]);

export type PersonRow = typeof people.$inferSelect;

/** `person_images` — avatar stored in object storage; one row per person (1:1). */
export const personImages = pgTable("person_images", {
  personId: uuid("person_id").primaryKey().references(() => people.id, {
    onDelete: "cascade",
  }),
  objectKey: text("object_key").notNull(),
  contentType: text("content_type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  byteSize: integer("byte_size").notNull(),
  source: text("source").notNull(), // "upload" | "website" | "biography"
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

export type PersonImageRow = typeof personImages.$inferSelect;

/** `bookmark_people` join — many-to-many between bookmarks and people (individual creator credits). */
export const bookmarkPeople = pgTable("bookmark_people", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  personId: uuid("person_id").notNull().references((): AnyPgColumn => people.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.personId],
  }),
  index("bookmark_people_person_id_idx").on(table.personId),
]);

/**
 * `bookmark_groups` join — many-to-many between bookmarks and groups (group creator credits,
 * e.g. bands/companies).
 */
export const bookmarkGroups = pgTable("bookmark_groups", {
  bookmarkId: uuid("bookmark_id").notNull().references(() => bookmarks.id, {
    onDelete: "cascade",
  }),
  groupId: uuid("group_id").notNull().references((): AnyPgColumn => groups.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.bookmarkId, table.groupId],
  }),
  index("bookmark_groups_group_id_idx").on(table.groupId),
]);

export type BookmarkGroupRow = typeof bookmarkGroups.$inferSelect;

/** `person_youtube_channels` join — M:M between people and YouTube channels. */
export const personYoutubeChannels = pgTable("person_youtube_channels", {
  personId: uuid("person_id").notNull().references(() => people.id, {
    onDelete: "cascade",
  }),
  channelId: uuid("channel_id").notNull().references(() => youtubeChannels.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.personId, table.channelId],
  }),
  index("person_youtube_channels_channel_id_idx").on(table.channelId),
]);

export type PersonYoutubeChannelRow = typeof personYoutubeChannels.$inferSelect;

/** `person_websites` join — M:M between people and websites. */
export const personWebsites = pgTable("person_websites", {
  personId: uuid("person_id").notNull().references(() => people.id, {
    onDelete: "cascade",
  }),
  websiteId: uuid("website_id").notNull().references(() => websites.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.personId, table.websiteId],
  }),
  index("person_websites_website_id_idx").on(table.websiteId),
]);

export type PersonWebsiteRow = typeof personWebsites.$inferSelect;

/** `person_groups` join — M:M between people and groups. */
export const personGroups = pgTable("person_groups", {
  personId: uuid("person_id").notNull().references(() => people.id, {
    onDelete: "cascade",
  }),
  groupId: uuid("group_id").notNull().references(() => groups.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.personId, table.groupId],
  }),
  index("person_groups_group_id_idx").on(table.groupId),
]);

export type PersonGroupRow = typeof personGroups.$inferSelect;

/** `group_youtube_channels` join — M:M between groups and YouTube channels. */
export const groupYoutubeChannels = pgTable("group_youtube_channels", {
  groupId: uuid("group_id").notNull().references(() => groups.id, {
    onDelete: "cascade",
  }),
  channelId: uuid("channel_id").notNull().references(() => youtubeChannels.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.groupId, table.channelId],
  }),
  index("group_youtube_channels_channel_id_idx").on(table.channelId),
]);

export type GroupYoutubeChannelRow = typeof groupYoutubeChannels.$inferSelect;

/** `group_websites` join — M:M between groups and websites. */
export const groupWebsites = pgTable("group_websites", {
  groupId: uuid("group_id").notNull().references(() => groups.id, {
    onDelete: "cascade",
  }),
  websiteId: uuid("website_id").notNull().references(() => websites.id, {
    onDelete: "cascade",
  }),
}, table => [
  primaryKey({
    columns: [table.groupId, table.websiteId],
  }),
  index("group_websites_website_id_idx").on(table.websiteId),
]);

export type GroupWebsiteRow = typeof groupWebsites.$inferSelect;

/**
 * `card_field_templates` — user-saved named configurations of card field zone placements.
 * Reusable across card display rules: save once, apply to any rule's Card Fields override.
 * Push-safe: brand-new table, all non-nullable columns have defaults.
 */
export const cardFieldTemplates = pgTable("card_field_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description"),
  fieldZones: jsonb("field_zones").$type<CardFieldZones>().notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
});

export type CardFieldTemplateRow = typeof cardFieldTemplates.$inferSelect;

/**
 * `parse_templates` — user-defined reusable rules for the Sections editor's paste-to-parse feature.
 * A template pairs a `delineator` (item separator) with a `{{tag}}` `pattern` and a `fallback_tag`.
 * Brand-new table: pre-created in `migrate.ts` (the push new-table truncate-prompt trap), and its
 * `name` uniqueness is a `uniqueIndex` (not a table `unique()`), declared identically here and in the
 * migrate pre-create so push's diff for it stays empty.
 */
export const parseTemplates = pgTable("parse_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description"),
  delineator: text("delineator").notNull(),
  pattern: text("pattern").notNull(),
  fallbackTag: text("fallback_tag").$type<ParseTag>().notNull().default("name"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).notNull().defaultNow(),
}, table => [
  uniqueIndex("parse_templates_name_unique").on(table.name),
]);

export type ParseTemplateRow = typeof parseTemplates.$inferSelect;

export const peopleRelations = relations(people, ({
  many,
}) => ({
  bookmarkPeople: many(bookmarkPeople),
  personYoutubeChannels: many(personYoutubeChannels),
  personWebsites: many(personWebsites),
  personGroups: many(personGroups),
}));

export const bookmarkPeopleRelations = relations(bookmarkPeople, ({
  one,
}) => ({
  bookmark: one(bookmarks, {
    fields: [bookmarkPeople.bookmarkId],
    references: [bookmarks.id],
  }),
  person: one(people, {
    fields: [bookmarkPeople.personId],
    references: [people.id],
  }),
}));

export const bookmarkGroupsRelations = relations(bookmarkGroups, ({
  one,
}) => ({
  bookmark: one(bookmarks, {
    fields: [bookmarkGroups.bookmarkId],
    references: [bookmarks.id],
  }),
  group: one(groups, {
    fields: [bookmarkGroups.groupId],
    references: [groups.id],
  }),
}));

export const personYoutubeChannelsRelations = relations(personYoutubeChannels, ({
  one,
}) => ({
  person: one(people, {
    fields: [personYoutubeChannels.personId],
    references: [people.id],
  }),
  channel: one(youtubeChannels, {
    fields: [personYoutubeChannels.channelId],
    references: [youtubeChannels.id],
  }),
}));

export const personWebsitesRelations = relations(personWebsites, ({
  one,
}) => ({
  person: one(people, {
    fields: [personWebsites.personId],
    references: [people.id],
  }),
  website: one(websites, {
    fields: [personWebsites.websiteId],
    references: [websites.id],
  }),
}));

export const groupYoutubeChannelsRelations = relations(groupYoutubeChannels, ({
  one,
}) => ({
  group: one(groups, {
    fields: [groupYoutubeChannels.groupId],
    references: [groups.id],
  }),
  channel: one(youtubeChannels, {
    fields: [groupYoutubeChannels.channelId],
    references: [youtubeChannels.id],
  }),
}));

export const groupWebsitesRelations = relations(groupWebsites, ({
  one,
}) => ({
  group: one(groups, {
    fields: [groupWebsites.groupId],
    references: [groups.id],
  }),
  website: one(websites, {
    fields: [groupWebsites.websiteId],
    references: [websites.id],
  }),
}));

export const personGroupsRelations = relations(personGroups, ({
  one,
}) => ({
  person: one(people, {
    fields: [personGroups.personId],
    references: [people.id],
  }),
  group: one(groups, {
    fields: [personGroups.groupId],
    references: [groups.id],
  }),
}));
