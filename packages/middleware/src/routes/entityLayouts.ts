import type { FastifyInstance } from "fastify";
import type { EntityLayout, LayoutableEntityKind } from "@eesimple/types";
import { isValidEntityLayout } from "@eesimple/types";
import { deleteEntityLayout, listEntityLayouts, upsertEntityLayout } from "@/services/entityLayouts";
import { entityLayoutSchema, layoutableEntityKindSchema } from "@/routes/entityLayoutsSchema";
import { ValidationError } from "@/utils/errors";
import { describeProps, errorResponse, listOf, noContent, typeRef } from "@/routes/docResponses";

const kindParams = {
  type: "object",
  required: ["kind"],
  properties: {
    kind: layoutableEntityKindSchema,
  },
} as const;

const saveBody = {
  type: "object",
  required: ["layout"],
  additionalProperties: false,
  properties: {
    layout: entityLayoutSchema,
  },
} as const;

/**
 * The `:kind` param for the "clear invalid row" route — a PLAIN string, not the
 * `layoutableEntityKindSchema` enum, so a corrupted row stored under any key (including a non-enum
 * `taxonomy:<id>` key) can still be reset.
 */
const invalidKindParams = {
  type: "object",
  required: ["kind"],
  properties: {
    kind: {
      type: "string",
    },
  },
} as const;

/** List/save/reset per-entity-kind stored page layouts. */
export async function entityLayoutsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/entity-layouts", {
    schema: {
      tags: ["entity-layouts"],
      summary: "List stored page layouts",
      description: "The stored detail/edit page layout overrides, one per entity kind. A kind that isn't listed uses its built-in default. UI configuration; rarely needed by an agent.",
    },
    config: {
      docResponses: {
        200: listOf("EntityLayoutRecord", "The stored overrides."),
      },
    },
  }, async () => listEntityLayouts());

  app.put("/api/entity-layouts/:kind", {
    schema: {
      tags: ["entity-layouts"],
      summary: "Save an entity kind's page layout",
      params: kindParams,
      body: describeProps(saveBody, {
        layout: "The full layout: ordered `tabs`, each with ordered `sections`, each with ordered field keys. Replaces any stored layout for the kind.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("EntityLayoutRecord", "The stored layout."),
        400: errorResponse("Unknown kind, or the layout isn't a valid tabs/sections/fields shape (code `validation`)."),
      },
    },
  }, async (req) => {
    const {
      kind,
    } = req.params as { kind: LayoutableEntityKind };
    const {
      layout,
    } = req.body as { layout: EntityLayout };
    if (!isValidEntityLayout(layout)) {
      throw new ValidationError("Invalid layout shape");
    }
    return upsertEntityLayout(kind, layout);
  });

  app.delete("/api/entity-layouts/:kind", {
    schema: {
      tags: ["entity-layouts"],
      summary: "Reset an entity kind's page layout to the default",
      params: kindParams,
    },
    config: {
      docResponses: {
        204: noContent("Reset (or there was nothing stored). No body."),
        400: errorResponse("Unknown kind (code `schemaValidation`)."),
      },
    },
  }, async (req, reply) => {
    const {
      kind,
    } = req.params as { kind: LayoutableEntityKind };
    await deleteEntityLayout(kind);
    reply.status(204);
  });

  // Clear a corrupted stored layout, keyed by its raw (possibly non-enum) kind string. The static
  // `invalid/` prefix is matched ahead of the enum `:kind` route above, so there's no collision.
  app.delete("/api/entity-layouts/invalid/:kind", {
    schema: {
      tags: ["entity-layouts"],
      summary: "Clear a corrupted stored layout",
      description: "Deletes the stored row for any kind string, including ones that are no longer valid kinds.",
      params: invalidKindParams,
    },
    config: {
      docResponses: {
        204: noContent("Cleared (or there was nothing stored). No body."),
      },
    },
  }, async (req, reply) => {
    const {
      kind,
    } = req.params as { kind: string };
    await deleteEntityLayout(kind);
    reply.status(204);
  });
}
