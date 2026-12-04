import type { BulkDeleteResult } from "@eesimple/types";
import type { FastifyInstance } from "fastify";

import { bulkDeleteResults, validationError } from "@/routes/docResponses";

const bulkDeleteBody = {
  type: "object",
  required: ["ids"],
  additionalProperties: false,
  properties: {
    ids: {
      type: "array",
      minItems: 1,
      items: {
        type: "string",
        format: "uuid",
      },
      description: "The ids to delete (UUIDs, at least one).",
    },
  },
} as const;

/**
 * Register `POST <basePath>/bulk-delete` for a taxonomy listing. The body is `{ ids: uuid[] }` and the
 * response is the per-item `BulkDeleteResult[]` from the entity's `bulkDelete<Entity>` service, which
 * preserves each entity's built-in guards and cascades. Shared so every listing exposes the endpoint
 * identically rather than re-declaring the schema + handler per route file. `noun` names the entity in
 * the summary when the tag doesn't (taxonomy terms share the `taxonomies` tag).
 */
export function registerBulkDelete(
  app: FastifyInstance,
  basePath: string,
  tag: string,
  bulkDelete: (ids: string[]) => Promise<BulkDeleteResult[]>,
  noun = tag.replace(/-/g, " "),
): void {
  app.post(`${basePath}/bulk-delete`, {
    schema: {
      tags: [tag],
      summary: `Delete several ${noun}`,
      description: "Deletes each id independently with the same guards and cascades as a single delete. "
        + "Built-ins are skipped, unknown ids reported, and one failure doesn't stop the rest.",
      body: bulkDeleteBody,
    },
    config: {
      docResponses: {
        200: bulkDeleteResults,
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ids,
    } = req.body as { ids: string[] };
    return bulkDelete(ids);
  });
}
