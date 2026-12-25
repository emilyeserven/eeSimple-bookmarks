import type { FastifyInstance } from "fastify";
import type { CreateBookCopyInput, KindleSyncInput, UpdateBookCopyInput } from "@eesimple/types";
import { BOOK_COPY_FORMATS } from "@eesimple/types";
import { createBookCopy, deleteBookCopy, listBookCopies, updateBookCopy } from "@/services/bookCopies";
import { KINDLE_SYNC_MAX_BATCH, syncKindleLibrary } from "@/services/kindleSync";
import { NotFoundError } from "@/utils/errors";
import { describeProps, invalidId, listOf, noContent, notFound, typeRef, validationError } from "@/routes/docResponses";

const idParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const nullableText = {
  type: ["string", "null"],
} as const;

const copyProperties = {
  format: {
    type: "string",
    enum: [...BOOK_COPY_FORMATS],
  },
  store: nullableText,
  asin: nullableText,
  isbn: nullableText,
  url: nullableText,
  acquiredAt: nullableText,
  note: nullableText,
} as const;

const copyDescriptions = {
  format: "How the copy is owned: `kindle`, `audible`, `print`, `ebook`, `audiobook` or `other`.",
  store: "Free-text store or source, e.g. `amazon.co.jp`.",
  asin: "Amazon/Audible ASIN.",
  isbn: "ISBN of this edition.",
  url: "Where to open this copy, e.g. the Kindle web-reader link.",
  acquiredAt: "ISO date the copy was acquired.",
  note: "Free-text note.",
};

const createCopyBody = {
  type: "object",
  required: ["format"],
  additionalProperties: false,
  properties: copyProperties,
} as const;

const updateCopyBody = {
  type: "object",
  additionalProperties: false,
  properties: copyProperties,
} as const;

const kindleSyncBody = {
  type: "object",
  required: ["host", "items"],
  additionalProperties: false,
  properties: {
    host: {
      type: "string",
      minLength: 1,
    },
    importId: {
      type: ["string", "null"],
      format: "uuid",
    },
    items: {
      type: "array",
      maxItems: KINDLE_SYNC_MAX_BATCH,
      items: {
        type: "object",
        required: ["asin", "title", "authors"],
        additionalProperties: false,
        properties: {
          asin: {
            type: "string",
            pattern: "^[A-Z0-9]{10}$",
          },
          title: {
            type: "string",
            minLength: 1,
          },
          authors: {
            type: "array",
            items: {
              type: "string",
            },
          },
          coverUrl: nullableText,
        },
      },
    },
  },
} as const;

/**
 * Owned copies of a bookmark's work (`/api/bookmarks/:id/copies`, `/api/book-copies/:id`) and the
 * browser extension's Kindle library sync (`/api/kindle/sync`).
 */
export async function bookCopyRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/bookmarks/:id/copies", {
    schema: {
      tags: ["bookmarks"],
      summary: "List a bookmark's owned copies",
      description: "The Kindle, Audible, print and other copies attached to the bookmark, oldest first. Empty for a bookmark with none or an unknown id.",
      params: idParams,
    },
    config: {
      docResponses: {
        200: listOf("BookCopy", "The bookmark's copies."),
        400: invalidId,
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    return listBookCopies(id);
  });

  app.post("/api/bookmarks/:id/copies", {
    schema: {
      tags: ["bookmarks"],
      summary: "Add an owned copy to a bookmark",
      params: idParams,
      body: describeProps(createCopyBody, copyDescriptions),
    },
    config: {
      docResponses: {
        201: typeRef("BookCopy", "The created copy."),
        400: validationError,
        404: notFound("Bookmark"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const copy = await createBookCopy(id, req.body as CreateBookCopyInput);
    return reply.code(201).send(copy);
  });

  app.patch("/api/book-copies/:id", {
    schema: {
      tags: ["bookmarks"],
      summary: "Update an owned copy",
      description: "Only the fields sent change. A blank string clears a text field.",
      params: idParams,
      body: describeProps(updateCopyBody, copyDescriptions),
    },
    config: {
      docResponses: {
        200: typeRef("BookCopy", "The updated copy."),
        400: validationError,
        404: notFound("Copy"),
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const copy = await updateBookCopy(id, req.body as UpdateBookCopyInput);
    if (!copy) throw new NotFoundError("Copy");
    return copy;
  });

  app.delete("/api/book-copies/:id", {
    schema: {
      tags: ["bookmarks"],
      summary: "Delete an owned copy",
      params: idParams,
    },
    config: {
      docResponses: {
        204: noContent(),
        400: invalidId,
        404: notFound("Copy"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!await deleteBookCopy(id)) throw new NotFoundError("Copy");
    return reply.code(204).send();
  });

  app.post("/api/kindle/sync", {
    schema: {
      tags: ["imports"],
      summary: "Sync one batch of a Kindle library",
      description: "Sent by the browser extension from the signed-in Kindle web reader. A book that already has a Kindle copy is counted as existing; one that matches a saved bookmark (same reader link, or a Book with the same title) gets a Kindle copy attached; the rest are staged in the Inbox under one `kindle` import. Pass the returned `importId` with later batches of the same sync.",
      body: describeProps(kindleSyncBody, {
        host: "The Kindle web-reader host the library was read from, e.g. `read.amazon.co.jp`.",
        importId: "The import an earlier batch of this sync returned.",
        items: `Up to ${KINDLE_SYNC_MAX_BATCH} books: ASIN, title, authors and an optional cover URL.`,
      }),
    },
    config: {
      docResponses: {
        200: typeRef("KindleSyncResult"),
        400: validationError,
        404: notFound("Import"),
      },
    },
  }, async (req) => {
    return syncKindleLibrary(req.body as KindleSyncInput);
  });
}
