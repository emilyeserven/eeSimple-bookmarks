import type { FastifyInstance } from "fastify";
import type { TaxonomyOwnerType } from "@eesimple/types";
import { TAXONOMY_OWNER_TYPES } from "@eesimple/types";
import {
  getOwnerTaxonomyTerms,
  listTermIdsByOwnerType,
  setOwnerTaxonomyTerms,
} from "@/services/taxonomyAssignments";
import { describeProps, listOf, obj, validationError } from "@/routes/docResponses";

const assignmentParams = {
  type: "object",
  required: ["ownerType", "ownerId"],
  properties: {
    ownerType: {
      type: "string",
      enum: [...TAXONOMY_OWNER_TYPES],
    },
    ownerId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const byOwnerTypeParams = {
  type: "object",
  required: ["taxonomyId", "ownerType"],
  properties: {
    taxonomyId: {
      type: "string",
      format: "uuid",
    },
    ownerType: {
      type: "string",
      enum: [...TAXONOMY_OWNER_TYPES],
    },
  },
} as const;

const setAssignmentsBody = {
  type: "object",
  required: ["taxonomyId", "termIds"],
  additionalProperties: false,
  properties: {
    taxonomyId: {
      type: "string",
      format: "uuid",
    },
    termIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
  },
} as const;

/** Read/replace the taxonomy terms attached to any owner, mounted under `/api/taxonomy-assignments`. */
export async function taxonomyAssignmentRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/taxonomy-assignments/by-owner-type/:taxonomyId/:ownerType", {
    schema: {
      tags: ["taxonomies"],
      summary: "List one taxonomy's term ids for every owner of a type",
      description: "A map from owner id to the term ids of `taxonomyId` on that owner. Owners with none are absent.",
      params: byOwnerTypeParams,
    },
    config: {
      docResponses: {
        200: {
          ...obj("Term ids keyed by owner id.", {}),
          additionalProperties: {
            type: "array",
            items: {
              type: "string",
            },
          },
        },
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      taxonomyId, ownerType,
    } = req.params as { taxonomyId: string;
      ownerType: TaxonomyOwnerType; };
    return listTermIdsByOwnerType(taxonomyId, ownerType);
  });

  app.get("/api/taxonomy-assignments/:ownerType/:ownerId", {
    schema: {
      tags: ["taxonomies"],
      summary: "Get every taxonomy term on an owner",
      description: "The terms from all taxonomies attached to one bookmark, tag, person, location, etc. Group by `taxonomyId`. Empty for an owner with none or an unknown id.",
      params: assignmentParams,
    },
    config: {
      docResponses: {
        200: listOf("BookmarkTaxonomyTerm", "The owner's terms, across taxonomies."),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: TaxonomyOwnerType;
      ownerId: string; };
    return getOwnerTaxonomyTerms(ownerType, ownerId);
  });

  app.put("/api/taxonomy-assignments/:ownerType/:ownerId", {
    schema: {
      tags: ["taxonomies"],
      summary: "Replace one taxonomy's terms on an owner",
      description: "Sets the owner's terms for one taxonomy, then returns all of the owner's terms. The owner id isn't checked.",
      params: assignmentParams,
      body: describeProps(setAssignmentsBody, {
        taxonomyId: "The taxonomy whose terms are being set. Other taxonomies' terms on the owner are untouched.",
        termIds: "Every term of that taxonomy the owner should have. Replaces the set: an empty array clears it. A single-value taxonomy keeps at most one.",
      }),
    },
    config: {
      docResponses: {
        200: listOf("BookmarkTaxonomyTerm", "All of the owner's terms, across taxonomies, after the change."),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: TaxonomyOwnerType;
      ownerId: string; };
    const {
      taxonomyId, termIds,
    } = req.body as { taxonomyId: string;
      termIds: string[]; };
    return setOwnerTaxonomyTerms(taxonomyId, ownerType, ownerId, termIds);
  });
}
