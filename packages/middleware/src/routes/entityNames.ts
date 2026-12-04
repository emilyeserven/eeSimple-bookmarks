import type { FastifyInstance } from "fastify";
import type { EntityNameOwnerType, UpdateEntityNameEntry } from "@eesimple/types";
import { ENTITY_NAME_OWNER_TYPES } from "@eesimple/types";
import { getEntityNames, setEntityNames } from "@/services/entityNames";
import { describeProps, errorResponse, listOf } from "@/routes/docResponses";

const ownerParams = {
  type: "object",
  required: ["ownerType", "ownerId"],
  properties: {
    ownerType: {
      type: "string",
      enum: [...ENTITY_NAME_OWNER_TYPES],
    },
    ownerId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const putBody = {
  type: "object",
  required: ["entries"],
  additionalProperties: false,
  properties: {
    entries: {
      type: "array",
      items: {
        type: "object",
        required: ["languageId", "value"],
        additionalProperties: false,
        properties: {
          languageId: {
            type: "string",
            format: "uuid",
          },
          value: {
            type: "string",
          },
          isPrimary: {
            type: "boolean",
          },
        },
      },
    },
  },
} as const;

const names = listOf("EntityName", "The owner's names, one per language entry, in order.");

/** Polymorphic multilingual-name associations, mounted under `/api/entity-names/:ownerType/:ownerId`. */
export async function entityNameRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/entity-names/:ownerType/:ownerId", {
    schema: {
      tags: ["entity-names"],
      summary: "Get an owner's multilingual names",
      description: "The names of a bookmark, tag, person, location, etc. in each language. Empty for none or an unknown id.",
      params: ownerParams,
    },
    config: {
      docResponses: {
        200: names,
        400: errorResponse("Schema validation failed (code `schemaValidation`)."),
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: EntityNameOwnerType;
      ownerId: string; };
    return getEntityNames(ownerType, ownerId);
  });

  app.put("/api/entity-names/:ownerType/:ownerId", {
    schema: {
      tags: ["entity-names"],
      summary: "Replace an owner's multilingual names",
      description: "Sets the full list and returns it. Marking one `isPrimary` RENAMES the owner to that value.",
      params: ownerParams,
      body: describeProps(putBody, {
        entries: "Every name the owner should have: `languageId`, `value`, and optionally `isPrimary`. Replaces the whole set. At most one may be primary; the primary value is also written to the owner's own name/title.",
      }),
    },
    config: {
      docResponses: {
        200: names,
        400: errorResponse("Schema validation failed, or more than one entry is `isPrimary` (code `validation`)."),
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: EntityNameOwnerType;
      ownerId: string; };
    const {
      entries,
    } = req.body as { entries: UpdateEntityNameEntry[] };
    // A domain failure (e.g. two primary names) throws a `ValidationError` — the central
    // `setErrorHandler` serializes it to the standard envelope.
    await setEntityNames(ownerType, ownerId, entries);
    return getEntityNames(ownerType, ownerId);
  });
}
