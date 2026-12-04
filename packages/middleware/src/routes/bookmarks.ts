import type { FastifyInstance, FastifyReply } from "fastify";
import type { Readable } from "node:stream";
import type { BulkBookmarkTagOp, BulkUrlUpdate, CreateBookmarkInput, TitleSortContext, UpdateBookmarkInput, UpdateBookmarkRelationshipsInput } from "@eesimple/types";
import { validateBookmarkSearch, validateBookmarkSearchScope } from "@eesimple/types";
import { searchBookmarks } from "@/services/bookmarkSearchService";
import {
  getBookmarkImageRow,
  getBookmarkImageRowById,
  getBookmarkScreenshotRow,
} from "@/services/bookmarkImages";
import {
  backfillTitleLocations,
  backfillTitleTags,
  bulkDeleteBookmarks,
  bulkUpdateBookmarks,
  bulkUpdateBookmarkTags,
  bulkUpdateBookmarkUrls,
  checkBookmarkUrlDuplicate,
  createBookmark,
  deleteBookmark,
  getBookmark,
  listBookmarks,
  listBookmarksOnHost,
  updateBookmark,
  updateBookmarkRelationships,
} from "@/services/bookmarks";
import { getBookmarkReelArchiveRow } from "@/services/reelArchive";
import { quickAddBookmarkDirect, quickSaveToInbox } from "@/services/imports";
import { getObjectRange, getObjectStream } from "@/utils/objectStore";
import { SVG_CONTENT_TYPE } from "@/utils/image";
import { isValidUrl } from "@/utils/url";
import { AppError, NotFoundError, ValidationError } from "@/utils/errors";
import { registerBookmarkImageRoutes } from "./bookmarkImageRoutes";
import { registerBookmarkPropertyFileRoutes } from "./bookmarkPropertyFileRoutes";
import { registerBookmarkValueRoutes } from "./bookmarkValueRoutes";
import { getBookmarkDocs, patchBookmarkDocs } from "./bookmarkDocsSchema";
import { serveDocs } from "./bookmarkImageDocs";
import { bookmarkImageParams, bookmarkParams } from "./bookmarkParamsSchema";
import {
  bulkIdsBody,
  bulkTagsBody,
  bulkUpdateBody,
  bulkUrlBody,
  createBookmarkBody,
  listQuery,
  onHostQuery,
  searchBookmarksBody,
  updateBookmarkBody,
  urlCheckQuery,
} from "./bookmarksSchema";
import { describeFrom, describeProps, errorResponse, invalidId, listOf, noContent, notFound, obj, str, typeRef, validationError } from "@/routes/docResponses";

// Re-exported for the sections round-trip schema test (`tests/bookmarkSectionsSchema.test.ts`),
// which imports `updateBookmarkBody` from `@/routes/bookmarks`.
export { updateBookmarkBody } from "./bookmarksSchema";

const bulkResults = listOf("BulkBookmarkResult", "One result per id, in request order. Always 200: check each `status`.");
const bulkDocs = {
  docResponses: {
    200: bulkResults,
    400: validationError,
  },
};
const alreadySaved = errorResponse(
  "The URL is already a bookmark, or already waiting in the Inbox (code `conflict`). Check with `GET /api/bookmarks/url-check`.",
);
const badUrl = errorResponse("Schema validation failed, or `url` isn't an http(s) URL (code `validation`).");
const backfillDocs = {
  docResponses: {
    200: typeRef("TitleTagBackfillResult"),
  },
};
const bookmarkFieldDocs = {
  url: "The http(s) URL. `null` for a bookmark with no link (e.g. a book). Its website is linked from the host.",
  description: "Free-text description. `null` clears it.",
};
const bookmarkIdsDocs = {
  ids: "The bookmarks to change.",
};

/**
 * Set the response's `Content-Type` and, for a stored-verbatim SVG, lock it down. An SVG can carry
 * inline `<script>`; served same-origin it would otherwise run on direct navigation (an `<img>`
 * never executes it). `sandbox` + `default-src 'none'` neutralizes any script/fetch, and `nosniff`
 * stops a browser from re-interpreting the bytes as something executable.
 */
function sendImageBytes(reply: FastifyReply, contentType: string, body: Readable): FastifyReply {
  reply.header("Content-Type", contentType);
  reply.header("Cache-Control", "public, max-age=31536000, immutable");
  if (contentType === SVG_CONTENT_TYPE) {
    reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    reply.header("X-Content-Type-Options", "nosniff");
  }
  return reply.send(body);
}

/** Read/query routes: list, on-host filter, and url duplicate check. */
function registerBookmarkQueryRoutes(app: FastifyInstance): void {
  app.get("/api/bookmarks", {
    schema: {
      tags: ["bookmarks"],
      summary: "List every bookmark",
      description: "Every bookmark, fully hydrated, newest first. This can be large: prefer `POST /api/bookmarks/search`, which filters and pages.",
      querystring: describeProps(listQuery, {
        tags: "Only bookmarks carrying one of these tags or any of their descendant tags.",
      }),
    },
    config: {
      docResponses: {
        200: listOf("Bookmark", "Every matching bookmark."),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      tags,
    } = req.query as { tags?: string[] };
    return listBookmarks(tags);
  });

  // Static sub-paths are declared before `/:id` so they aren't captured by the param route.
  app.post("/api/bookmarks/search", {
    schema: {
      tags: ["bookmarks"],
      summary: "Search bookmarks",
      description: "Filters, sorts and pages bookmarks server-side. The way to find bookmarks: `{ \"search\": {}, \"q\": \"tokyo\", \"limit\": 25 }` is a text search over titles, names, URLs, descriptions and section names.",
      body: describeFrom(searchBookmarksBody, "BookmarkSearchRequest", {
        search: "Required facet filters: a `BookmarkSearch` object (see that schema; `{}` matches everything). Ids come from the taxonomy routes. `sort` sets the order.",
        scope: "Optional entity scope, applied before `search`: a `BookmarkSearchScope` such as `{ \"kind\": \"category\", \"id\": \"…\" }`.",
        titleSort: "Optional title-sort language context (`TitleSortContext`). Rarely needed.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("BookmarkSearchResult"),
        400: errorResponse("Schema validation failed, or `search`/`scope` has a bad shape (code `validation`)."),
      },
    },
  }, async (req) => {
    const body = req.body as {
      search: Record<string, unknown>;
      q?: string;
      offset?: number;
      limit?: number;
      scope?: unknown;
      titleSort?: TitleSortContext;
    };
    return searchBookmarks({
      search: validateBookmarkSearch(body.search),
      q: body.q,
      offset: body.offset ?? 0,
      limit: body.limit ?? 25,
      scope: validateBookmarkSearchScope(body.scope),
      titleSort: body.titleSort,
    });
  });

  app.get("/api/bookmarks/on-host", {
    schema: {
      tags: ["bookmarks"],
      summary: "List bookmarks on a host",
      querystring: describeProps(onHostQuery, {
        domain: "A host, e.g. `bit.ly`. Matches bookmarks whose URL is on that host.",
      }),
    },
    config: {
      docResponses: {
        200: listOf("BookmarkUrlSummary", "Bookmarks whose URL is on the host."),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      domain,
    } = req.query as { domain: string };
    return listBookmarksOnHost(domain);
  });

  app.get("/api/bookmarks/url-check", {
    schema: {
      tags: ["bookmarks"],
      summary: "Check whether a URL is already bookmarked",
      description: "Read-only. Returns the exact match, a same-path match, and bookmarks sharing an ISBN/Plex/Kavita/feed identity. Call before creating to avoid duplicates.",
      querystring: describeProps(urlCheckQuery, {
        url: "The URL to check. It is cleaned the same way a save would clean it.",
        isbn: "Also find bookmarks with this ISBN.",
        plexRatingKey: "Also find bookmarks linked to this Plex item.",
        kavitaSeriesId: "Also find bookmarks linked to this Kavita series.",
        feedUrl: "Also find bookmarks with this podcast feed URL.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("BookmarkUrlDuplicateResult"),
        400: errorResponse("Neither `url` nor an identity field was given (code `validation`)."),
      },
    },
  }, async (req) => {
    const {
      url, isbn, plexRatingKey, kavitaSeriesId, feedUrl,
    } = req.query as {
      url?: string;
      isbn?: string;
      plexRatingKey?: string;
      kavitaSeriesId?: number;
      feedUrl?: string;
    };
    const identity = {
      isbn,
      plexRatingKey,
      kavitaSeriesId,
      feedUrl,
    };
    if (!url && Object.values(identity).every(v => v == null)) {
      throw new ValidationError("url or an identity field is required");
    }
    return checkBookmarkUrlDuplicate(url, identity);
  });
}

/** Bulk operations over many bookmarks: url rewrite, delete, update, and tag add/remove. */
function registerBookmarkBulkRoutes(app: FastifyInstance): void {
  app.post("/api/bookmarks/bulk-url", {
    schema: {
      tags: ["bookmarks"],
      summary: "Change the URL of several bookmarks",
      description: "Per-item results; a URL that would duplicate another bookmark, or is unchanged, is skipped.",
      body: describeProps(bulkUrlBody, {
        items: "`{ id, url }` pairs: the new URL for each bookmark. A URL another bookmark already has is skipped.",
      }),
    },
    config: {
      docResponses: {
        200: listOf("BulkUrlUpdateResult", "One result per item, in request order."),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      items,
    } = req.body as { items: BulkUrlUpdate[] };
    return bulkUpdateBookmarkUrls(items);
  });

  app.post("/api/bookmarks/bulk-delete", {
    schema: {
      tags: ["bookmarks"],
      summary: "Delete several bookmarks",
      description: "Deletes each bookmark independently. Unknown ids are reported, not thrown.",
      body: describeProps(bulkIdsBody, {
        ids: "The bookmarks to delete (UUIDs, at least one).",
      }),
    },
    config: bulkDocs,
  }, async (req) => {
    const {
      ids,
    } = req.body as { ids: string[] };
    return bulkDeleteBookmarks(ids);
  });

  app.post("/api/bookmarks/bulk", {
    schema: {
      tags: ["bookmarks"],
      summary: "Update several bookmarks",
      description: "Applies one patch to each bookmark. Every array in `patch` REPLACES that array on each bookmark.",
      body: describeProps(bulkUpdateBody, {
        ...bookmarkIdsDocs,
        patch: "The same fields as `PATCH /api/bookmarks/{id}`, applied to every bookmark, with the same replace-whole-array rule for each array you send. To add or remove tags without replacing them, use `POST /api/bookmarks/bulk-tags`.",
      }),
    },
    config: bulkDocs,
  }, async (req) => {
    const {
      ids, patch,
    } = req.body as { ids: string[];
      patch: UpdateBookmarkInput; };
    return bulkUpdateBookmarks(ids, patch);
  });

  app.post("/api/bookmarks/bulk-tags", {
    schema: {
      tags: ["bookmarks"],
      summary: "Add or remove tags on several bookmarks",
      description: "The safe way to tag many bookmarks: adds or removes only the given tags.",
      body: describeProps(bulkTagsBody, {
        ...bookmarkIdsDocs,
        tagIds: "Tags to add to, or remove from, each bookmark. Their other tags are kept.",
        op: "`add` or `remove`.",
      }),
    },
    config: bulkDocs,
  }, async (req) => {
    const {
      ids, tagIds, op,
    } = req.body as { ids: string[];
      tagIds: string[];
      op: BulkBookmarkTagOp; };
    return bulkUpdateBookmarkTags(ids, tagIds, op);
  });

  // Apply the "auto-tag from title" automation to every existing bookmark (additive, on demand).
  app.post("/api/bookmarks/backfill-title-tags", {
    schema: {
      tags: ["bookmarks"],
      summary: "Auto-tag every bookmark from its title",
      description: "Runs the title-matching tag automation over all bookmarks. Additive: no tag is removed. Can take a while.",
    },
    config: backfillDocs,
  }, async () => backfillTitleTags());

  // Apply the "auto-apply locations from title" automation to every existing bookmark (additive).
  app.post("/api/bookmarks/backfill-title-locations", {
    schema: {
      tags: ["bookmarks"],
      summary: "Auto-apply locations to every bookmark from its title",
      description: "Runs the title-matching location automation over all bookmarks. Additive: no location is removed.",
    },
    config: backfillDocs,
  }, async () => backfillTitleLocations());
}

/** Single-bookmark CRUD: inbox quick-save, get, create, update, and delete. */
function registerBookmarkCrudRoutes(app: FastifyInstance): void {
  // Quick-save endpoint for the browser extension context-menu: accepts only url + optional
  // title, forces the Inbox built-in category, and skips no other bookmark logic.
  app.post("/api/bookmarks/inbox", {
    schema: {
      tags: ["bookmarks"],
      summary: "Save a URL to the Inbox",
      description: "Queues the URL in the Inbox for review rather than creating a bookmark. Returns the Inbox item's id.",
      body: {
        type: "object",
        required: ["url"],
        additionalProperties: false,
        properties: {
          url: {
            type: "string",
            format: "uri",
            description: "The http(s) URL to save.",
          },
          title: {
            type: "string",
            description: "Optional title. Defaults to the URL.",
          },
        },
      },
    },
    config: {
      docResponses: {
        201: obj("Queued.", {
          id: str("The Inbox (import) item id. Not a bookmark id."),
        }),
        400: badUrl,
        409: alreadySaved,
      },
    },
  }, async (req, reply) => {
    const {
      url, title,
    } = req.body as { url: string;
      title?: string; };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }
    const item = await quickSaveToInbox(url, title?.trim() || url);
    if (!item) {
      throw new AppError("This URL is already saved.", "conflict", 409);
    }
    return reply.code(201).send(item);
  });

  // Direct-add endpoint for the browser extension's "Add as bookmark" button/context-menu and the
  // PWA share target when "shared links skip the inbox" is on: bypasses the Inbox and creates a full
  // bookmark, applying the same autofill/defaults/image-capture Inbox approval does.
  app.post("/api/bookmarks/quick-add", {
    schema: {
      tags: ["bookmarks"],
      summary: "Add a bookmark from just a URL",
      description: "Creates the bookmark straight away, applying autofill rules, category/tag defaults and image capture like an approved Inbox item. Use `POST /api/bookmarks` to set fields yourself.",
      body: {
        type: "object",
        required: ["url"],
        additionalProperties: false,
        properties: {
          url: {
            type: "string",
            format: "uri",
            description: "The http(s) URL to save.",
          },
          title: {
            type: "string",
            description: "Optional title. Defaults to the URL.",
          },
        },
      },
    },
    config: {
      docResponses: {
        201: obj("Created.", {
          id: str("The new bookmark id."),
        }),
        400: badUrl,
        409: alreadySaved,
      },
    },
  }, async (req, reply) => {
    const {
      url, title,
    } = req.body as { url: string;
      title?: string; };
    if (!isValidUrl(url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }
    const bookmark = await quickAddBookmarkDirect(url, title?.trim() || url);
    if (!bookmark) {
      throw new AppError("This URL is already saved.", "conflict", 409);
    }
    return reply.code(201).send(bookmark);
  });

  app.get("/api/bookmarks/:id", {
    schema: {
      tags: ["bookmarks"],
      summary: "One bookmark, fully hydrated",
      description: "Read-only. For reading progress prefer GET /api/bookmarks/{id}/reading, which is compact.",
      params: bookmarkParams,
    },
    config: getBookmarkDocs,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const bookmark = await getBookmark(id);
    if (!bookmark) throw new NotFoundError("Bookmark");
    return bookmark;
  });

  app.post("/api/bookmarks", {
    schema: {
      tags: ["bookmarks"],
      summary: "Create a bookmark",
      description: "Creates a bookmark with the fields given. Doesn't check for duplicates: call `GET /api/bookmarks/url-check` first. `title` is required; `categoryId` defaults to the Default category.",
      body: describeFrom(createBookmarkBody, "CreateBookmarkInput", {
        ...bookmarkFieldDocs,
        title: "Display title. Required.",
      }),
    },
    config: {
      docResponses: {
        201: typeRef("Bookmark", "Created. The new, hydrated bookmark."),
        400: errorResponse("Schema validation failed, or `url`/`secondaryUrl` isn't an http(s) URL (code `validation`)."),
      },
    },
  }, async (req, reply) => {
    const input = req.body as CreateBookmarkInput;
    if (input.url != null && !isValidUrl(input.url)) {
      throw new ValidationError("url must be a valid http(s) URL");
    }
    if (input.secondaryUrl != null && input.secondaryUrl !== "" && !isValidUrl(input.secondaryUrl)) {
      throw new ValidationError("secondaryUrl must be a valid http(s) URL");
    }
    const bookmark = await createBookmark(input);
    return reply.code(201).send(bookmark);
  });

  app.patch(
    "/api/bookmarks/:id",
    {
      schema: {
        tags: ["bookmarks"],
        summary: "Update a bookmark (WARNING: each *Values array you send replaces all values of that type)",
        description: WHOLE_PATCH_DESCRIPTION,
        params: bookmarkParams,
        body: describeFrom(updateBookmarkBody, "CreateBookmarkInput", {
          ...bookmarkFieldDocs,
          title: "New display title.",
        }),
      },
      config: patchBookmarkDocs,
    },
    async (req, reply) => {
      const {
        id,
      } = req.params as { id: string };
      const input = req.body as UpdateBookmarkInput;
      if (input.url != null && !isValidUrl(input.url)) {
        throw new ValidationError("url must be a valid http(s) URL");
      }
      if (input.secondaryUrl != null && input.secondaryUrl !== "" && !isValidUrl(input.secondaryUrl)) {
        throw new ValidationError("secondaryUrl must be a valid http(s) URL");
      }
      const bookmark = await updateBookmark(id, input);
      if (!bookmark) throw new NotFoundError("Bookmark");
      return bookmark;
    },
  );

  app.delete("/api/bookmarks/:id", {
    schema: {
      tags: ["bookmarks"],
      summary: "Delete a bookmark",
      description: "Deletes the bookmark with its values, images and relationships.",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        204: noContent("Deleted. No body."),
        400: invalidId,
        404: notFound("Bookmark"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteBookmark(id);
    if (!deleted) throw new NotFoundError("Bookmark");
    return reply.code(204).send();
  });
}

/** Bookmark relationship edges and the image download endpoint. */
function registerBookmarkRelationshipRoutes(app: FastifyInstance): void {
  // Replace the full set of typed relationships for a bookmark (edges to other bookmarks).
  app.put("/api/bookmarks/:id/relationships", {
    schema: {
      tags: ["bookmarks"],
      summary: "Replace a bookmark's relationships",
      description: "Sets the full list of typed links from this bookmark to others, and returns the bookmark. An empty list removes them all.",
      params: bookmarkParams,
      body: {
        type: "object",
        required: ["relationships"],
        additionalProperties: false,
        properties: {
          relationships: {
            type: "array",
            description: "Every relationship the bookmark should have: the other `bookmarkId`, a `relationshipTypeId` "
              + "(from `/api/relationship-types`), an optional `label`, and for directional types `direction` "
              + "(the other bookmark's role, default `child`). Replaces the whole set, in both directions. "
              + "Self-links and unknown types are ignored.",
            items: {
              type: "object",
              required: ["bookmarkId", "relationshipTypeId"],
              additionalProperties: false,
              properties: {
                bookmarkId: {
                  type: "string",
                  format: "uuid",
                },
                relationshipTypeId: {
                  type: "string",
                  format: "uuid",
                },
                label: {
                  type: "string",
                  nullable: true,
                },
                direction: {
                  type: "string",
                  enum: ["parent", "child"],
                },
              },
            },
          },
        },
      } as const,
    },
    config: {
      docResponses: {
        200: typeRef("Bookmark", "The bookmark, with its relationships after the change."),
        400: validationError,
        404: notFound("Bookmark"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const input = req.body as UpdateBookmarkRelationshipsInput;
    const existing = await getBookmark(id);
    if (!existing) {
      throw new NotFoundError("Bookmark");
    }
    await updateBookmarkRelationships(id, input);
    return getBookmark(id);
  });

  // Serve a bookmark's image bytes by streaming them from object storage. The URL carries a `?v=`
  // version param, so it's safe to cache immutably — a replaced image gets a new URL.
  app.get("/api/bookmarks/:id/image", {
    schema: {
      tags: ["images"],
      summary: "Get a bookmark's main image",
      description: "Streams the main image bytes. Image URLs on a bookmark already point here.",
      params: bookmarkParams,
    },
    config: serveDocs("image"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const row = await getBookmarkImageRow(id);
    if (!row) {
      throw new NotFoundError("Image", "No image");
    }
    const object = await getObjectStream(row.objectKey);
    if (!object) {
      throw new NotFoundError("Image", "No image");
    }
    return sendImageBytes(reply, row.contentType, object.body);
  });

  // Serve one specific image of a bookmark by id. Same immutable `?v=` caching as `/image`.
  app.get("/api/bookmarks/:id/images/:imageId", {
    schema: {
      tags: ["images"],
      summary: "Get one of a bookmark's images",
      params: bookmarkImageParams,
    },
    config: serveDocs("image"),
  }, async (req, reply) => {
    const {
      id, imageId,
    } = req.params as { id: string;
      imageId: string; };
    const row = await getBookmarkImageRowById(id, imageId);
    if (!row) {
      throw new NotFoundError("Image", "No image");
    }
    const object = await getObjectStream(row.objectKey);
    if (!object) {
      throw new NotFoundError("Image", "No image");
    }
    return sendImageBytes(reply, row.contentType, object.body);
  });

  // Serve a bookmark's screenshot bytes from object storage.
  app.get("/api/bookmarks/:id/screenshot", {
    schema: {
      tags: ["images"],
      summary: "Get a bookmark's screenshot",
      params: bookmarkParams,
    },
    config: serveDocs("screenshot"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const row = await getBookmarkScreenshotRow(id);
    if (!row) throw new NotFoundError("Screenshot", "No screenshot");
    const object = await getObjectStream(row.objectKey);
    if (!object) throw new NotFoundError("Screenshot", "No screenshot");
    reply.header("Content-Type", row.contentType);
    reply.header("Cache-Control", "public, max-age=31536000, immutable");
    return reply.send(object.body);
  });

  // Serve a bookmark's archived reel video. Honors HTTP Range requests (206) so `<video>` seeking
  // works; the `?v=` version param makes the bytes safe to cache immutably.
  app.get("/api/bookmarks/:id/reel-archive", {
    schema: {
      tags: ["images"],
      summary: "Get a bookmark's archived reel video",
      description: "Streams the video. Supports HTTP `Range` requests (206 Partial Content) for seeking.",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        ...serveDocs("reel video").docResponses,
        206: {
          description: "The requested byte range, with `Content-Range`.",
          type: "string",
          format: "binary",
        },
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const row = await getBookmarkReelArchiveRow(id);
    if (!row) throw new NotFoundError("Reel archive", "No reel archive");

    reply.header("Content-Type", row.contentType);
    reply.header("Cache-Control", "public, max-age=31536000, immutable");
    reply.header("Accept-Ranges", "bytes");

    const range = req.headers.range;
    if (range) {
      const partial = await getObjectRange(row.objectKey, range);
      if (!partial) throw new NotFoundError("Reel archive", "No reel archive");
      if (partial.contentRange) reply.header("Content-Range", partial.contentRange);
      if (partial.contentLength !== undefined) reply.header("Content-Length", partial.contentLength);
      return reply.code(206).send(partial.body);
    }

    const object = await getObjectStream(row.objectKey);
    if (!object) throw new NotFoundError("Reel archive", "No reel archive");
    if (object.contentLength !== undefined) reply.header("Content-Length", object.contentLength);
    return reply.send(object.body);
  });
}

/** CRUD routes for bookmarks, mounted under `/api/bookmarks`. */
/**
 * OpenAPI warning on the whole-bookmark PATCH. External LLM agents read `/docs`; this is the one route
 * that silently destroys data when used for a "small" reading-progress update.
 */
const WHOLE_PATCH_DESCRIPTION = [
  "**Not a partial update for property values. Agents: do not use this route to record reading progress.**",
  "",
  "For `sectionsValues`, `progressValues`, `choicesValues` (and every other `*Values` array), sending the array "
  + "**deletes all of the bookmark's values of that type and inserts only what you sent**. Sending one sections "
  + "property's entries wipes every other sections property on the bookmark; sending one progress value wipes the "
  + "others. Fields you leave out of the body are kept; arrays you include are replaced whole.",
  "",
  "There is no merge path, and a malformed or duplicated entry (e.g. the same `propertyId` twice) fails the insert "
  + "as a **500**, not a 400.",
  "",
  "Use the focused endpoints instead. Each writes only the value it names and is safe to repeat:",
  "- `GET /api/bookmarks/{id}/reading`: sections, next unread, progress, Content Status (read this first)",
  "- `PATCH /api/bookmarks/{id}/sections/{sectionId}` and `PATCH /api/bookmarks/{id}/sections`: mark sections",
  "- `PUT /api/bookmarks/{id}/progress/{property}`: set one progress value",
  "- `PUT /api/bookmarks/{id}/choices/{property}`: set one choices value (e.g. `content-status`)",
  "",
  "If you must use this route, read the bookmark first and send the complete, modified arrays.",
].join("\n");

export async function bookmarkRoutes(app: FastifyInstance): Promise<void> {
  registerBookmarkQueryRoutes(app);
  registerBookmarkBulkRoutes(app);
  registerBookmarkCrudRoutes(app);
  registerBookmarkImageRoutes(app);
  registerBookmarkRelationshipRoutes(app);
  registerBookmarkPropertyFileRoutes(app);
  registerBookmarkValueRoutes(app);
}
