import type { FastifyInstance } from "fastify";
import type { LanguageUsageOwnerType, UpdateLanguageUsageEntry } from "@eesimple/types";
import { LANGUAGE_USAGE_OWNER_TYPES } from "@eesimple/types";
import { getLanguageUsages, listLanguageUsagesByOwnerType, setLanguageUsages } from "@/services/languageUsages";
import { describeProps, listOf, obj, validationError } from "@/routes/docResponses";

const ownerParams = {
  type: "object",
  required: ["ownerType", "ownerId"],
  properties: {
    ownerType: {
      type: "string",
      enum: [...LANGUAGE_USAGE_OWNER_TYPES],
    },
    ownerId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const ownerTypeOnlyParams = {
  type: "object",
  required: ["ownerType"],
  properties: {
    ownerType: {
      type: "string",
      enum: [...LANGUAGE_USAGE_OWNER_TYPES],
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
        required: ["languageId", "usageLevelId"],
        additionalProperties: false,
        properties: {
          languageId: {
            type: "string",
            format: "uuid",
          },
          usageLevelId: {
            type: "string",
            format: "uuid",
          },
          translationSourceId: {
            type: ["string", "null"],
            format: "uuid",
          },
          note: {
            type: ["string", "null"],
          },
        },
      },
    },
  },
} as const;

const usages = listOf("LanguageUsage", "The owner's language usages, in order.");

/** Polymorphic language-usage associations, mounted under `/api/language-usages/:ownerType/:ownerId`. */
export async function languageUsageRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/language-usages/by-owner-type/:ownerType", {
    schema: {
      tags: ["language-usages"],
      summary: "List language usages for every owner of a type",
      description: "A map from owner id to that owner's usages. Owners with none are absent.",
      params: ownerTypeOnlyParams,
    },
    config: {
      docResponses: {
        200: {
          ...obj("Usages keyed by owner id.", {}),
          additionalProperties: usages,
        },
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ownerType,
    } = req.params as { ownerType: LanguageUsageOwnerType };
    return listLanguageUsagesByOwnerType(ownerType);
  });

  app.get("/api/language-usages/:ownerType/:ownerId", {
    schema: {
      tags: ["language-usages"],
      summary: "Get an owner's language usages",
      description: "The languages a bookmark, website, YouTube channel or person uses, each with its level (e.g. Japanese, Subtitles). Empty for none or an unknown id.",
      params: ownerParams,
    },
    config: {
      docResponses: {
        200: usages,
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: LanguageUsageOwnerType;
      ownerId: string; };
    return getLanguageUsages(ownerType, ownerId);
  });

  app.put("/api/language-usages/:ownerType/:ownerId", {
    schema: {
      tags: ["language-usages"],
      summary: "Replace an owner's language usages",
      description: "Sets the full list and returns it. An empty `entries` clears it. The owner id isn't checked.",
      params: ownerParams,
      body: describeProps(putBody, {
        entries: "Every usage the owner should have: `languageId` + `usageLevelId` (from `/api/language-usage-levels`), optional `translationSourceId` and `note`. Replaces the whole set; order is kept; duplicate language+level pairs are merged.",
      }),
    },
    config: {
      docResponses: {
        200: usages,
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: LanguageUsageOwnerType;
      ownerId: string; };
    const {
      entries,
    } = req.body as { entries: UpdateLanguageUsageEntry[] };
    await setLanguageUsages(ownerType, ownerId, entries);
    return getLanguageUsages(ownerType, ownerId);
  });
}
