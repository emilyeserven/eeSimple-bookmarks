import type { FastifyInstance } from "fastify";
import type {
  CreateHomepageSectionInput,
  UpdateHomepageSectionInput,
} from "@eesimple/types";
import {
  createHomepageSection,
  deleteHomepageSection,
  listHomepageSectionBookmarks,
  listHomepageSections,
  reorderHomepageSections,
  updateHomepageSection,
} from "@/services/homepageSections";
import { cardZoneLayoutsSchema, fieldZonesSchema } from "@/routes/cardFieldZonesSchema";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, invalidId, listOf, noContent, validationError } from "@/routes/docResponses";

/**
 * `sort`: a `BookmarkSort` (@eesimple/types) — either a primary/secondary field ordering or a
 * random shuffle, matching the Listings page Sort control. `null`/omitted = default order.
 */
const bookmarkSortDimensionSchema = {
  type: "object",
  required: ["field", "direction"],
  additionalProperties: false,
  properties: {
    field: {
      type: "string",
    },
    direction: {
      type: "string",
      enum: ["asc", "desc"],
    },
  },
} as const;

const bookmarkSortSchema = {
  oneOf: [
    {
      type: "null",
    },
    {
      type: "object",
      required: ["primary"],
      additionalProperties: false,
      properties: {
        primary: bookmarkSortDimensionSchema,
        secondary: bookmarkSortDimensionSchema,
      },
    },
    {
      type: "object",
      required: ["random", "seed"],
      additionalProperties: false,
      properties: {
        random: {
          type: "boolean",
          enum: [true],
        },
        seed: {
          type: "number",
        },
      },
    },
  ],
} as const;

const sectionParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createBody = {
  type: "object",
  required: ["title", "conditions"],
  additionalProperties: false,
  properties: {
    title: {
      type: "string",
    },
    description: {
      type: "string",
      nullable: true,
    },
    conditions: {
      $ref: "conditionTree#",
    },
    sortOrder: {
      type: "integer",
    },
    hideIfEmpty: {
      type: "boolean",
    },
    columns: {
      type: "integer",
    },
    imageMode: {
      type: "string",
    },
    imageLayout: {
      type: "string",
      enum: ["above", "side"],
    },
    imageVisibility: {
      type: "string",
      enum: ["shown", "image-only", "off"],
    },
    viewMode: {
      type: "string",
      enum: ["cards", "table"],
    },
    fieldZones: fieldZonesSchema,
    cardZoneLayouts: cardZoneLayoutsSchema,
    hiddenCardFields: {
      type: "array",
      items: {
        type: "string",
      },
    },
    cornerOverlays: {
      type: "boolean",
    },
    hideWebsiteForYouTube: {
      type: "boolean",
    },
    sort: bookmarkSortSchema,
    bookmarkLimit: {
      type: "integer",
      nullable: true,
      minimum: 1,
    },
  },
} as const;

const updateBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: {
      type: "string",
    },
    description: {
      type: "string",
      nullable: true,
    },
    conditions: {
      $ref: "conditionTree#",
    },
    sortOrder: {
      type: "integer",
    },
    hideIfEmpty: {
      type: "boolean",
    },
    columns: {
      type: "integer",
    },
    imageMode: {
      type: "string",
    },
    imageLayout: {
      type: "string",
      enum: ["above", "side"],
    },
    imageVisibility: {
      type: "string",
      enum: ["shown", "image-only", "off"],
    },
    viewMode: {
      type: "string",
      enum: ["cards", "table"],
    },
    fieldZones: fieldZonesSchema,
    cardZoneLayouts: cardZoneLayoutsSchema,
    hiddenCardFields: {
      type: "array",
      items: {
        type: "string",
      },
    },
    cornerOverlays: {
      type: "boolean",
    },
    hideWebsiteForYouTube: {
      type: "boolean",
    },
    sort: bookmarkSortSchema,
    bookmarkLimit: {
      type: "integer",
      nullable: true,
      minimum: 1,
    },
  },
} as const;

const reorderBody = {
  type: "object",
  required: ["orderedIds"],
  additionalProperties: false,
  properties: {
    orderedIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
  },
} as const;

const docs = crudDocs("HomepageSection", "Section");
const sectionFieldDocs = {
  title: "Section heading.",
  description: "Optional text under the heading. `null` clears it.",
  sortOrder: "Position among sections; lower comes first. `PUT /api/homepage-sections/reorder` sets them all at once.",
  hideIfEmpty: "Hide the section when no bookmark matches.",
  hiddenCardFields: "Deprecated: legacy hidden-field list. Use `fieldZones`.",
  cornerOverlays: "Deprecated: legacy corner overlays. Use the image zones in `fieldZones`.",
  conditions: "Which bookmarks the section shows: a root group `{ \"type\": \"group\", \"combinator\": \"and\" | \"or\", \"children\": [...] }`, the same condition tree autofill rules use.",
};

/** CRUD + reorder for homepage sections, and the sections-with-bookmarks endpoint. */
export async function homepageSectionsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/homepage-sections", {
    schema: {
      tags: ["homepage-sections"],
      summary: "List homepage sections",
      description: "The sections of the homepage, each a saved condition tree with display options. To get their bookmarks, use `GET /api/bookmarks/homepage-sections`.",
    },
    config: docs.list,
  }, async () => listHomepageSections());

  // Static sub-paths must be declared before /:id to avoid Fastify treating them as UUID params.
  app.put("/api/homepage-sections/reorder", {
    schema: {
      tags: ["homepage-sections"],
      summary: "Reorder homepage sections",
      body: describeProps(reorderBody, {
        orderedIds: "Section ids in the new display order.",
      }),
    },
    config: {
      docResponses: {
        204: noContent("Reordered. No body."),
        400: validationError,
      },
    },
  }, async (req, reply) => {
    const {
      orderedIds,
    } = req.body as { orderedIds: string[] };
    await reorderHomepageSections(orderedIds);
    reply.status(204);
  });

  app.get("/api/bookmarks/homepage-sections", {
    schema: {
      tags: ["homepage-sections"],
      summary: "Get the homepage: each section with its bookmarks",
      description: "Every section with the bookmarks its conditions match, sorted and limited as configured.",
    },
    config: {
      docResponses: {
        200: listOf("HomepageSectionBookmarks", "The sections in order, each with its bookmarks."),
      },
    },
  }, async () => listHomepageSectionBookmarks());

  app.post("/api/homepage-sections", {
    schema: {
      tags: ["homepage-sections"],
      summary: "Create a homepage section",
      description: "`conditions` (required) is the same condition tree autofill rules use: a root group "
        + "`{ \"type\": \"group\", \"combinator\": \"and\" | \"or\", \"children\": [...] }`.",
      body: describeFrom(createBody, "HomepageSection", sectionFieldDocs),
    },
    config: docs.create,
  }, async (req, reply) => {
    const input = req.body as CreateHomepageSectionInput;
    const section = await createHomepageSection(input);
    reply.status(201);
    return section;
  });

  app.patch("/api/homepage-sections/:id", {
    schema: {
      tags: ["homepage-sections"],
      summary: "Update a homepage section",
      description: "Partial update. Fields sent replace their whole value.",
      params: sectionParams,
      body: describeFrom(updateBody, "HomepageSection", sectionFieldDocs),
    },
    config: docs.update,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const input = req.body as UpdateHomepageSectionInput;
    const section = await updateHomepageSection(id, input);
    if (!section) {
      throw new NotFoundError("Section");
    }
    return section;
  });

  app.delete("/api/homepage-sections/:id", {
    schema: {
      tags: ["homepage-sections"],
      summary: "Delete a homepage section",
      description: "Always 204, even for an unknown id.",
      params: sectionParams,
    },
    config: {
      docResponses: {
        204: noContent("Deleted (or there was nothing to delete). No body."),
        400: invalidId,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    await deleteHomepageSection(id);
    reply.status(204);
  });
}
