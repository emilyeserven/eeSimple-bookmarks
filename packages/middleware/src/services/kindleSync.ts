/**
 * Kindle library sync (`POST /api/kindle/sync`). The browser extension reads the signed-in Kindle web
 * reader's own library list (read.amazon.<tld>) and posts it here in batches — the server never holds
 * an Amazon login. Each book is then, in order:
 *
 * 1. `existing` — some bookmark already has a Kindle copy with this ASIN;
 * 2. `attached` — a bookmark matches (its URL is this book's reader link, or it's a Book-type bookmark
 *    with the same title key) → a Kindle copy is attached to it, so a paperback you saved earlier now
 *    lists the Kindle copy too;
 * 3. `skipped` — the reader link is already waiting in the Inbox;
 * 4. `queued` — staged in the Inbox (one "kindle" import per sync) for review. Approving it creates a
 *    Book bookmark linking to the reader, and `createBookmark` records the Kindle copy from that URL.
 *
 * Staging rows and copies are not matchable bookmark data, so nothing here invalidates the cache.
 */

import type { KindleSyncInput, KindleSyncItem, KindleSyncOutcome, KindleSyncResult } from "@eesimple/types";
import { bookTitleMatchKey, kindleReaderUrl, parseKindleReaderUrl } from "@eesimple/types";
import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "@/db";
import { bookmarkCopies, bookmarks, importItems, imports } from "@/db/schema";
import { ensureKindleCopy } from "@/services/bookCopies";
import { bookMediaTypeId } from "@/services/bookmarkEnrichment";
import { addBookmarkImage } from "@/services/bookmarkImages";
import { downloadImage } from "@/services/metadata";
import { NotFoundError, ValidationError } from "@/utils/errors";

/** The most books one sync request may carry (the extension sends the library in batches). */
export const KINDLE_SYNC_MAX_BATCH = 500;

/** Lookups built once per batch so each book is matched without its own round-trips. */
interface SyncIndex {
  /** ASINs that already have a Kindle copy somewhere. */
  copiedAsins: Set<string>;
  /** Bookmark id by exact URL, for the reader links in this batch. */
  bookmarkIdByUrl: Map<string, string>;
  /** Book-type bookmark id by title key (first one wins). */
  bookIdByTitleKey: Map<string, string>;
  /** Reader links already pending in the Inbox. */
  pendingUrls: Set<string>;
}

async function buildSyncIndex(items: KindleSyncItem[], urls: string[]): Promise<SyncIndex> {
  const asins = items.map(item => item.asin);
  const copyRows = asins.length === 0
    ? []
    : await db.select({
      asin: bookmarkCopies.asin,
    })
      .from(bookmarkCopies)
      .where(and(eq(bookmarkCopies.format, "kindle"), inArray(bookmarkCopies.asin, asins)));

  const urlRows = urls.length === 0
    ? []
    : await db.select({
      id: bookmarks.id,
      url: bookmarks.url,
    }).from(bookmarks).where(inArray(bookmarks.url, urls));

  const bookTypeId = await bookMediaTypeId();
  const bookRows = bookTypeId
    ? await db.select({
      id: bookmarks.id,
      title: bookmarks.title,
    }).from(bookmarks).where(eq(bookmarks.mediaTypeId, bookTypeId))
    : [];
  const bookIdByTitleKey = new Map<string, string>();
  for (const row of bookRows) {
    const key = bookTitleMatchKey(row.title);
    if (key && !bookIdByTitleKey.has(key)) bookIdByTitleKey.set(key, row.id);
  }

  const pendingRows = urls.length === 0
    ? []
    : await db.select({
      url: importItems.url,
    })
      .from(importItems)
      .where(and(eq(importItems.status, "pending"), isNotNull(importItems.url), inArray(importItems.url, urls)));

  return {
    copiedAsins: new Set(copyRows.flatMap(row => (row.asin ? [row.asin] : []))),
    bookmarkIdByUrl: new Map(urlRows.flatMap(row => (row.url ? [[row.url, row.id] as const] : []))),
    bookIdByTitleKey,
    pendingUrls: new Set(pendingRows.flatMap(row => (row.url ? [row.url] : []))),
  };
}

/** The Inbox description for a queued book: its authors. */
function authorLine(item: KindleSyncItem): string | null {
  return item.authors.length > 0 ? item.authors.join(", ") : null;
}

async function createKindleImport(host: string): Promise<string> {
  const [row] = await db.insert(imports)
    .values({
      source: "kindle",
      title: `Kindle library (${host})`,
      status: "complete",
      totalCount: 0,
      processedCount: 0,
    })
    .returning({
      id: imports.id,
    });
  if (!row) throw new Error("Failed to create import record");
  return row.id;
}

async function resolveImportId(requested: string | null | undefined, host: string): Promise<string> {
  if (!requested) return createKindleImport(host);
  const [row] = await db.select({
    id: imports.id,
  }).from(imports).where(eq(imports.id, requested));
  if (!row) throw new NotFoundError("Import");
  return row.id;
}

/** Sync one batch of the Kindle library. */
export async function syncKindleLibrary(input: KindleSyncInput): Promise<KindleSyncResult> {
  const host = input.host.toLowerCase();
  // Validate the host by round-tripping a reader link (only real read.amazon.<tld> hosts parse).
  if (!parseKindleReaderUrl(kindleReaderUrl("B000000000", host))) {
    throw new ValidationError("host must be a Kindle web-reader host (read.amazon.<tld>)");
  }

  const seen = new Set<string>();
  const items = input.items.filter((item) => {
    if (seen.has(item.asin)) return false;
    seen.add(item.asin);
    return true;
  });
  const urlByAsin = new Map(items.map(item => [item.asin, kindleReaderUrl(item.asin, host)]));
  const index = await buildSyncIndex(items, [...urlByAsin.values()]);

  const result: KindleSyncResult = {
    importId: input.importId ?? null,
    existing: 0,
    attached: 0,
    queued: 0,
    skipped: 0,
  };
  const toQueue: KindleSyncItem[] = [];

  for (const item of items) {
    const url = urlByAsin.get(item.asin)!;
    const outcome = await classify(item, url, host, index);
    if (outcome === "queued") toQueue.push(item);
    else result[outcome]++;
  }

  if (toQueue.length > 0) {
    const importId = await resolveImportId(input.importId, host);
    await db.insert(importItems).values(toQueue.map(item => ({
      importId,
      url: urlByAsin.get(item.asin)!,
      rawUrl: urlByAsin.get(item.asin)!,
      title: item.title,
      anchorText: item.title,
      description: authorLine(item),
      imageUrl: item.coverUrl ?? null,
      status: "pending",
    })));
    const [current] = await db.select({
      totalCount: imports.totalCount,
    }).from(imports).where(eq(imports.id, importId));
    const total = (current?.totalCount ?? 0) + toQueue.length;
    await db.update(imports)
      .set({
        totalCount: total,
        processedCount: total,
      })
      .where(eq(imports.id, importId));
    result.importId = importId;
    result.queued = toQueue.length;
  }
  return result;
}

async function classify(item: KindleSyncItem, url: string, host: string, index: SyncIndex): Promise<KindleSyncOutcome> {
  if (index.copiedAsins.has(item.asin)) return "existing";
  const matchId = index.bookmarkIdByUrl.get(url) ?? index.bookIdByTitleKey.get(bookTitleMatchKey(item.title));
  if (matchId) {
    await ensureKindleCopy(db, matchId, item.asin, host, url);
    index.copiedAsins.add(item.asin);
    return "attached";
  }
  if (index.pendingUrls.has(url)) return "skipped";
  index.pendingUrls.add(url);
  return "queued";
}

/** Amazon's cover-image CDNs — the only hosts a synced cover is downloaded from. */
const KINDLE_COVER_HOST_RE = /(?:^|\.)(?:media-amazon\.com|images-amazon\.com|ssl-images-amazon\.com)$/i;

/**
 * After an Inbox item from a Kindle sync is approved, store its cover as the bookmark's image. The
 * reader page itself needs a login, so the normal og:image capture can't see the cover. Best-effort:
 * only Amazon's cover CDNs, never fails the approval.
 */
export async function storeKindleCoverForApprovedItem(
  bookmarkId: string,
  url: string,
  imageUrl: string | null,
): Promise<void> {
  if (!imageUrl || !parseKindleReaderUrl(url)) return;
  let host: string;
  try {
    const parsed = new URL(imageUrl);
    if (parsed.protocol !== "https:") return;
    host = parsed.hostname;
  }
  catch {
    return;
  }
  if (!KINDLE_COVER_HOST_RE.test(host)) return;
  try {
    const bytes = await downloadImage(imageUrl);
    if (bytes) {
      await addBookmarkImage(bookmarkId, bytes, "og", {
        setMain: true,
      });
    }
  }
  catch {
    // Best-effort: a missing cover never fails the approval.
  }
}
