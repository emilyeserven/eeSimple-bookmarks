import type { FastifyInstance } from "fastify";
import type { GenreMoodOwnerType } from "@eesimple/types";
import { GENRE_MOOD_OWNER_TYPES } from "@eesimple/types";
import {
  getOwnerGenreMoods,
  listGenreMoodIdsByOwnerType,
  setOwnerGenreMoods,
} from "@/services/genreMoodAssignments";
import { describeProps, listOf, obj, validationError } from "@/routes/docResponses";

const assignmentParams = {
  type: "object",
  required: ["ownerType", "ownerId"],
  properties: {
    ownerType: {
      type: "string",
      enum: [...GENRE_MOOD_OWNER_TYPES],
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
      enum: [...GENRE_MOOD_OWNER_TYPES],
    },
  },
} as const;

const setAssignmentsBody = {
  type: "object",
  required: ["genreMoodIds"],
  additionalProperties: false,
  properties: {
    genreMoodIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
  },
} as const;

const assigned = listOf("BookmarkGenreMood", "The entries attached to the owner.");

/** Read/replace the Genres & Moods entries attached to any owner, mounted under `/api/genre-mood-assignments`. */
export async function genreMoodAssignmentRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/genre-mood-assignments/by-owner-type/:ownerType", {
    schema: {
      tags: ["genre-moods"],
      summary: "List Genres & Moods ids for every owner of a type",
      description: "A map from owner id to that owner's entry ids, for every owner of `ownerType`. Owners with none are absent.",
      params: ownerTypeOnlyParams,
    },
    config: {
      docResponses: {
        200: {
          ...obj("Entry ids keyed by owner id.", {}),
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
      ownerType,
    } = req.params as { ownerType: GenreMoodOwnerType };
    return listGenreMoodIdsByOwnerType(ownerType);
  });

  app.get("/api/genre-mood-assignments/:ownerType/:ownerId", {
    schema: {
      tags: ["genre-moods"],
      summary: "Get an owner's Genres & Moods entries",
      description: "Returns an empty list for an owner with none, or an id that doesn't exist.",
      params: assignmentParams,
    },
    config: {
      docResponses: {
        200: assigned,
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: GenreMoodOwnerType;
      ownerId: string; };
    return getOwnerGenreMoods(ownerType, ownerId);
  });

  app.put("/api/genre-mood-assignments/:ownerType/:ownerId", {
    schema: {
      tags: ["genre-moods"],
      summary: "Replace an owner's Genres & Moods entries",
      description: "Sets the owner's full set of entries and returns it. The owner id isn't checked.",
      params: assignmentParams,
      body: describeProps(setAssignmentsBody, {
        genreMoodIds: "Every entry the owner should have. Replaces the whole set: an empty array removes them all.",
      }),
    },
    config: {
      docResponses: {
        200: assigned,
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ownerType, ownerId,
    } = req.params as { ownerType: GenreMoodOwnerType;
      ownerId: string; };
    const {
      genreMoodIds,
    } = req.body as { genreMoodIds: string[] };
    return setOwnerGenreMoods(ownerType, ownerId, genreMoodIds);
  });
}
