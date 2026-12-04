import type { FastifyInstance } from "fastify";
import type {
  CreateCategoryInput,
  UpdateCategoryDefaultsInput,
  UpdateCategoryInput,
} from "@eesimple/types";
import {
  bulkDeleteCategories,
  createCategory,
  deleteCategory,
  getCategoryDefaults,
  listCategories,
  setCategoryDefaults,
  updateCategory,
} from "@/services/categories";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, errorResponse, invalidId, notFound, typeRef, validationError } from "@/routes/docResponses";

const categoryParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createCategoryBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    description: {
      type: ["string", "null"],
    },
    icon: {
      type: ["string", "null"],
    },
    isHomepage: {
      type: "boolean",
    },
  },
} as const;

const updateCategoryBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    ...createCategoryBody.properties,
    // Update-only: starring is toggled via update, never set at create.
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const defaultsBody = {
  type: "object",
  required: ["numberValues", "booleanValues", "dateTimeValues"],
  additionalProperties: false,
  properties: {
    numberValues: {
      type: "array",
      items: {
        type: "object",
        required: ["propertyId", "value"],
        additionalProperties: false,
        properties: {
          propertyId: {
            type: "string",
            format: "uuid",
          },
          value: {
            type: "number",
          },
          valueEnd: {
            type: ["number", "null"],
          },
        },
      },
    },
    booleanValues: {
      type: "array",
      items: {
        type: "object",
        required: ["propertyId", "value"],
        additionalProperties: false,
        properties: {
          propertyId: {
            type: "string",
            format: "uuid",
          },
          value: {
            type: "boolean",
          },
        },
      },
    },
    dateTimeValues: {
      type: "array",
      items: {
        type: "object",
        required: ["propertyId", "value"],
        additionalProperties: false,
        properties: {
          propertyId: {
            type: "string",
            format: "uuid",
          },
          value: {
            type: "string",
          },
        },
      },
    },
  },
} as const;

const docs = crudDocs("Category", "Category");
const builtInCategory = errorResponse(
  "The built-in Default category can't be renamed or deleted (code `builtInImmutable`).",
);
const defaultsDocs = {
  get: {
    docResponses: {
      200: typeRef("CategoryPropertyDefaults"),
      400: invalidId,
    },
  },
  put: {
    docResponses: {
      200: typeRef("CategoryPropertyDefaults", "Saved. The category's defaults, after the change."),
      400: validationError,
      404: notFound("Category"),
    },
  },
};

/** CRUD routes for categories plus their default property values, under `/api`. */
export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/categories", "categories", bulkDeleteCategories);

  app.get("/api/categories", {
    schema: {
      tags: ["categories"],
      summary: "List categories",
      description: "Every category with its bookmark count. Each bookmark belongs to exactly one category; the built-in `Default` (`builtIn: true`) catches the rest.",
    },
    config: docs.list,
  }, async () => listCategories());

  app.post("/api/categories", {
    schema: {
      tags: ["categories"],
      summary: "Create a category",
      description: "Creates a category. Names are not required to be unique, but the slug is.",
      body: describeFrom(createCategoryBody, "Category", {
        name: "Display name. The slug is derived from it (made unique).",
        isHomepage: "Whether bookmarks in this category appear on the homepage. Defaults to false.",
      }),
    },
    config: docs.create,
  }, async (req, reply) => {
    const category = await createCategory(req.body as CreateCategoryInput);
    return reply.code(201).send(category);
  });

  app.patch("/api/categories/:id", {
    schema: {
      tags: ["categories"],
      summary: "Update a category",
      description: "Partial update: only the fields sent change. `isFavorite` stars it in the sidebar.",
      params: categoryParams,
      body: describeFrom(updateCategoryBody, "Category", {
        name: "New display name; the slug is regenerated. Refused (403) on the built-in category.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        403: builtInCategory,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const category = await updateCategory(id, req.body as UpdateCategoryInput);
    if (!category) throw new NotFoundError("Category");
    return category;
  });

  app.delete("/api/categories/:id", {
    schema: {
      tags: ["categories"],
      summary: "Delete a category",
      description: "Deletes a category. Its bookmarks move to the built-in Default category.",
      params: categoryParams,
    },
    config: {
      docResponses: {
        ...docs.remove.docResponses,
        403: builtInCategory,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteCategory(id);
    if (!deleted) throw new NotFoundError("Category");
    return reply.code(204).send();
  });

  app.get("/api/categories/:id/defaults", {
    schema: {
      tags: ["categories"],
      summary: "Get a category's default property values",
      description: "The custom-property values prefilled on a new bookmark added to this category. An unknown id returns empty lists, not 404.",
      params: categoryParams,
    },
    config: defaultsDocs.get,
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    return getCategoryDefaults(id);
  });

  app.put("/api/categories/:id/defaults", {
    schema: {
      tags: ["categories"],
      summary: "Replace a category's default property values",
      description: "Replaces all of the category's defaults in one go. Calculate-type number defaults are ignored. Choices defaults are not stored by this endpoint.",
      params: categoryParams,
      body: describeProps(defaultsBody, {
        numberValues: "Every default number value. Replaces the whole list: omitted properties lose their default.",
        booleanValues: "Every default boolean value. Replaces the whole list.",
        dateTimeValues: "Every default date/time value (ISO-8601 string). Replaces the whole list.",
      }),
    },
    config: defaultsDocs.put,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const result = await setCategoryDefaults(id, req.body as UpdateCategoryDefaultsInput);
    if (result === null) throw new NotFoundError("Category");
    return result;
  });
}
