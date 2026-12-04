import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import type { FetchMetadataResult, ResolveUrlResult, ScanObservationSignals, ScanResult, WebsiteLookup } from "@eesimple/types";
import { detectContentKind, deriveScanObservations, extractIsbn13FromAmazonUrl, extractIsbn13FromOreillyUrl, isAmazonProductUrl, isHontoProductUrl, isOreillyProductUrl, socialAccountFromUrl } from "@eesimple/types";
import { fetchAmazonIsbnFromPage } from "@/services/amazon";
import { getImageUrlBlacklist } from "@/services/appSettings";
import { checkBookmarkUrlDuplicate } from "@/services/bookmarks";
import { fetchHontoIsbnFromPage } from "@/services/honto";
import { buildImageCandidates, filterCandidates } from "@/services/imageCandidates";
import { fetchIsbnFromPage } from "@/services/isbnScrape";
import {
  checkUrl,
  duckDuckGoIconUrl,
  extractAuthorNames,
  extractDescription,
  extractLanguage,
  extractTitle,
  fetchHeadHtmlResult,
  fetchPageTitle,
} from "@/services/metadata";
import { fetchHostedMetadata } from "@/services/hostedMetadata";
import { fetchIsbnMetadata } from "@/services/isbn";
import { fetchOEmbedForUrl } from "@/services/oembed";
import { unwrapRedirect, unwrapWithBrowserless } from "@/services/redirectUnwrap";
import { getCachedScan, scanCacheKey, setCachedScan } from "@/services/scanCache";
import { lookupWebsiteByUrl, recordWebsiteScanObservations, stripSiteNameSuffix } from "@/services/websites";
import { fetchYouTubeMetadata, isYouTubeVideoUrl } from "@/services/youtube";
import { channelKeyFromUrl, getYouTubeChannelByKey } from "@/services/youtubeChannels";
import { normalizeLanguageCode } from "@/utils/languageCodes";
import { isValidUrl } from "@/utils/url";
import { ValidationError } from "@/utils/errors";
import { describeProps, errorResponse, nullableStr, obj, str, typeRef } from "@/routes/docResponses";

const fetchTitleQuery = {
  type: "object",
  required: ["url"],
  additionalProperties: false,
  properties: {
    url: {
      type: "string",
      format: "uri",
    },
    siteName: {
      type: "string",
      minLength: 1,
    },
  },
} as const;

const scanQuery = {
  type: "object",
  required: ["url"],
  additionalProperties: false,
  properties: {
    url: {
      type: "string",
      format: "uri",
    },
    siteName: {
      type: "string",
      minLength: 1,
    },
    // The client sets this false for redirect-ignore-listed domains (e.g. docs.google.com).
    resolveRedirect: {
      type: "boolean",
      default: true,
    },
    // Optional identity fields (see #1072) so a rescan can also surface Plex/Kavita/ISBN/feed dupes.
    isbn: {
      type: "string",
      minLength: 1,
    },
    plexRatingKey: {
      type: "string",
      minLength: 1,
    },
    kavitaSeriesId: {
      type: "number",
    },
    feedUrl: {
      type: "string",
      minLength: 1,
    },
  },
} as const;

const URL_DOC = "The http(s) URL to look at.";
const SITE_NAME_DOC = "Optional site name to strip from the end of the title (e.g. `GitHub` from `Pricing · GitHub`). Defaults to the matching website's name.";
const urlQueryDocs = describeProps(fetchTitleQuery, {
  url: URL_DOC,
  siteName: SITE_NAME_DOC,
});
const badUrl = errorResponse("Schema validation failed, or `url` isn't an http(s) URL (code `validation`).");
/** A 4xx/5xx from these routes adds `detail`, the underlying failure kind or provider debug info. */
function upstreamError(description: string) {
  const schema = errorResponse(description);
  return {
    ...schema,
    properties: {
      ...(schema.properties as Record<string, unknown>),
      detail: str("The underlying failure kind, or the providers' debug output."),
    },
  };
}

/**
 * Strip a channel self-identifier suffix from a title (e.g. " - SNL" from an SNL video), trying each
 * `selfId` and returning the first that changes the title. Pure, so it is unit-testable.
 */
export function stripChannelSelfIdSuffix(title: string, selfIds: string[]): string {
  for (const selfId of selfIds) {
    const stripped = stripSiteNameSuffix(title, {
      siteName: selfId,
    });
    if (stripped !== title) return stripped;
  }
  return title;
}

/** oEmbed titles are already clean; fall back to a page-title fetch when oEmbed had none. */
async function resolveYouTubeTitle(url: string, oembedTitle: string | null): Promise<string | null> {
  if (oembedTitle !== null) return oembedTitle;
  const fallback = await fetchPageTitle(url);
  return fallback.kind === "ok" ? fallback.title : null;
}

/** A YouTube video is a single thumbnail, not a gallery — its candidate list is just that image. */
async function buildYouTubeImageCandidates(thumbnailUrl: string | null) {
  if (!thumbnailUrl) return [];
  return filterCandidates([{
    url: thumbnailUrl,
    source: "og",
  }], await getImageUrlBlacklist());
}

/** Build the `/api/fetch-metadata` response for a YouTube video URL (oEmbed + channel enrichment). */
async function buildYouTubeMetadataResult(
  url: string,
  log: FastifyBaseLogger,
): Promise<FetchMetadataResult> {
  const meta = await fetchYouTubeMetadata(url);
  const warnings = meta?.warnings ?? [];
  // Surface scrape failures loudly in the server log (req.log), not just the response.
  if (warnings.length > 0) {
    log.warn({
      url,
      warnings,
    }, "[youtube-metadata] scrape incomplete");
  }

  let title = await resolveYouTubeTitle(url, meta?.title ?? null);

  const channelKey = meta?.channelUrl ? channelKeyFromUrl(meta.channelUrl) : null;
  const existingChannel = channelKey ? await getYouTubeChannelByKey(channelKey) : null;
  const selfIds = existingChannel?.selfIds ?? [];
  if (title && selfIds.length > 0) title = stripChannelSelfIdSuffix(title, selfIds);

  const thumbnailUrl = meta?.thumbnailUrl ?? null;
  const imageCandidates = await buildYouTubeImageCandidates(thumbnailUrl);
  return {
    title,
    description: meta?.description ?? null,
    isYouTube: true,
    channel: meta?.channelName
      ? {
        name: meta.channelName,
        url: meta.channelUrl,
        key: channelKey,
        selfIds,
      }
      : null,
    durationSeconds: meta?.durationSeconds ?? null,
    datePosted: meta?.datePosted ?? null,
    thumbnailUrl,
    imageCandidates,
    authorNames: null,
    languageCode: meta?.languageCode ?? null,
    ...(warnings.length > 0 && {
      diagnostics: warnings,
    }),
  };
}

/**
 * Apply site-name suffix stripping to a raw title using the website's primary name, domain, and
 * any registered alternate names. Returns the stripped title, or `null` when `rawTitle` is null.
 */
function stripTitleSuffixes(
  rawTitle: string | null,
  opts: { siteName: string | undefined;
    domain: string | null;
    alternateNames?: string[] | null; },
): string | null {
  if (!rawTitle) return null;
  let title = stripSiteNameSuffix(rawTitle, {
    siteName: opts.siteName,
    domain: opts.domain,
  });
  if (title === rawTitle && opts.alternateNames && opts.alternateNames.length > 0) {
    for (const altName of opts.alternateNames) {
      const alt = stripSiteNameSuffix(title, {
        siteName: altName,
      });
      if (alt !== title) {
        title = alt;
        break;
      }
    }
  }
  return title;
}

/** Keep `current` when it already has entries; otherwise use `candidateName` as a single-item list. */
function mergeAuthorName(current: string[] | null, candidateName: string | null | undefined): string[] | null {
  if (current && current.length > 0) return current;
  return candidateName ? [candidateName] : current;
}

/**
 * Build the `/api/fetch-metadata` response for a non-YouTube URL (HTML scrape + oEmbed). When a
 * `signals` sink is passed (the scan path), it also records *why* the direct fetch fared as it did —
 * the head-fetch HTTP status / failure kind, and whether the hosted (headless) provider had to fill
 * in for an empty direct scrape — so the caller can turn those into website scanner observations.
 */
async function buildGenericMetadataResult(
  url: string,
  siteNameHint: string | undefined,
  signals?: ScanObservationSignals,
): Promise<FetchMetadataResult> {
  const [headResult, {
    domain, website,
  }] = await Promise.all([
    fetchHeadHtmlResult(url),
    lookupWebsiteByUrl(url),
  ]);
  const html = headResult.kind === "ok" ? headResult.html : null;
  if (signals) {
    if (headResult.kind === "http_error") signals.headFetchStatus = headResult.status;
    else if (headResult.kind === "timeout") signals.headFetchFailure = "timeout";
    else if (headResult.kind === "network_error") signals.headFetchFailure = "network_error";
  }
  let title = stripTitleSuffixes(html ? extractTitle(html) : null, {
    siteName: siteNameHint ?? website?.siteName,
    domain,
    alternateNames: website?.alternateNames,
  });
  let description = html ? extractDescription(html) : null;
  let authorNames = html ? extractAuthorNames(html) : null;
  const languageCode = html ? normalizeLanguageCode(extractLanguage(html)) : null;
  let thumbnailUrl: string | null = null;
  let datePosted: string | null = null;

  // Generalized oEmbed: clean, structured metadata for many media URLs (Vimeo, TikTok, Spotify, …)
  // with no API key — via a known-provider registry or `<link rel="oembed">` autodiscovery in the
  // head HTML we already fetched. oEmbed titles are already clean, so they win over the scraped
  // (suffix-stripped) title; oEmbed only *fills* a description/person the scrape didn't find.
  const oembed = await fetchOEmbedForUrl(url, html);
  if (oembed) {
    if (oembed.title) title = oembed.title;
    description ??= oembed.description;
    thumbnailUrl = oembed.thumbnailUrl;
    datePosted = oembed.datePosted;
    authorNames = mergeAuthorName(authorNames, oembed.authorName);
  }

  // Optional hosted provider (Tier 2, default off): handles JS-rendered / bot-protected pages the
  // direct scrape can't. When configured (env var or DB setting), its values win; when not, this
  // is a no-op (fetchHostedMetadata returns null) and behavior is identical to the direct scrape.
  // Whether the direct scrape (+ keyless oEmbed) produced anything, captured before the hosted merge.
  const directHadContent = Boolean(title || description || thumbnailUrl);
  const hosted = await fetchHostedMetadata(url);
  if (hosted) {
    title = hosted.title ?? title;
    description = hosted.description ?? description;
    thumbnailUrl = hosted.imageUrl ?? thumbnailUrl;
    datePosted = hosted.datePosted ?? datePosted;
    authorNames = mergeAuthorName(authorNames, hosted.authorName);
    // The direct scrape came back empty but the headless provider filled it in → a "hard page".
    if (signals && !directHadContent && (hosted.title || hosted.description || hosted.imageUrl)) {
      signals.usedHostedFallback = true;
    }
  }

  // Collect every candidate image (Instagram carousel / og / twitter / JSON-LD / article <img>),
  // ranking the resolved oEmbed/hosted thumbnail first. SSRF- and blacklist-filtered inside.
  const imageCandidates = await buildImageCandidates({
    url,
    headHtml: html,
    primaryUrl: thumbnailUrl,
    blacklist: await getImageUrlBlacklist(),
  });

  return {
    title,
    description,
    isYouTube: false,
    channel: null,
    durationSeconds: null,
    datePosted,
    // Keep the single thumbnail in sync with the best candidate so existing single-image consumers work.
    thumbnailUrl: imageCandidates[0]?.url ?? thumbnailUrl,
    imageCandidates,
    authorNames,
    languageCode,
  };
}

/**
 * Follow a URL's redirect chain to the `ResolveUrlResult` wire shape. Falls back to the original URL
 * with a user-facing `resolveError` on any non-ok outcome. Shared by `/api/resolve-url` and `/api/scan`.
 *
 * When HTTP fails (bot detection, 4xx/5xx), Browserless is tried as a fallback before returning an
 * error — it can navigate through JS challenges and follow `window.location` redirects that plain
 * HTTP HEAD/GET cannot.
 */
async function resolveRedirectResult(url: string): Promise<ResolveUrlResult> {
  const result = await unwrapRedirect(url);
  if (result.kind === "ok") {
    return {
      finalUrl: result.finalUrl,
      redirected: result.redirected,
    };
  }

  // HTTP failed — try Browserless before surfacing the error to the user.
  if (result.kind !== "blocked") {
    const browserlessUrl = await unwrapWithBrowserless(url);
    if (browserlessUrl) {
      return {
        finalUrl: browserlessUrl,
        redirected: true,
      };
    }
  }

  let resolveError: string;
  switch (result.kind) {
    case "blocked":
      resolveError = "That URL redirects to a private or restricted address and couldn't be followed.";
      break;
    case "timeout":
      resolveError = "The redirect timed out — the link may be slow or temporarily unavailable.";
      break;
    case "http_error":
      resolveError = `The redirect server returned HTTP ${result.status} — this link may be expired or one-time-use (common with email tracking links).`;
      break;
    case "network_error":
      resolveError = "Could not connect to follow this redirect. The server may be down or unreachable.";
      break;
  }
  return {
    finalUrl: url,
    redirected: false,
    resolveError,
  };
}

/**
 * Record what the scan learned about a site (blocks crawlers / hard page / unreachable / redirect
 * failure) onto its Website record. Only when the URL resolved to an existing website, and never
 * fails the scan (display-only, best-effort). `scanSignals` is mutated with the redirect error first.
 */
async function recordScanObservations(
  websiteRaw: Awaited<ReturnType<typeof lookupWebsiteByUrl>>,
  scanSignals: ScanObservationSignals,
  redirectError: string | null | undefined,
  log: FastifyBaseLogger,
): Promise<void> {
  scanSignals.redirectError = redirectError ?? null;
  if (!websiteRaw.website) return;
  const observed = deriveScanObservations(scanSignals);
  if (observed.length === 0) return;
  try {
    await recordWebsiteScanObservations(websiteRaw.website.id, observed, new Date().toISOString());
  }
  catch (err) {
    log.warn({
      err,
    }, "failed to record website scan observations");
  }
}

/** Map the `lookupWebsiteByUrl` service shape to the `WebsiteLookup` wire type. */
function toWebsiteLookup(raw: Awaited<ReturnType<typeof lookupWebsiteByUrl>>): WebsiteLookup {
  return {
    domain: raw.domain,
    exists: raw.website !== null,
    siteName: raw.website?.siteName ?? null,
    mediaTypeId: raw.website?.mediaTypeId ?? null,
    shortener: raw.shortener,
  };
}

/** Metadata helpers (page-title lookup), mounted under `/api`. */
export async function metadataRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/fetch-title", {
    schema: {
      tags: ["metadata"],
      summary: "Fetch a page's title",
      description: "Fetches the page and returns its title with the site-name suffix stripped. For more than the title, use `GET /api/scan`.",
      querystring: urlQueryDocs,
    },
    config: {
      docResponses: {
        200: obj("The title.", {
          title: str("The page title, site-name suffix removed."),
        }),
        400: badUrl,
        502: upstreamError("No title could be read: timeout, HTTP error, empty body, no `<title>`, or network error (code `fetchFailed`; `detail` says which)."),
      },
    },
  }, async (req, reply) => {
    const {
      url, siteName: siteNameHint,
    } = req.query as { url: string;
      siteName?: string; };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }
    // YouTube watch pages rarely expose a parseable <title> before the </head> cutoff,
    // so use the same oEmbed lookup as /api/fetch-metadata before the strict HTML path.
    if (isYouTubeVideoUrl(url)) {
      const meta = await fetchYouTubeMetadata(url);
      // oEmbed titles are already clean (no site-name suffix to strip).
      if (meta?.title) {
        return {
          title: meta.title,
        };
      }
      // Fall through to the page-title fetch below if oEmbed had no title
      // (e.g. private/blocked video) — it can still 502 with a real reason.
    }
    const result = await fetchPageTitle(url);
    if (result.kind !== "ok") {
      let message: string;
      switch (result.kind) {
        case "timeout":
          message = "The request to that URL timed out. The site may be slow or unreachable.";
          break;
        case "http_error":
          message = `That URL returned an HTTP ${result.status} error and no title could be read.`;
          break;
        case "no_body":
          message = "The URL returned a response with no body — no title could be extracted.";
          break;
        case "no_title":
          message = "The page was fetched successfully but does not have a <title> tag.";
          break;
        case "network_error":
          message = "A network error occurred while trying to reach that URL.";
          break;
      }
      // Sanctioned discriminated-result → reply.code mapping: emit the standard error envelope shape.
      return reply.code(502).send({
        message,
        code: "fetchFailed",
        statusCode: 502,
        detail: result.kind,
      });
    }
    // Site names shouldn't be appended to autogenerated titles — strip a trailing
    // site-name/brand suffix (e.g. "Pricing · GitHub" → "Pricing").
    // A caller-supplied siteNameHint (for sites not yet in the DB) takes precedence.
    const {
      domain, website,
    } = await lookupWebsiteByUrl(url);
    let title = stripSiteNameSuffix(result.title, {
      siteName: siteNameHint ?? website?.siteName,
      domain,
    });
    if (title === result.title && website?.alternateNames && website.alternateNames.length > 0) {
      for (const altName of website.alternateNames) {
        const alt = stripSiteNameSuffix(title, {
          siteName: altName,
        });
        if (alt !== title) {
          title = alt;
          break;
        }
      }
    }
    return {
      title,
    };
  });

  // Lightweight reachability probe: does this URL still resolve? Never 502s — the client renders the
  // returned status/reason directly, so a dead link is a normal 200 result, not a request failure.
  app.get("/api/check-url", {
    schema: {
      tags: ["metadata"],
      summary: "Check whether a URL still works",
      description: "A reachability probe. A dead link is a normal 200 with `ok: false`, never an error.",
      querystring: urlQueryDocs,
    },
    config: {
      docResponses: {
        200: typeRef("CheckUrlResult"),
        400: badUrl,
      },
    },
  }, async (req) => {
    const {
      url,
    } = req.query as { url: string };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }
    const result = await checkUrl(url);
    return {
      ok: result.kind === "ok",
      status: result.kind === "ok" || result.kind === "http_error" ? result.status : null,
      ...(result.kind !== "ok" && {
        reason: result.kind,
      }),
    };
  });

  // Follow a URL's redirect chain to its real destination. Returns the final URL (or the original on
  // any non-blocking failure — this is best-effort). Used by the bookmark form to resolve tracker
  // and click-redirect URLs before saving, mirroring the newsletter import pipeline's behavior.
  app.get("/api/resolve-url", {
    schema: {
      tags: ["metadata"],
      summary: "Follow a URL's redirects",
      description: "Returns the final destination of redirects and trackers. Best-effort: on failure `finalUrl` is the original URL and `resolveError` says why.",
      querystring: urlQueryDocs,
    },
    config: {
      docResponses: {
        200: typeRef("ResolveUrlResult"),
        400: badUrl,
      },
    },
  }, async (req) => {
    const {
      url,
    } = req.query as { url: string };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }
    // Falls back to the original URL on any failure (with a user-facing message); see resolveRedirectResult.
    return resolveRedirectResult(url);
  });

  // Look up book/product metadata from the Open Library API by ISBN or ASIN.
  app.get("/api/fetch-isbn-metadata", {
    schema: {
      tags: ["metadata"],
      summary: "Look up a book by ISBN",
      description: "Queries Open Library, Google Books and the Kavita library for the ISBN (or ASIN) and returns title, authors, year, description and cover.",
      querystring: {
        type: "object",
        required: ["isbn"],
        additionalProperties: false,
        properties: {
          isbn: {
            type: "string",
            minLength: 10,
            description: "ISBN-10, ISBN-13 or ASIN.",
          },
        },
      },
    },
    config: {
      docResponses: {
        200: typeRef("FetchIsbnMetadataResult"),
        400: errorResponse("Schema validation failed: `isbn` must be at least 10 characters (code `schemaValidation`)."),
        404: upstreamError("No provider knows this ISBN (code `isbnNotFound`)."),
        502: upstreamError("The book metadata providers couldn't be reached (code `providersUnreachable`)."),
      },
    },
  }, async (req, reply) => {
    const {
      isbn,
    } = req.query as { isbn: string };
    const outcome = await fetchIsbnMetadata(isbn);
    if (outcome.kind === "ok") return outcome.result;
    // Sanctioned discriminated-result → reply.code mapping: emit the standard error envelope shape.
    if (outcome.kind === "not_found") {
      return reply.code(404).send({
        message: "No book found for that ISBN in Open Library, Google Books, or your Kavita library. Check the ISBN and try again.",
        code: "isbnNotFound",
        statusCode: 404,
        detail: outcome.debug,
      });
    }
    return reply.code(502).send({
      message: "Couldn't reach the book metadata providers. Check your connection and try again.",
      code: "providersUnreachable",
      statusCode: 502,
      detail: outcome.debug,
    });
  });

  // Resolve a book-site product URL (Amazon, honto.jp, or O'Reilly) to an ISBN-13. For Amazon, the
  // ASIN itself is usually a valid ISBN-10 (pure, no fetch); when it isn't, or for honto.jp (which
  // has no ASIN-equivalent), fall back to reading the ISBN out of the product page's own structured
  // details. O'Reilly product URLs embed the real ISBN-13 directly in the path (pure, no fetch).
  // Best-effort like /api/scan — a page with no discoverable ISBN returns { isbn: null }.
  app.get("/api/isbn/from-book-url", {
    schema: {
      tags: ["metadata"],
      summary: "Get the ISBN from a book shop URL",
      description: "Reads the ISBN-13 from an Amazon, honto.jp or O'Reilly product URL. `isbn` is null when none is found.",
      querystring: {
        type: "object",
        required: ["url"],
        additionalProperties: false,
        properties: {
          url: {
            type: "string",
            description: "An Amazon, honto.jp or O'Reilly product page URL.",
          },
        },
      },
    },
    config: {
      docResponses: {
        200: obj("The ISBN found.", {
          isbn: nullableStr("ISBN-13, or `null` when none was found."),
        }),
        400: errorResponse("`url` isn't an http(s) URL, or isn't an Amazon, honto.jp or O'Reilly product page (code `validation`)."),
      },
    },
  }, async (req): Promise<{ isbn: string | null }> => {
    const {
      url,
    } = req.query as { url: string };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }
    if (isAmazonProductUrl(url)) {
      const isbnFromAsin = extractIsbn13FromAmazonUrl(url);
      const isbn = isbnFromAsin ?? await fetchAmazonIsbnFromPage(url);
      return {
        isbn,
      };
    }
    if (isHontoProductUrl(url)) {
      return {
        isbn: await fetchHontoIsbnFromPage(url),
      };
    }
    if (isOreillyProductUrl(url)) {
      return {
        isbn: extractIsbn13FromOreillyUrl(url),
      };
    }
    throw new ValidationError("url must be an Amazon, honto.jp, or O'Reilly product URL");
  });

  // Richer metadata lookup: title for any URL, plus channel/duration/thumbnail for YouTube videos.
  // Unlike /api/fetch-title this never 502s — a partial result (e.g. title-only) is still useful.
  app.get("/api/fetch-metadata", {
    schema: {
      tags: ["metadata"],
      summary: "Fetch a page's metadata",
      description: "Title, description, image candidates and authors for any URL; channel, duration and thumbnail for YouTube. Never fails on a bad page: fields are just empty. `GET /api/scan` does this plus duplicate and website checks.",
      querystring: urlQueryDocs,
    },
    config: {
      docResponses: {
        200: typeRef("FetchMetadataResult"),
        400: badUrl,
      },
    },
  }, async (req): Promise<FetchMetadataResult> => {
    const {
      url, siteName: siteNameHint,
    } = req.query as { url: string;
      siteName?: string; };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }

    return isYouTubeVideoUrl(url)
      ? buildYouTubeMetadataResult(url, req.log)
      : buildGenericMetadataResult(url, siteNameHint);
  });

  // Consolidated single-fetch scan: resolve redirects, then in parallel look up the website, check
  // for a duplicate bookmark, and fetch the page metadata once (title/description/image/people, plus
  // YouTube/oEmbed enrichment). Returns everything the Add Bookmark form needs in one round-trip,
  // replacing the separate resolve-url / websites-lookup / url-check / fetch-title / fetch-metadata
  // calls. Best-effort like /api/fetch-metadata — a partial result is still useful, never a 502.
  //
  // KEEP IN LOCKSTEP with `services/scanPipelineDescription.ts` — the Settings → Advanced → Scan
  // Pipeline page describes this handler's stages/gates/precedence chains from that descriptor, so
  // a change to the flow here must update the descriptor (and its pinned-order tests) in the same PR.
  app.get("/api/scan", {
    schema: {
      tags: ["metadata"],
      summary: "Scan a URL before bookmarking it",
      description: "Everything needed to add a bookmark, in one call and without saving anything: final URL after redirects, the matching website, any existing duplicate bookmark, title, description, images, authors, language, ISBN and detected content kind. Never fails on a bad page. Results are cached briefly.",
      querystring: describeProps(scanQuery, {
        url: URL_DOC,
        siteName: SITE_NAME_DOC,
        resolveRedirect: "Follow redirects to the final URL first. Default true.",
        isbn: "Also report bookmarks sharing this ISBN in `duplicate`.",
        plexRatingKey: "Also report bookmarks linked to this Plex item.",
        kavitaSeriesId: "Also report bookmarks linked to this Kavita series.",
        feedUrl: "Also report bookmarks with this podcast feed URL.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("ScanResult"),
        400: badUrl,
      },
    },
  }, async (req): Promise<ScanResult> => {
    const {
      url, siteName: siteNameHint, resolveRedirect = true,
      isbn, plexRatingKey, kavitaSeriesId, feedUrl,
    } = req.query as { url: string;
      siteName?: string;
      resolveRedirect?: boolean;
      isbn?: string;
      plexRatingKey?: string;
      kavitaSeriesId?: number;
      feedUrl?: string; };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }

    const identity = {
      isbn,
      plexRatingKey,
      kavitaSeriesId,
      feedUrl,
    };
    const hasIdentity = Object.values(identity).some(v => v != null);

    // Serve a recent identical scan from the short-TTL cache so re-scans / duplicate adds are instant.
    // Skipped when identity fields are supplied so a stale cached `duplicate` never masks a fresh
    // identity-based match.
    const cacheKey = scanCacheKey(url, siteNameHint, resolveRedirect);
    const cached = hasIdentity ? null : getCachedScan(cacheKey);
    if (cached) return cached;

    // The client gates redirect resolution on its redirect-ignore list, mirroring the old flow.
    const redirect = resolveRedirect
      ? await resolveRedirectResult(url)
      : {
        finalUrl: url,
        redirected: false,
      };
    const finalUrl = redirect.finalUrl;

    // ISBN autodetect is gated per-website: it runs only when the pasted URL matches a website that
    // exists in the taxonomy and has its "Scan URL for ISBN" flag on. Resolve the website first (a
    // local DB query) so the gate is known before dispatching any ISBN work.
    const websiteRaw = await lookupWebsiteByUrl(finalUrl);
    const scanIsbn = websiteRaw.website != null && (websiteRaw.website.scanUrlForIsbn ?? false);

    // The ASIN itself is usually a valid ISBN-10 (pure, no fetch); when it isn't, fall back to
    // reading the ISBN straight out of the product page's own structured details. honto.jp has no
    // ASIN-equivalent, so it always needs the page fetch. O'Reilly URLs embed the real ISBN-13
    // directly in the path, so it's pure like the Amazon ASIN case, no fetch needed. All are gated
    // on `scanIsbn`; a site with no dedicated connector falls back to a generic page scrape.
    const isbnFromAsin = scanIsbn ? extractIsbn13FromAmazonUrl(finalUrl) : null;
    const isbnFromOreilly = scanIsbn ? extractIsbn13FromOreillyUrl(finalUrl) : null;
    const isDedicatedIsbnSite = isAmazonProductUrl(finalUrl) || isHontoProductUrl(finalUrl) || isOreillyProductUrl(finalUrl);
    // Collects the scan's fetch-outcome signals (populated inside the generic metadata build) so we
    // can record website scanner observations after everything resolves.
    const scanSignals: ScanObservationSignals = {};
    const [duplicate, metadata, isbnFromAmazonPage, isbnFromHontoPage, isbnFromGenericPage] = await Promise.all([
      checkBookmarkUrlDuplicate(finalUrl, identity),
      isYouTubeVideoUrl(finalUrl)
        ? buildYouTubeMetadataResult(finalUrl, req.log)
        : buildGenericMetadataResult(finalUrl, siteNameHint, scanSignals),
      scanIsbn && isbnFromAsin === null && isAmazonProductUrl(finalUrl)
        ? fetchAmazonIsbnFromPage(finalUrl)
        : Promise.resolve(null),
      scanIsbn && isHontoProductUrl(finalUrl)
        ? fetchHontoIsbnFromPage(finalUrl)
        : Promise.resolve(null),
      scanIsbn && !isDedicatedIsbnSite
        ? fetchIsbnFromPage(finalUrl)
        : Promise.resolve(null),
    ]);

    const website = toWebsiteLookup(websiteRaw);

    // Record scan observations onto the Website record (cache-miss path only, best-effort).
    await recordScanObservations(websiteRaw, scanSignals, redirect.resolveError, req.log);

    // The social account `finalUrl` points at, if any (pure of `finalUrl`, so cache-safe).
    const socialAccount = socialAccountFromUrl(finalUrl);
    // A checksum-valid ISBN-13 from an Amazon product URL's ASIN, or (when the ASIN itself isn't one,
    // or the URL is a honto.jp product page) scraped from the product page's own structured details,
    // or (for an O'Reilly product URL) parsed directly out of the path, or (for any other opted-in
    // site) scraped generically. `null` unless the matched website opted into ISBN scanning.
    const resolvedIsbn = isbnFromAsin ?? isbnFromAmazonPage ?? isbnFromHontoPage ?? isbnFromOreilly ?? isbnFromGenericPage;
    const result: ScanResult = {
      finalUrl,
      redirected: redirect.redirected,
      ...(redirect.resolveError !== undefined && {
        resolveError: redirect.resolveError,
      }),
      website,
      duplicate,
      title: metadata.title,
      description: metadata.description,
      isYouTube: metadata.isYouTube,
      channel: metadata.channel,
      durationSeconds: metadata.durationSeconds,
      datePosted: metadata.datePosted,
      thumbnailUrl: metadata.thumbnailUrl,
      imageCandidates: metadata.imageCandidates,
      authorNames: metadata.authorNames,
      languageCode: metadata.languageCode,
      socialAccount,
      isbn: resolvedIsbn,
      // Coarse content kind derived from the signals above, for the create form's "Detected" badge.
      detectedContentKind: detectContentKind({
        isYouTube: metadata.isYouTube,
        isbn: resolvedIsbn,
        hasSocialAccount: socialAccount !== null,
      }),
      // An instant icon for display via the DuckDuckGo icon service (no scrape, no object storage).
      faviconUrl: website.domain ? duckDuckGoIconUrl(website.domain) : null,
      ...(metadata.diagnostics !== undefined && {
        diagnostics: metadata.diagnostics,
      }),
    };
    if (!hasIdentity) setCachedScan(cacheKey, result);
    return result;
  });
}
