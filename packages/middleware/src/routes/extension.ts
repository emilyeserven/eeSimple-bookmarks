import type { FastifyInstance } from "fastify";
import { getExtensionFillContext } from "@/services/extensionFill";
import { ValidationError } from "@/utils/errors";
import { describeProps, errorResponse, typeRef } from "@/routes/docResponses";

const fillContextQuery = {
  type: "object",
  required: ["url"],
  additionalProperties: false,
  properties: {
    url: {
      type: "string",
      minLength: 1,
    },
  },
} as const;

/**
 * Strictly read-only routes backing the browser extension's popup (part of #1239): no writes, no
 * `invalidateBookmarkCache()`, no scan-cache interaction.
 */
export async function extensionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/extension/fill-context", {
    schema: {
      tags: ["extension"],
      summary: "Get the browser extension's fill context for a page",
      description: "Read-only. Says whether the URL is a saved bookmark (`mode: bookmark`, with it), a taxonomy entity's page, waiting in the Inbox, or unknown, plus the website's fill rules when it has any. Backs the extension popup.",
      querystring: describeProps(fillContextQuery, {
        url: "The page URL open in the browser.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("ExtensionFillContext"),
        400: errorResponse("`url` is missing or blank (code `validation`)."),
      },
    },
  }, async (req) => {
    const {
      url,
    } = req.query as { url: string };
    if (!url.trim()) throw new ValidationError("url is required");
    return getExtensionFillContext(url);
  });
}
