import type { AiAutotagApplyInput } from "@eesimple/types";
import type { FastifyInstance } from "fastify";
import { applyAiTags, getUntaggedBookmarks } from "@/services/aiAutotag";
import { describeProps, listOf, typeRef, validationError } from "@/routes/docResponses";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 200;

const untaggedQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    limit: {
      type: "integer",
      minimum: 1,
      maximum: MAX_LIMIT,
    },
  },
} as const;

const applyBody = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "tags"],
        properties: {
          id: {
            type: "string",
          },
          tags: {
            type: "array",
            items: {
              type: "string",
            },
          },
        },
      },
    },
  },
} as const;

export async function aiAutotagRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/ai-autotag/untagged", {
    schema: {
      tags: ["ai-autotag"],
      summary: "List untagged bookmarks",
      description: "The newest bookmarks with no tags at all: id, URL and title, to build an auto-tag prompt from.",
      querystring: describeProps(untaggedQuery, {
        limit: "How many bookmarks to return, newest first. Default 10, max 200.",
      }),
    },
    config: {
      docResponses: {
        200: listOf("AiUntaggedBookmark", "Newest first, up to `limit`."),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      limit,
    } = req.query as { limit?: number };
    return getUntaggedBookmarks(limit ?? DEFAULT_LIMIT);
  });

  app.post("/api/ai-autotag/apply", {
    schema: {
      tags: ["ai-autotag"],
      summary: "Apply AI tags",
      description: "Adds each item's tags to its bookmark by name, creating any tag that doesn't exist. Existing tags are never removed. Ids matching no bookmark are reported in `notFound`, not rejected.",
      body: describeProps(applyBody, {
        items: "One entry per bookmark: its `id` and the tag names to add.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("AiAutotagApplyResult"),
        400: validationError,
      },
    },
  }, async req => applyAiTags(req.body as AiAutotagApplyInput));
}
