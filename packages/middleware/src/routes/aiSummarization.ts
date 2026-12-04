import type { AiSummaryApplyInput } from "@eesimple/types";
import type { FastifyInstance } from "fastify";
import { applyAiSummaries, getAiSummaryQueueBookmarks, markAiQueueSummarized } from "@/services/aiSummarization";
import { describeProps, listOf, num, obj, typeRef, validationError } from "@/routes/docResponses";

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
        required: ["id", "summary"],
        properties: {
          id: {
            type: "string",
          },
          summary: {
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

export async function aiSummarizationRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/ai-summarization/queue", {
    schema: {
      tags: ["ai-summarization"],
      summary: "List the AI summary queue",
      description: "Every bookmark whose Content Status is \"AI Summary Queue\": just id, URL and title, to build a summarization prompt from.",
    },
    config: {
      docResponses: {
        200: listOf("AiSummaryQueueItem", "Every queued bookmark."),
      },
    },
  }, async () => getAiSummaryQueueBookmarks());

  app.post("/api/ai-summarization/mark-summarized", {
    schema: {
      tags: ["ai-summarization"],
      summary: "Mark the whole queue summarized",
      description: "Moves every bookmark in the AI Summary Queue to \"Summarized by AI\" without changing its description. Use `/apply` instead to write summaries.",
    },
    config: {
      docResponses: {
        200: obj("How many bookmarks moved.", {
          count: num("Bookmarks moved out of the queue."),
        }),
      },
    },
  }, async () => markAiQueueSummarized());

  app.post("/api/ai-summarization/apply", {
    schema: {
      tags: ["ai-summarization"],
      summary: "Apply AI summaries",
      description: "For each item: overwrites the bookmark's description with `summary`, sets its Content Status to \"Summarized by AI\", and adds the `tags` by name (creating any that don't exist; existing tags are never removed). Ids matching no bookmark are reported in `notFound`, not rejected.",
      body: describeProps(applyBody, {
        items: "One entry per bookmark: its `id` (from the queue), the `summary` that replaces its description, and optional tag names to add.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("AiSummaryApplyResult"),
        400: validationError,
      },
    },
  }, async req => applyAiSummaries(req.body as AiSummaryApplyInput));
}
