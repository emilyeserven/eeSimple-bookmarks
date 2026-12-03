import type { FastifyInstance } from "fastify";
import type {
  SetBookmarkChoicesInput,
  SetBookmarkProgressInput,
  UpdateBookmarkSectionInput,
  UpdateBookmarkSectionsInput,
} from "@eesimple/types";
import {
  getBookmarkReadingState,
  setBookmarkChoices,
  setBookmarkProgress,
  updateBookmarkSection,
  updateBookmarkSections,
} from "@/services/bookmarkValueEndpoints";
import { NotFoundError } from "@/utils/errors";
import { bookmarkParams } from "./bookmarkParamsSchema";

/**
 * Focused single-value writes for a bookmark's custom properties — the clear alternative to the
 * whole-bookmark PATCH, which replaces every sections/progress/choices value of a type at once.
 * Each write returns the updated, hydrated bookmark. A property is addressed by id or slug
 * (e.g. `content-status`), so callers need no id lookup table.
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
  required: ["id", "property"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
    property: {
      type: "string",
      minLength: 1,
      description: "Custom property id or slug",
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
      minLength: 1,
      description: "Sections property id or slug, when a section id is ambiguous",
    },
  },
} as const;

export const updateBookmarkSectionsBody = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    ids: {
      type: "array",
      minItems: 1,
      items: {
        type: "string",
        minLength: 1,
      },
    },
    upTo: {
      type: "string",
      minLength: 1,
    },
    completed: {
      type: "boolean",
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
  // Compact reading state: flattened sections, next unread, labeled progress + choices.
  app.get("/api/bookmarks/:id/reading", {
    schema: {
      tags: ["bookmarks"],
      summary: "Compact reading state (sections, next unread, progress, status)",
      params: bookmarkParams,
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const state = await getBookmarkReadingState(id);
    if (!state) throw new NotFoundError("Bookmark");
    return state;
  });

  // Mark several sections at once: explicit ids, or everything up to and including one.
  app.patch("/api/bookmarks/:id/sections", {
    schema: {
      tags: ["bookmarks"],
      summary: "Update several section entries (ids or upTo)",
      params: bookmarkParams,
      querystring: bookmarkSectionQuery,
      body: updateBookmarkSectionsBody,
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      propertyId,
    } = req.query as { propertyId?: string };
    return updateBookmarkSections(id, req.body as UpdateBookmarkSectionsInput, propertyId);
  });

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
  app.put("/api/bookmarks/:id/progress/:property", {
    schema: {
      tags: ["bookmarks"],
      summary: "Set one progress (itemInItems) value",
      params: bookmarkPropertyParams,
      body: setBookmarkProgressBody,
    },
  }, async (req) => {
    const {
      id, property,
    } = req.params as { id: string;
      property: string; };
    return setBookmarkProgress(id, property, req.body as SetBookmarkProgressInput);
  });

  // Replace one choices value, e.g. Content Status.
  app.put("/api/bookmarks/:id/choices/:property", {
    schema: {
      tags: ["bookmarks"],
      summary: "Set one choices value (slugs or labels)",
      params: bookmarkPropertyParams,
      body: setBookmarkChoicesBody,
    },
  }, async (req) => {
    const {
      id, property,
    } = req.params as { id: string;
      property: string; };
    return setBookmarkChoices(id, property, req.body as SetBookmarkChoicesInput);
  });
}
