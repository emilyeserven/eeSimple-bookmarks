/**
 * Owned copies of a book (or any work) attached to one bookmark: a Kindle copy, an Audible copy, a
 * paperback, a DRM-free ebook from another store… Each copy is its own row (`bookmark_copies`), so one
 * "Dune" bookmark can hold every format you own instead of one bookmark per format.
 *
 * Also holds the pure Kindle helpers shared by the API, the client and the browser extension's
 * "Sync Kindle library" button: recognizing a Kindle web-reader URL, building one from an ASIN, and
 * normalizing the items the reader's library endpoint returns.
 */

/** How a copy is owned. Add a format in exactly one place: this tuple + its label below. */
export const BOOK_COPY_FORMATS = ["kindle", "audible", "print", "ebook", "audiobook", "other"] as const;
export type BookCopyFormat = typeof BOOK_COPY_FORMATS[number];

/** Human labels for each copy format (exhaustive over {@link BOOK_COPY_FORMATS}). */
export const BOOK_COPY_FORMAT_LABELS: Record<BookCopyFormat, string> = {
  kindle: "Kindle",
  audible: "Audible",
  print: "Print",
  ebook: "Ebook (other store)",
  audiobook: "Audiobook (other store)",
  other: "Other",
};

/** One owned copy of the work a bookmark represents. */
export interface BookCopy {
  id: string;
  bookmarkId: string;
  format: BookCopyFormat;
  /** Free-text store or source, e.g. "amazon.co.jp", "Kobo", "Kinokuniya". */
  store: string | null;
  /** Amazon/Audible ASIN, when known. */
  asin: string | null;
  isbn: string | null;
  /** Where to open this copy, e.g. the Kindle web-reader link. */
  url: string | null;
  /** ISO timestamp the copy was acquired, when known. */
  acquiredAt: string | null;
  note: string | null;
  createdAt: string;
}

/** `POST /api/bookmarks/:id/copies` body. */
export interface CreateBookCopyInput {
  format: BookCopyFormat;
  store?: string | null;
  asin?: string | null;
  isbn?: string | null;
  url?: string | null;
  acquiredAt?: string | null;
  note?: string | null;
}

/** `PATCH /api/book-copies/:id` body: every field optional. */
export type UpdateBookCopyInput = Partial<CreateBookCopyInput>;

// --- Kindle ---------------------------------------------------------------------------------------

/** Kindle web-reader hosts: `read.amazon.<tld>`. */
const KINDLE_READER_HOST_RE = /^read\.amazon\.(?:com|co\.uk|de|fr|it|es|ca|co\.jp|in|com\.au|com\.br|com\.mx|nl)$/i;

/** ASINs are 10 uppercase-alnum characters. */
const ASIN_RE = /^[A-Z0-9]{10}$/i;

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  }
  catch {
    return null;
  }
}

/** True when `url` is on a Kindle web-reader host (the library page or a book). */
export function isKindleReaderUrl(url: string): boolean {
  const parsed = parseUrl(url);
  return parsed !== null && KINDLE_READER_HOST_RE.test(parsed.hostname);
}

/**
 * Parse a Kindle web-reader book link (`https://read.amazon.com/?asin=B0…`, also with a `/reader`
 * path) into its host and ASIN. Returns `null` for any other URL, including the library page.
 */
export function parseKindleReaderUrl(url: string): { host: string;
  asin: string; } | null {
  const parsed = parseUrl(url);
  if (!parsed || !KINDLE_READER_HOST_RE.test(parsed.hostname)) return null;
  const asin = parsed.searchParams.get("asin");
  if (!asin || !ASIN_RE.test(asin)) return null;
  return {
    host: parsed.hostname.toLowerCase(),
    asin: asin.toUpperCase(),
  };
}

/** The Kindle web-reader link for an ASIN on a reader host (defaults to `read.amazon.com`). */
export function kindleReaderUrl(asin: string, host = "read.amazon.com"): string {
  return `https://${host.toLowerCase()}/?asin=${encodeURIComponent(asin.toUpperCase())}`;
}

/** The store a Kindle reader host belongs to, e.g. `read.amazon.co.jp` → `amazon.co.jp`. */
export function kindleStoreForHost(host: string): string {
  return host.toLowerCase().replace(/^read\./, "");
}

/** One book sent by the extension's "Sync Kindle library" button. */
export interface KindleSyncItem {
  asin: string;
  title: string;
  authors: string[];
  coverUrl?: string | null;
}

/** `POST /api/kindle/sync` body: one batch of the library. */
export interface KindleSyncInput {
  /** The reader host the library was read from, e.g. `read.amazon.co.jp`. */
  host: string;
  items: KindleSyncItem[];
  /** The import an earlier batch of the same sync created, so every batch lands in one import. */
  importId?: string | null;
}

/** What happened to each synced book. */
export const KINDLE_SYNC_OUTCOMES = ["existing", "attached", "queued", "skipped"] as const;
export type KindleSyncOutcome = typeof KINDLE_SYNC_OUTCOMES[number];

/** `POST /api/kindle/sync` response. */
export interface KindleSyncResult {
  /** The import that holds this sync's queued books, or `null` when none were queued yet. */
  importId: string | null;
  /** Books that already had a Kindle copy. */
  existing: number;
  /** Books matched to an existing bookmark, which got a Kindle copy attached. */
  attached: number;
  /** New books staged in the Inbox for review. */
  queued: number;
  /** Books already waiting in the Inbox, or with an unusable ASIN. */
  skipped: number;
}

/** The library endpoint lists authors as `"Last, First:"`; drop the trailing colon and blanks. */
export function normalizeKindleAuthors(authors: unknown): string[] {
  if (!Array.isArray(authors)) return [];
  return authors
    .flatMap(author => (typeof author === "string" ? author.split(":") : []))
    .map(author => author.trim())
    .filter(author => author.length > 0);
}

/**
 * Map one raw item from the Kindle reader's `kindle-library/search` response to a
 * {@link KindleSyncItem}, or `null` when it has no usable ASIN or title.
 */
export function toKindleSyncItem(raw: unknown): KindleSyncItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const asin = typeof item.asin === "string" ? item.asin.trim() : "";
  const title = typeof item.title === "string" ? item.title.trim() : "";
  if (!ASIN_RE.test(asin) || !title) return null;
  return {
    asin: asin.toUpperCase(),
    title,
    authors: normalizeKindleAuthors(item.authors),
    coverUrl: typeof item.productUrl === "string" && item.productUrl ? item.productUrl : null,
  };
}

/**
 * A title key for matching a synced book to a bookmark you already saved: lowercased, with a
 * trailing `(…)`, `[…]` or `【…】` edition/series note and surrounding spaces removed, so
 * "Dune (Dune Chronicles Book 1)" matches a bookmark titled "Dune".
 */
export function bookTitleMatchKey(title: string): string {
  let key = title.normalize("NFKC").trim().toLowerCase();
  let previous = "";
  while (key !== previous) {
    previous = key;
    key = key.replace(/\s*(?:\([^()]*\)|\[[^[\]]*\]|【[^【】]*】)\s*$/u, "").trim();
  }
  return key.replace(/\s+/g, " ");
}
