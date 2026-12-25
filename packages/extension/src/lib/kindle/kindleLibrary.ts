import type { KindleSyncInput, KindleSyncItem, KindleSyncResult } from "@eesimple/types";

import { toKindleSyncItem } from "@eesimple/types";

/*
 * Kindle library sync. The popup injects `readKindleLibraryInPage` into the signed-in Kindle web reader
 * tab (read.amazon.<tld>), where it pages through the reader's own `kindle-library/search` endpoint —
 * same-origin, with the user's session cookie, so no Amazon login is ever stored by eeSimple. The raw
 * items come back to the popup, are normalized with `toKindleSyncItem`, and are posted to the server
 * in batches (`POST /api/kindle/sync`).
 *
 * The endpoint is the one the reader page itself uses; it's undocumented, so a change on Amazon's side
 * surfaces as a readable error in the popup rather than a silent partial sync.
 */

/** Books per server request (the route accepts up to 500). */
export const KINDLE_SYNC_BATCH_SIZE = 200;

/**
 * Runs INSIDE the Kindle reader tab via `scripting.executeScript({ func })`, so it must be fully
 * self-contained: no imports, no closures over module scope. Returns the raw `itemsList` entries.
 */
export async function readKindleLibraryInPage(): Promise<unknown[]> {
  const items: unknown[] = [];
  let token: string | null = null;
  // A safety stop far above any real library (the endpoint caps a page at 50 books).
  for (let page = 0; page < 1000; page++) {
    const params = new URLSearchParams({
      query: "",
      libraryType: "BOOKS",
      sortType: "acquisition_desc",
      querySize: "50",
    });
    if (token) params.set("paginationToken", token);
    const res = await fetch(`/kindle-library/search?${params.toString()}`, {
      credentials: "include",
    });
    if (!res.ok) throw new Error(`The Kindle library answered ${res.status}. Are you signed in?`);
    const data = await res.json() as { itemsList?: unknown;
      paginationToken?: unknown; };
    if (Array.isArray(data.itemsList)) items.push(...data.itemsList);
    token = typeof data.paginationToken === "string" && data.paginationToken ? data.paginationToken : null;
    if (!token) break;
  }
  return items;
}

/** Normalize the raw library items, dropping unusable ones. */
export function toKindleSyncItems(raw: unknown[]): KindleSyncItem[] {
  return raw.flatMap((entry) => {
    const item = toKindleSyncItem(entry);
    return item ? [item] : [];
  });
}

/** Split `items` into batches of `size`. */
export function batches<T>(items: T[], size = KINDLE_SYNC_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Add one batch's counts into a running total (keeping the first import id the server returns). */
export function addSyncResult(total: KindleSyncResult, next: KindleSyncResult): KindleSyncResult {
  return {
    importId: total.importId ?? next.importId,
    existing: total.existing + next.existing,
    attached: total.attached + next.attached,
    queued: total.queued + next.queued,
    skipped: total.skipped + next.skipped,
  };
}

/** The empty running total a sync starts from. */
export function emptySyncResult(): KindleSyncResult {
  return {
    importId: null,
    existing: 0,
    attached: 0,
    queued: 0,
    skipped: 0,
  };
}

/** The request body for one batch. */
export function syncBody(host: string, items: KindleSyncItem[], importId: string | null): KindleSyncInput {
  return {
    host,
    items,
    importId,
  };
}

/** A one-line summary of a finished sync. */
export function describeSyncResult(result: KindleSyncResult): string {
  const parts = [
    `${result.queued} new in your Inbox`,
    `${result.attached} matched to saved bookmarks`,
    `${result.existing} already synced`,
  ];
  if (result.skipped > 0) parts.push(`${result.skipped} already waiting in the Inbox`);
  return `Done: ${parts.join(", ")}.`;
}
