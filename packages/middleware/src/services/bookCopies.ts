/**
 * Owned copies of a bookmark's work (`bookmark_copies`): Kindle, Audible, print, other stores. One
 * bookmark per work; each owned format is a row here, so a Kindle copy and a paperback coexist.
 *
 * Copies are display-only (no filter, condition or search reads them), so writes never call
 * `invalidateBookmarkCache()`. Rows cascade away with their bookmark (a real FK, not a polymorphic
 * owner table), and a bookmark merge moves them to the kept bookmark.
 */

import type { BookCopy, BookCopyFormat, CreateBookCopyInput, UpdateBookCopyInput } from "@eesimple/types";
import { BOOK_COPY_FORMATS, kindleStoreForHost, parseKindleReaderUrl } from "@eesimple/types";
import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { bookmarkCopies, bookmarks } from "@/db/schema";
import type { Tx } from "@/services/bookmarkWrites";
import { NotFoundError } from "@/utils/errors";

type CopyRow = typeof bookmarkCopies.$inferSelect;
type DbOrTx = typeof db | Tx;

function toFormat(value: string): BookCopyFormat {
  return (BOOK_COPY_FORMATS as readonly string[]).includes(value) ? value as BookCopyFormat : "other";
}

function toBookCopy(row: CopyRow): BookCopy {
  return {
    id: row.id,
    bookmarkId: row.bookmarkId,
    format: toFormat(row.format),
    store: row.store,
    asin: row.asin,
    isbn: row.isbn,
    url: row.url,
    acquiredAt: row.acquiredAt ? row.acquiredAt.toISOString() : null,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Blank strings become null; `undefined` (field absent) stays undefined so a PATCH leaves it alone. */
function cleanText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
}

function cleanDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function copyValues(input: UpdateBookCopyInput) {
  const asin = cleanText(input.asin);
  return {
    format: input.format,
    store: cleanText(input.store),
    asin: typeof asin === "string" ? asin.toUpperCase() : asin,
    isbn: cleanText(input.isbn),
    url: cleanText(input.url),
    acquiredAt: cleanDate(input.acquiredAt),
    note: cleanText(input.note),
  };
}

/** A bookmark's copies, oldest first. */
export async function listBookCopies(bookmarkId: string): Promise<BookCopy[]> {
  const rows = await db.select()
    .from(bookmarkCopies)
    .where(eq(bookmarkCopies.bookmarkId, bookmarkId))
    .orderBy(asc(bookmarkCopies.createdAt));
  return rows.map(toBookCopy);
}

/** Add a copy to a bookmark; 404 when the bookmark doesn't exist. */
export async function createBookCopy(bookmarkId: string, input: CreateBookCopyInput): Promise<BookCopy> {
  const [bookmark] = await db.select({
    id: bookmarks.id,
  }).from(bookmarks).where(eq(bookmarks.id, bookmarkId));
  if (!bookmark) throw new NotFoundError("Bookmark");
  const [row] = await db.insert(bookmarkCopies)
    .values({
      ...copyValues(input),
      format: input.format,
      bookmarkId,
    })
    .returning();
  return toBookCopy(row);
}

/** Patch a copy; `null` when it doesn't exist. */
export async function updateBookCopy(id: string, input: UpdateBookCopyInput): Promise<BookCopy | null> {
  const values = Object.fromEntries(
    Object.entries(copyValues(input)).filter(([, value]) => value !== undefined),
  );
  if (Object.keys(values).length === 0) {
    const [row] = await db.select().from(bookmarkCopies).where(eq(bookmarkCopies.id, id));
    return row ? toBookCopy(row) : null;
  }
  const [row] = await db.update(bookmarkCopies)
    .set(values)
    .where(eq(bookmarkCopies.id, id))
    .returning();
  return row ? toBookCopy(row) : null;
}

/** Delete a copy; `false` when it doesn't exist. */
export async function deleteBookCopy(id: string): Promise<boolean> {
  const deleted = await db.delete(bookmarkCopies)
    .where(eq(bookmarkCopies.id, id))
    .returning({
      id: bookmarkCopies.id,
    });
  return deleted.length > 0;
}

/**
 * Attach a Kindle copy to a bookmark (unless it already has one for that ASIN). Shared by the Kindle
 * sync (matching an existing bookmark) and bookmark creation from a Kindle reader link.
 */
export async function ensureKindleCopy(
  client: DbOrTx,
  bookmarkId: string,
  asin: string,
  host: string,
  url: string,
): Promise<void> {
  const [existing] = await client.select({
    id: bookmarkCopies.id,
  })
    .from(bookmarkCopies)
    .where(and(
      eq(bookmarkCopies.bookmarkId, bookmarkId),
      eq(bookmarkCopies.format, "kindle"),
      eq(bookmarkCopies.asin, asin),
    ));
  if (existing) return;
  await client.insert(bookmarkCopies).values({
    bookmarkId,
    format: "kindle",
    store: kindleStoreForHost(host),
    asin,
    url,
  });
}

/**
 * When a new bookmark's URL is a Kindle web-reader book link, record it as the bookmark's Kindle copy
 * — so an approved Kindle-sync Inbox item (or a pasted reader link) arrives with its copy listed.
 */
export async function ensureKindleCopyFromUrl(tx: Tx, bookmarkId: string, url: string | null | undefined): Promise<void> {
  if (!url) return;
  const parsed = parseKindleReaderUrl(url);
  if (!parsed) return;
  await ensureKindleCopy(tx, bookmarkId, parsed.asin, parsed.host, url);
}

/** Move every copy from the merged-away bookmarks onto the kept one (bookmark merge). */
export async function moveBookCopies(tx: Tx, fromBookmarkIds: string[], toBookmarkId: string): Promise<void> {
  if (fromBookmarkIds.length === 0) return;
  await tx.update(bookmarkCopies)
    .set({
      bookmarkId: toBookmarkId,
    })
    .where(inArray(bookmarkCopies.bookmarkId, fromBookmarkIds));
}
