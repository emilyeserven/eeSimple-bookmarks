import type { FastifyInstance } from "fastify";
import type { SetBookmarkChoicesInput, SetBookmarkProgressInput, UpdateBookmarkSectionInput } from "@eesimple/types";
import {
  setBookmarkChoices,
  setBookmarkProgress,
  updateBookmarkSection,
} from "@/services/bookmarkValueEndpoints";

/**
 * Focused single-value writes for a bookmark's custom properties — the clear alternative to the
 * whole-bookmark PATCH, which replaces every sections/progress/choices value of a type at once.
 * Each returns the updated, hydrated bookmark.
 */

export const bookmarkSectionParams = {
  type: "object",
  required: ["id", "sectionId"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
    sectionId: {
      type: "string",
      minLength: 1,
    },
  },
} as const;

export const bookmarkPropertyParams = {
  type: "object",
  required: ["id", "propertyId"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
    propertyId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

export const updateBookmarkSectionBody = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    completed: {
      type: "boolean",
    },
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

export const bookmarkSectionQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    propertyId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

export const setBookmarkProgressBody = {
  type: "object",
  required: ["current"],
  additionalProperties: false,
  properties: {
    current: {
      type: "number",
      minimum: 0,
    },
    total: {
      type: "number",
      minimum: 0,
    },
  },
} as const;

export const setBookmarkChoicesBody = {
  type: "object",
  required: ["values"],
  additionalProperties: false,
  properties: {
    values: {
      type: "array",
      items: {
        type: "string",
        minLength: 1,
      },
    },
  },
} as const;

export function registerBookmarkValueRoutes(app: FastifyInstance): void {
  // Mark one section entry (tier-1 or child) complete/incomplete or (un)favorite it.
  app.patch("/api/bookmarks/:id/sections/:sectionId", {
    schema: {
      tags: ["bookmarks"],
      summary: "Update one section entry (completed / isFavorite)",
      params: bookmarkSectionParams,
      querystring: bookmarkSectionQuery,
      body: updateBookmarkSectionBody,
    },
  }, async (req) => {
    const {
      id, sectionId,
    } = req.params as { id: string;
      sectionId: string; };
    const {
      propertyId,
    } = req.query as { propertyId?: string };
    return updateBookmarkSection(id, sectionId, req.body as UpdateBookmarkSectionInput, propertyId);
  });

  // Set one itemInItems (progress) value, e.g. pages read.
  app.put("/api/bookmarks/:id/progress/:propertyId", {
    schema: {
      tags: ["bookmarks"],
      summary: "Set one progress (itemInItems) value",
      params: bookmarkPropertyParams,
      body: setBookmarkProgressBody,
    },
  }, async (req) => {
    const {
      id, propertyId,
    } = req.params as { id: string;
      propertyId: string; };
    return setBookmarkProgress(id, propertyId, req.body as SetBookmarkProgressInput);
  });

  // Replace one choices value, e.g. Content Status.
  app.put("/api/bookmarks/:id/choices/:propertyId", {
    schema: {
      tags: ["bookmarks"],
      summary: "Set one choices value (slugs or labels)",
      params: bookmarkPropertyParams,
      body: setBookmarkChoicesBody,
    },
  }, async (req) => {
    const {
      id, propertyId,
    } = req.params as { id: string;
      propertyId: string; };
    return setBookmarkChoices(id, propertyId, req.body as SetBookmarkChoicesInput);
  });
}
