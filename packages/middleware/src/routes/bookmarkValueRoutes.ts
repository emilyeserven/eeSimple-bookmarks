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
import {
  readingStateDocs,
  setChoicesDocs,
  setProgressDocs,
  updateSectionDocs,
  updateSectionsDocs,
} from "./bookmarkDocsSchema";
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
      description: "Custom property id or slug (e.g. `content-status`). Copy `propertySlug` or `propertyId` from "
        + "GET /api/bookmarks/{id}/reading rather than assuming one.",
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
      description: "Mark the section complete (true) or not (false). Completing a tier-1 entry completes its children too.",
    },
    isFavorite: {
      type: "boolean",
      description: "Star or unstar the section.",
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
      description: "Sections property id or slug. Leave it out unless the request fails with 400 \"Section id is "
        + "ambiguous across sections properties\" (the same section id exists in two sections properties); then retry "
        + "with that section's `propertyId` from the reading state.",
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
      description: "Section entry ids to update (tier-1 or child). Give this or `upTo`, not both.",
    },
    upTo: {
      type: "string",
      minLength: 1,
      description: "A section entry id: every entry in list order up to and including it is updated (\"read through chapter 5\"). Give this or `ids`.",
    },
    completed: {
      type: "boolean",
      description: "The completion state to set. Defaults to true.",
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
      description: "How many items are done, e.g. pages read.",
    },
    total: {
      type: "number",
      minimum: 0,
      description: "The total item count. Optional once the bookmark has a progress value; required for the first one.",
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
      description: "The options to select: each an option's value slug or its label (case-insensitive). Replaces the selection; an empty array clears it.",
    },
  },
} as const;

/**
 * Agent guidance appended to every focused write's OpenAPI description. External LLM agents read
 * `/docs`, so the rules they can't infer from the schemas are spelled out once here.
 */
const WRITE_NOTES = [
  "",
  "",
  "**Safe to retry:** the write sets a final value (not a toggle or increment), so repeating it changes nothing. It "
  + "touches only the value it names, unlike the whole-bookmark `PATCH /api/bookmarks/{id}`, which replaces every value "
  + "of a type and must not be used for this. Answers with the updated bookmark.",
  "",
  "**Errors** are `{ message, code, statusCode }`: 404 for an unknown bookmark, section or property; 400 for a property "
  + "of the wrong type or the specific cases below. Read the message and fix the request rather than resending it.",
].join("\n");

export function registerBookmarkValueRoutes(app: FastifyInstance): void {
  // Compact reading state: flattened sections, next unread, labeled progress + choices.
  app.get("/api/bookmarks/:id/reading", {
    schema: {
      tags: ["bookmarks"],
      summary: "Compact reading state (sections, next unread, progress, status)",
      description: "**Read this before any focused write**: it gives the ids they need.\n\n"
        + "- `sections`: flat, in reading order; a child carries its tier-1 parent's id in `parentId`.\n"
        + "- `nextUnread`: the first leaf not completed (and counted toward progress), or null when all are done.\n"
        + "- `progress[]`: each with `propertySlug`/`propertyId`. `derived: true` means it is computed from the sections: "
        + "do not PUT it, mark sections instead.\n"
        + "- `choices[]`: every choices value plus Content Status even when unset, each with its valid `options`.\n\n"
        + "Read-only. 404 when the bookmark does not exist.",
      params: bookmarkParams,
    },
    config: readingStateDocs,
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
      description: "Send exactly one of `ids` (those entries) or `upTo` (every entry from the start of the list through "
        + "that one, in reading order); otherwise 400. `completed` defaults to true. All-or-nothing: an unknown id "
        + "fails the whole write (404). Completing a tier-1 entry also completes its children, and any progress derived "
        + "from these sections is recomputed. For `?propertyId`, see its parameter."
        + WRITE_NOTES,
      params: bookmarkParams,
      querystring: bookmarkSectionQuery,
      body: updateBookmarkSectionsBody,
    },
    config: updateSectionsDocs,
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
      description: "`sectionId` is a `sections[].id` from the reading state. **Cascade:** completing a tier-1 entry (a "
        + "chapter) also completes all of its children in the same transaction, so do not mark them one by one. Any "
        + "progress derived from these sections is recomputed. For `?propertyId`, see its parameter."
        + WRITE_NOTES,
      params: bookmarkSectionParams,
      querystring: bookmarkSectionQuery,
      body: updateBookmarkSectionBody,
    },
    config: updateSectionDocs,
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
      description: "`current` is an absolute value, not an increment. `total` keeps the stored total when omitted, but "
        + "is required on the first write (400 otherwise).\n\n"
        + "**Derived progress is refused (400):** when the reading state shows `derived: true` for this property, its "
        + "value is computed from an exhaustive sections list. Mark sections complete instead."
        + WRITE_NOTES,
      params: bookmarkPropertyParams,
      body: setBookmarkProgressBody,
    },
    config: setProgressDocs,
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
      description: "Replaces this one property's values, e.g. Content Status: `PUT …/choices/content-status` with "
        + "`{ \"values\": [\"reading\"] }`. Each value must match an option's value or label from the reading state's "
        + "`choices[].options`; an unknown one is a 400 whose message lists the valid values. `[]` clears it."
        + WRITE_NOTES,
      params: bookmarkPropertyParams,
      body: setBookmarkChoicesBody,
    },
    config: setChoicesDocs,
  }, async (req) => {
    const {
      id, property,
    } = req.params as { id: string;
      property: string; };
    return setBookmarkChoices(id, property, req.body as SetBookmarkChoicesInput);
  });
}
