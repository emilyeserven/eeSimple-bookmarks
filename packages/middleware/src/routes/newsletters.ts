import type { FastifyInstance } from "fastify";
import type {
  CreateNewsletterInput,
  UpdateNewsletterInput,
} from "@eesimple/types";
import { listNewsletterIssues } from "@/services/imports";
import {
  bulkDeleteNewsletters,
  createNewsletter,
  deleteNewsletter,
  getNewsletter,
  listNewsletters,
  updateNewsletter,
} from "@/services/newsletters";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, duplicateName, invalidId, listOf, notFound, typeRef, validationError } from "@/routes/docResponses";

const idParam = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createNewsletterBody = {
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
  },
} as const;

const updateNewsletterBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    description: {
      type: ["string", "null"],
    },
    categoryId: {
      type: ["string", "null"],
      format: "uuid",
    },
    mediaTypeId: {
      type: ["string", "null"],
      format: "uuid",
    },
    tagIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("Newsletter", "Newsletter");
const duplicate = duplicateName("newsletter");

/** The "Newsletters" publication taxonomy — CRUD plus a newsletter's issues (= its imports). */
export async function newsletterRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/newsletters", "newsletters", bulkDeleteNewsletters);

  // List all newsletters.
  app.get("/api/newsletters", {
    schema: {
      tags: ["newsletters"],
      summary: "List newsletters",
      description: "Every newsletter publication with its bookmark count and import defaults.",
    },
    config: docs.list,
  }, () => listNewsletters());

  // Create a newsletter by name.
  app.post("/api/newsletters", {
    schema: {
      tags: ["newsletters"],
      summary: "Create a newsletter",
      description: "Returns 200 (not 201) with the new newsletter.",
      body: describeFrom(createNewsletterBody, "Newsletter", {
        name: "Publication name. Must be unique among newsletters.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("Newsletter", "Created. The new newsletter."),
        400: validationError,
        409: duplicate,
      },
    },
  }, async req => createNewsletter(req.body as CreateNewsletterInput));

  // List a newsletter's issues (= its imports), newest first.
  app.get("/api/newsletters/:id/issues", {
    schema: {
      tags: ["newsletters"],
      summary: "List a newsletter's issues",
      description: "The newsletter's imports (one per issue), newest first, with per-status counts.",
      params: idParam,
    },
    config: {
      docResponses: {
        200: listOf("ImportSummary", "The issues, newest first."),
        400: invalidId,
        404: notFound("Newsletter"),
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    if (!(await getNewsletter(id))) throw new NotFoundError("Newsletter");
    return listNewsletterIssues(id);
  });

  // Update a newsletter (rename / default category / tags / media type).
  app.patch("/api/newsletters/:id", {
    schema: {
      tags: ["newsletters"],
      summary: "Update a newsletter",
      description: "Partial update of the name, description, favorite flag and the defaults applied to imported bookmarks.",
      params: idParam,
      body: describeFrom(updateNewsletterBody, "Newsletter", {
        name: "New publication name. Must be unique among newsletters.",
        categoryId: "Default category for bookmarks imported from this newsletter. `null` clears it.",
        mediaTypeId: "Default media type for bookmarks imported from this newsletter. `null` clears it.",
        tagIds: "Default tags for imported bookmarks. Replaces the full set; omit to leave unchanged.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        409: duplicate,
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const updated = await updateNewsletter(id, req.body as UpdateNewsletterInput);
    if (!updated) throw new NotFoundError("Newsletter");
    return updated;
  });

  // Delete a newsletter.
  app.delete("/api/newsletters/:id", {
    schema: {
      tags: ["newsletters"],
      summary: "Delete a newsletter",
      params: idParam,
    },
    config: docs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const ok = await deleteNewsletter(id);
    if (!ok) throw new NotFoundError("Newsletter");
    return reply.code(204).send();
  });
}
