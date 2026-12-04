import type { FastifyInstance } from "fastify";
import type {
  BlockImportItemInput,
  InboxPreFillDefaults,
  IngestPasteInput,
  IngestUrlInput,
  IssueBookmarksInput,
  MymindImportCard,
  MymindImportInput,
  MymindImportOptions,
  UpdateImportItemInput,
} from "@eesimple/types";
import { IMPORT_BLACKLIST_KINDS, MYMIND_IMPORT_MAX_BATCH } from "@eesimple/types";
import { isPublicHttpUrl } from "@/services/metadata";
import {
  approveImport,
  approveImportItem,
  blockImportItem,
  contentFromUpload,
  deleteAddedItems,
  deleteBlockedItems,
  deleteImport,
  deleteRejectedItems,
  getImport,
  listActiveImports,
  listImports,
  listInboxItems,
  purgeProcessedItems,
  queueImport,
  recheckImportItemUrl,
  recheckPendingItemsAgainstBlacklist,
  rejectImportItem,
  rejectPendingItems,
  setIssueBookmarks,
  unrejectImportItem,
  updateImportItem,
} from "@/services/imports";
import { importMymindCards } from "@/services/mymindImport";
import { isValidUrl } from "@/utils/url";
import {
  AppError,
  ImageTooLargeError,
  NoFileUploadedError,
  NotFoundError,
  ValidationError,
} from "@/utils/errors";
import { bool, describeFrom, describeProps, errorResponse, invalidId, listOf, noContent, notFound, nullableStr, obj, typeRef, validationError } from "@/routes/docResponses";

const importParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const itemParams = {
  type: "object",
  required: ["itemId"],
  properties: {
    itemId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const newsletterIdProp = {
  type: ["string", "null"],
  format: "uuid",
} as const;

const pasteBody = {
  type: "object",
  required: ["content"],
  additionalProperties: false,
  properties: {
    content: {
      type: "string",
      minLength: 1,
    },
    kind: {
      type: "string",
      enum: ["html", "text", "auto"],
    },
    title: {
      type: "string",
    },
    newsletterId: newsletterIdProp,
    defaultCategoryId: {
      type: ["string", "null"],
    },
  },
} as const;

const urlBody = {
  type: "object",
  required: ["url"],
  additionalProperties: false,
  properties: {
    url: {
      type: "string",
      format: "uri",
    },
    newsletterId: newsletterIdProp,
    defaultCategoryId: {
      type: ["string", "null"],
    },
  },
} as const;

const uploadQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    newsletterId: {
      type: "string",
      format: "uuid",
    },
    defaultCategoryId: {
      type: "string",
    },
  },
} as const;

const issueBookmarksBody = {
  type: "object",
  required: ["bookmarkIds"],
  additionalProperties: false,
  properties: {
    bookmarkIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
  },
} as const;

const updateItemBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    url: {
      type: "string",
      format: "uri",
    },
    title: {
      type: ["string", "null"],
    },
    description: {
      type: ["string", "null"],
    },
    categoryId: {
      type: ["string", "null"],
    },
    status: {
      type: "string",
      enum: ["pending", "rejected"],
    },
  },
} as const;

const blockItemBody = {
  type: "object",
  required: ["kind", "value"],
  additionalProperties: false,
  properties: {
    kind: {
      type: "string",
      enum: [...IMPORT_BLACKLIST_KINDS],
    },
    value: {
      type: "string",
      minLength: 1,
    },
  },
} as const;

const nullableString = {
  type: ["string", "null"],
} as const;

// Every field of `MymindImportCard` / `MymindImportOptions` must be listed: these bodies are
// `additionalProperties: false`, so AJV's `removeAdditional` would silently strip an undeclared one.
// The `satisfies` clauses make a field added to either type fail `tsc` until it's declared here.
const mymindCardProperties = {
  mymindIds: {
    type: "array",
    items: {
      type: "string",
    },
  },
  type: {
    type: "string",
  },
  title: {
    type: "string",
    minLength: 1,
  },
  url: nullableString,
  description: nullableString,
  tags: {
    type: "array",
    items: {
      type: "string",
      minLength: 1,
    },
  },
  createdAt: nullableString,
} as const satisfies Record<keyof MymindImportCard, unknown>;

const mymindOptionsProperties = {
  nestPrefixedTags: {
    type: "boolean",
  },
  applyAutofill: {
    type: "boolean",
  },
  keepCreatedDate: {
    type: "boolean",
  },
  matchMediaTypes: {
    type: "boolean",
  },
  categoryId: {
    type: ["string", "null"],
    format: "uuid",
  },
} as const satisfies Record<keyof MymindImportOptions, unknown>;

const mymindCardBase = {
  type: "object",
  required: Object.keys(mymindCardProperties),
  additionalProperties: false,
  properties: mymindCardProperties,
};

const mymindOptionsBase = {
  type: "object",
  required: Object.keys(mymindOptionsProperties),
  additionalProperties: false,
  properties: mymindOptionsProperties,
};

// Described from the wire types' JSDoc (validation is unchanged: `describeFrom` only adds descriptions).
const mymindCardSchema = describeFrom(mymindCardBase, "MymindImportCard");
const mymindOptionsSchema = describeFrom(mymindOptionsBase, "MymindImportOptions");

const mymindImportBody = {
  type: "object",
  required: ["cards", "options"],
  additionalProperties: false,
  properties: {
    cards: {
      type: "array",
      maxItems: MYMIND_IMPORT_MAX_BATCH,
      items: mymindCardSchema,
    },
    options: mymindOptionsSchema,
  },
} as const;

/** Imports: content ingest (paste / fetch-URL / upload) plus the Inbox review-queue CRUD. */
export async function importRoutes(app: FastifyInstance): Promise<void> {
  // Paste HTML or plain text and extract candidate links.
  app.post("/api/imports/ingest/paste", {
    schema: {
      tags: ["imports"],
      summary: "Import links from pasted text",
      description: "Extracts candidate links from pasted HTML or plain text into a new import. Its items land in the Inbox as `pending`; nothing becomes a bookmark until approved. Returns the queued import at once; extraction runs in the background (poll `GET /api/imports/active`).",
      body: describeProps(pasteBody, {
        content: "The pasted HTML or text.",
        kind: "How to read `content`. `auto` (default) detects HTML.",
        title: "Label for the import.",
        newsletterId: "Newsletter (publication) the import belongs to.",
        defaultCategoryId: "Category given to every link approved from this import (an item's own category wins).",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("Import", "The queued import."),
        400: validationError,
      },
    },
  }, async (req) => {
    const body = req.body as IngestPasteInput;
    return queueImport({
      source: "paste",
      content: body.content,
      kind: body.kind ?? "auto",
      title: body.title ?? null,
      newsletterId: body.newsletterId ?? null,
      defaultCategoryId: body.defaultCategoryId ?? null,
    });
  });

  // Queue a public webpage (article or "view in browser" newsletter): the page is fetched and its
  // article links extracted by the background worker, so this returns the queued import immediately.
  app.post("/api/imports/ingest/url", {
    schema: {
      tags: ["imports"],
      summary: "Import links from a web page",
      description: "Queues a public web page (an article, a newsletter's \"view in browser\" page). A background worker fetches it and extracts its links into the Inbox. Returns the queued import at once.",
      body: describeProps(urlBody, {
        url: "Public http(s) page to fetch.",
        newsletterId: "Newsletter (publication) the import belongs to.",
        defaultCategoryId: "Category given to every link approved from this import (an item's own category wins).",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("Import", "The queued import."),
        400: errorResponse("Schema validation failed, or `url` is not a public http(s) URL (code `validation`)."),
      },
    },
  }, async (req) => {
    const body = req.body as IngestUrlInput;
    if (!isValidUrl(body.url) || !isPublicHttpUrl(body.url)) {
      throw new ValidationError("url must be a valid public http(s) URL");
    }
    return queueImport({
      source: "url",
      content: "",
      // The worker fetches this page off the request path.
      fetchUrl: body.url,
      kind: "html",
      // Refined to the page's own title once fetched; falls back to the URL.
      titleFallback: body.url,
      sourceUrl: body.url,
      newsletterId: body.newsletterId ?? null,
      defaultCategoryId: body.defaultCategoryId ?? null,
    });
  });

  // Upload a saved newsletter (.eml / .html / .txt) and extract its candidate links.
  app.post("/api/imports/ingest/upload", {
    schema: {
      tags: ["imports"],
      summary: "Import links from an uploaded newsletter file",
      description: "Multipart upload of one `.eml`, `.html` or `.txt` file. Its links are extracted into the Inbox. An `.eml` Subject becomes the import's title.",
      consumes: ["multipart/form-data"],
      querystring: describeProps(uploadQuery, {
        newsletterId: "Newsletter (publication) the import belongs to.",
        defaultCategoryId: "Category given to every link approved from this import.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("Import", "The queued import."),
        400: errorResponse("No file in the request (code `validation`)."),
        413: errorResponse("The file is too large."),
        415: errorResponse("Not an `.eml`, `.html` or `.txt` file (code `validation`)."),
      },
    },
  }, async (req) => {
    const {
      newsletterId, defaultCategoryId,
    } = req.query as { newsletterId?: string;
      defaultCategoryId?: string; };
    let filename: string;
    let bytes: Buffer;
    try {
      const file = await req.file();
      if (!file) throw new NoFileUploadedError();
      filename = file.filename;
      bytes = await file.toBuffer();
    }
    catch (err) {
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw new ImageTooLargeError("File is too large");
      }
      throw err;
    }
    const parsed = contentFromUpload(filename, bytes);
    if (!parsed) {
      throw new AppError("Unsupported file — upload an .eml, .html, or .txt file", "validation", 415);
    }
    return queueImport({
      source: "upload",
      content: parsed.content,
      kind: parsed.kind,
      // The `.eml` Subject (or a parsed HTML title) wins; fall back to the filename.
      title: parsed.title,
      titleFallback: filename,
      newsletterId: newsletterId ?? null,
      defaultCategoryId: defaultCategoryId ?? null,
    });
  });

  // Import a batch of cards parsed from a mymind `cards.csv` export straight into bookmarks.
  app.post("/api/imports/mymind", {
    schema: {
      tags: ["imports"],
      summary: "Import mymind cards as bookmarks",
      description: "Creates bookmarks straight from cards parsed out of a mymind `cards.csv` export, skipping the Inbox. Send at most 50 cards per call. A card whose URL is already bookmarked is reported as a duplicate, not created.",
      body: describeProps(mymindImportBody, {
        cards: "At most 50 cards, as parsed from `cards.csv`.",
        options: "How the cards become bookmarks.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("MymindImportResult", "One result per card, in request order, plus how many tags were created."),
        400: validationError,
      },
    },
  }, req => importMymindCards(req.body as MymindImportInput));

  // List all imports with per-status counts.
  app.get("/api/imports", {
    schema: {
      tags: ["imports"],
      summary: "List imports",
      description: "Every import with per-status counts of its items (no items).",
    },
    config: {
      docResponses: {
        200: listOf("ImportSummary", "Every import."),
      },
    },
  }, () => listImports());

  // List the imports currently in flight (queued/processing) with live progress — polled by the
  // header progress indicator.
  app.get("/api/imports/active", {
    schema: {
      tags: ["imports"],
      summary: "List imports in progress",
      description: "Imports still queued or processing, with live progress. Poll this after an ingest until the import drops out.",
    },
    config: {
      docResponses: {
        200: listOf("ActiveImport", "Imports not yet finished."),
      },
    },
  }, () => listActiveImports());

  // List every import item across all imports (the Inbox), newest first.
  app.get("/api/imports/items", {
    schema: {
      tags: ["imports"],
      summary: "List Inbox items",
      description: "Every candidate link across all imports, newest first, whatever its status.",
    },
    config: {
      docResponses: {
        200: listOf("InboxItem", "Every import item."),
      },
    },
  }, () => listInboxItems());

  // Edit a staged candidate before approval.
  app.patch("/api/imports/items/:itemId", {
    schema: {
      tags: ["imports"],
      summary: "Edit an Inbox item",
      description: "Partial update of a staged candidate before approval. `status` can only move between `pending` and `rejected` here; use the approve and block routes for the rest.",
      params: itemParams,
      body: describeProps(updateItemBody, {
        url: "Replace the candidate's URL.",
        title: "Title the bookmark will get.",
        description: "Description the bookmark will get.",
        categoryId: "Category the bookmark will get; overrides the import's default.",
        status: "`pending` or `rejected` only.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("ImportItem", "The item after the change."),
        400: validationError,
        404: notFound("Item"),
      },
    },
  }, async (req) => {
    const {
      itemId,
    } = req.params as { itemId: string };
    const updated = await updateImportItem(itemId, req.body as UpdateImportItemInput);
    if (!updated) throw new NotFoundError("Item");
    return updated;
  });

  // Approve one candidate → create a bookmark (and flag the item for deletion).
  app.post("/api/imports/items/:itemId/approve", {
    schema: {
      tags: ["imports"],
      summary: "Approve an Inbox item",
      description: "Creates a bookmark from the item (with `preFill` applied on top of the import's defaults and autofill) and marks the item approved. Always 200: read `status`. `skipped` covers an unknown id or an item already approved; `duplicate` means the URL is already bookmarked.",
      params: itemParams,
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          preFill: {
            type: "object",
            description: "Values for the new bookmark, layered over the import's default category and the autofill rules. Optional; the body may be empty.",
            additionalProperties: false,
            properties: {
              categoryId: {
                type: ["string", "null"],
              },
              tagIds: {
                type: "array",
                items: {
                  type: "string",
                },
              },
              locationIds: {
                type: "array",
                items: {
                  type: "string",
                },
              },
              mediaTypeId: {
                type: ["string", "null"],
              },
              personIds: {
                type: "array",
                items: {
                  type: "string",
                },
              },
              numberValues: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    propertyId: {
                      type: "string",
                    },
                    value: {
                      type: "number",
                    },
                  },
                },
              },
              booleanValues: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    propertyId: {
                      type: "string",
                    },
                    value: {
                      type: "boolean",
                    },
                  },
                },
              },
              dateTimeValues: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    propertyId: {
                      type: "string",
                    },
                    value: {
                      type: "string",
                    },
                  },
                },
              },
              choicesValues: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    propertyId: {
                      type: "string",
                    },
                    values: {
                      type: "array",
                      items: {
                        type: "string",
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    config: {
      docResponses: {
        200: typeRef("ImportApproveResult"),
        400: invalidId,
      },
    },
  }, async (req) => {
    const {
      itemId,
    } = req.params as { itemId: string };
    const {
      preFill,
    } = (req.body ?? {}) as { preFill?: InboxPreFillDefaults };
    return approveImportItem(itemId, preFill);
  });

  // Reject one candidate.
  app.post("/api/imports/items/:itemId/reject", {
    schema: {
      tags: ["imports"],
      summary: "Reject an Inbox item",
      description: "Marks the item rejected. It stays in the Inbox until rejected items are cleared.",
      params: itemParams,
    },
    config: {
      docResponses: {
        204: noContent(),
        400: invalidId,
        404: notFound("Item"),
      },
    },
  }, async (req, reply) => {
    const {
      itemId,
    } = req.params as { itemId: string };
    const ok = await rejectImportItem(itemId);
    if (!ok) throw new NotFoundError("Item");
    return reply.code(204).send();
  });

  // Unreject one candidate → restore it to pending for re-review.
  app.post("/api/imports/items/:itemId/unreject", {
    schema: {
      tags: ["imports"],
      summary: "Restore a rejected Inbox item",
      description: "Moves a rejected item back to `pending`.",
      params: itemParams,
    },
    config: {
      docResponses: {
        204: noContent(),
        400: invalidId,
        404: notFound("Item"),
      },
    },
  }, async (req, reply) => {
    const {
      itemId,
    } = req.params as { itemId: string };
    const ok = await unrejectImportItem(itemId);
    if (!ok) throw new NotFoundError("Item");
    return reply.code(204).send();
  });

  // Block one candidate → add its URL to the Imports Blacklist and mark it blocked.
  app.post("/api/imports/items/:itemId/block", {
    schema: {
      tags: ["imports"],
      summary: "Block an Inbox item",
      description: "Adds a rule to the import blacklist (`GET /api/app-settings/import-blacklist`) and marks the item blocked. Future imports skip matching URLs.",
      params: itemParams,
      body: describeProps(blockItemBody, {
        kind: "What the rule matches: the exact URL, the whole domain, or a path prefix.",
        value: "The URL, domain or prefix to block. Normalized on save.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("ImportItem", "The item, now blocked."),
        400: validationError,
        404: notFound("Item"),
      },
    },
  }, async (req) => {
    const {
      itemId,
    } = req.params as { itemId: string };
    const updated = await blockImportItem(itemId, req.body as BlockImportItemInput);
    if (!updated) throw new NotFoundError("Item");
    return updated;
  });

  // Reject every pending candidate across all imports (the Inbox "reject all pending" action).
  app.post("/api/imports/items/pending/reject", {
    schema: {
      tags: ["imports"],
      summary: "Reject every pending Inbox item",
      description: "Moves every `pending` item, across all imports, to `rejected`.",
    },
    config: {
      docResponses: {
        200: typeRef("RejectPendingItemsResult"),
      },
    },
  }, () => rejectPendingItems());

  // Re-check every pending candidate against the current blacklist, blocking the matches.
  app.post("/api/imports/items/pending/recheck", {
    schema: {
      tags: ["imports"],
      summary: "Re-check pending items against the blacklist",
      description: "Re-runs the import blacklist and the import rules over every `pending` item. Matches are blocked, rejected, or approved (which creates the bookmark), as the rule says.",
    },
    config: {
      docResponses: {
        200: typeRef("RecheckPendingItemsResult"),
      },
    },
  }, () => recheckPendingItemsAgainstBlacklist());

  // Delete every processed item: marked-for-deletion (approved) + blocked. Keeps the blacklist.
  app.delete("/api/imports/items/processed", {
    schema: {
      tags: ["imports"],
      summary: "Clear approved and blocked items",
      description: "Deletes every approved and blocked item. Bookmarks and the blacklist are kept.",
    },
    config: {
      docResponses: {
        200: typeRef("PurgeImportItemsResult", "How many processed items were deleted."),
      },
    },
  }, () => purgeProcessedItems());

  // Delete every rejected candidate across all imports (the Inbox "delete all rejected" action).
  app.delete("/api/imports/items/rejected", {
    schema: {
      tags: ["imports"],
      summary: "Clear rejected items",
      description: "Deletes every rejected item across all imports.",
    },
    config: {
      docResponses: {
        200: typeRef("PurgeImportItemsResult", "How many rejected items were deleted."),
      },
    },
  }, () => deleteRejectedItems());

  // Delete every approved (marked-for-deletion) item. Keeps blocked items and the blacklist.
  app.delete("/api/imports/items/added", {
    schema: {
      tags: ["imports"],
      summary: "Clear approved items",
      description: "Deletes every approved item. The bookmarks it created are kept, and blocked items stay.",
    },
    config: {
      docResponses: {
        200: typeRef("PurgeImportItemsResult", "How many approved items were deleted."),
      },
    },
  }, () => deleteAddedItems());

  // Delete every blocked item. The Imports Blacklist is intentionally left untouched.
  app.delete("/api/imports/items/blocked", {
    schema: {
      tags: ["imports"],
      summary: "Clear blocked items",
      description: "Deletes every blocked item. The blacklist rules are kept, so the URLs stay blocked.",
    },
    config: {
      docResponses: {
        200: typeRef("PurgeImportItemsResult", "How many blocked items were deleted."),
      },
    },
  }, () => deleteBlockedItems());

  // Re-run redirect unwrap for a single item's rawUrl (retry after a network hiccup at ingest time).
  app.post("/api/imports/items/:itemId/recheck-url", {
    schema: {
      tags: ["imports"],
      summary: "Re-resolve an Inbox item's URL",
      description: "Follows the item's raw URL through redirects and tracking wrappers again, e.g. after a network error at import time.",
      params: itemParams,
    },
    config: {
      docResponses: {
        200: obj("The re-resolved URL.", {
          url: nullableStr("The resolved URL, or null when it still can't be resolved."),
          updated: bool("Whether the item's URL changed."),
        }),
        400: invalidId,
        404: notFound("Item"),
      },
    },
  }, async (req) => {
    const {
      itemId,
    } = req.params as { itemId: string };
    const result = await recheckImportItemUrl(itemId);
    if (result === null) throw new NotFoundError("Item");
    return result;
  });

  // Approve every pending candidate in an import.
  app.post("/api/imports/:id/approve", {
    schema: {
      tags: ["imports"],
      summary: "Approve every pending item in an import",
      description: "Approves each `pending` item of the import in turn. One failure never stops the batch: read each result's `status`.",
      params: importParams,
    },
    config: {
      docResponses: {
        200: listOf("ImportApproveResult", "One result per pending item."),
        400: invalidId,
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    return approveImport(id);
  });

  // Manually associate bookmarks with an import.
  app.post("/api/imports/:id/bookmarks", {
    schema: {
      tags: ["imports"],
      summary: "Link bookmarks to an import",
      description: "Points each bookmark at this import and its newsletter. A bookmark belongs to one import at a time, so this replaces any earlier link.",
      params: importParams,
      body: describeProps(issueBookmarksBody, {
        bookmarkIds: "Bookmark ids to link or unlink.",
      }),
    },
    config: {
      docResponses: {
        204: noContent(),
        400: validationError,
        404: notFound("Import"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!(await getImport(id))) throw new NotFoundError("Import");
    await setIssueBookmarks(id, (req.body as IssueBookmarksInput).bookmarkIds, "add");
    return reply.code(204).send();
  });

  // Disassociate bookmarks from an import.
  app.delete("/api/imports/:id/bookmarks", {
    schema: {
      tags: ["imports"],
      summary: "Unlink bookmarks from an import",
      description: "Clears the import and newsletter from each bookmark that currently points at this import. The bookmarks themselves are kept.",
      params: importParams,
      body: describeProps(issueBookmarksBody, {
        bookmarkIds: "Bookmark ids to link or unlink.",
      }),
    },
    config: {
      docResponses: {
        204: noContent(),
        400: validationError,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    await setIssueBookmarks(id, (req.body as IssueBookmarksInput).bookmarkIds, "remove");
    return reply.code(204).send();
  });

  // Fetch one import with its candidate items.
  app.get("/api/imports/:id", {
    schema: {
      tags: ["imports"],
      summary: "Get an import",
      description: "One import with all of its items.",
      params: importParams,
    },
    config: {
      docResponses: {
        200: typeRef("Import"),
        400: invalidId,
        404: notFound("Import"),
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const found = await getImport(id);
    if (!found) throw new NotFoundError("Import");
    return found;
  });

  // Delete an import and its items.
  app.delete("/api/imports/:id", {
    schema: {
      tags: ["imports"],
      summary: "Delete an import",
      description: "Deletes the import and all of its items. Bookmarks already created from it are kept.",
      params: importParams,
    },
    config: {
      docResponses: {
        204: noContent(),
        400: invalidId,
        404: notFound("Import"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const ok = await deleteImport(id);
    if (!ok) throw new NotFoundError("Import");
    return reply.code(204).send();
  });
}
