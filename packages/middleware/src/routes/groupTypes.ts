import type { FastifyInstance } from "fastify";
import type { CreateGroupTypeInput, UpdateGroupTypeInput } from "@eesimple/types";
import {
  bulkDeleteGroupTypes,
  createGroupType,
  deleteGroupType,
  getGroupTypeBySlug,
  listGroupTypes,
  updateGroupType,
} from "@/services/groupTypes";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, duplicateName, errorResponse } from "@/routes/docResponses";

const groupTypeParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const slugParams = {
  type: "object",
  required: ["slug"],
  properties: {
    slug: {
      type: "string",
    },
  },
} as const;

const createGroupTypeBody = {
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
    sortOrder: {
      type: "integer",
    },
  },
} as const;

const updateGroupTypeBody = {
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
    sortOrder: {
      type: "integer",
    },
    hidden: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("GroupType", "Group type");
const duplicate = duplicateName("group type");
const builtIn = errorResponse(
  "Built-in group types can't be renamed or deleted (code `builtInImmutable`). Hiding them is allowed.",
);

/** CRUD routes for the Group Types taxonomy, mounted under `/api/group-types`. */
export async function groupTypeRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/group-types", "group-types", bulkDeleteGroupTypes);

  app.get("/api/group-types", {
    schema: {
      tags: ["group-types"],
      summary: "List group types",
      description: "Every group type, including hidden ones, with how many groups use each.",
    },
    config: docs.list,
  }, async () => listGroupTypes());

  app.get("/api/group-types/by-slug/:slug", {
    schema: {
      tags: ["group-types"],
      summary: "Get a group type by slug",
      params: slugParams,
    },
    config: {
      docResponses: {
        200: docs.get.docResponses[200],
        404: docs.get.docResponses[404],
      },
    },
  }, async (req, reply) => {
    const {
      slug,
    } = req.params as { slug: string };
    const groupType = await getGroupTypeBySlug(slug);
    if (!groupType) throw new NotFoundError("Group type");
    return groupType;
  });

  app.post("/api/group-types", {
    schema: {
      tags: ["group-types"],
      summary: "Create a group type",
      body: describeFrom(createGroupTypeBody, "GroupType"),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const groupType = await createGroupType(req.body as CreateGroupTypeInput);
    return reply.code(201).send(groupType);
  });

  app.patch("/api/group-types/:id", {
    schema: {
      tags: ["group-types"],
      summary: "Update a group type",
      description: "Partial update. Built-ins can be hidden and reordered but not renamed.",
      params: groupTypeParams,
      body: describeFrom(updateGroupTypeBody, "GroupType", {
        name: "New name. Refused (403) on a built-in.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        403: builtIn,
        409: duplicate,
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const groupType = await updateGroupType(id, req.body as UpdateGroupTypeInput);
    if (!groupType) throw new NotFoundError("Group type");
    return groupType;
  });

  app.delete("/api/group-types/:id", {
    schema: {
      tags: ["group-types"],
      summary: "Delete a group type",
      description: "Deletes a user-made group type. Its groups stay, with no type.",
      params: groupTypeParams,
    },
    config: {
      docResponses: {
        ...docs.remove.docResponses,
        403: builtIn,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteGroupType(id);
    if (!deleted) throw new NotFoundError("Group type");
    return reply.code(204).send();
  });
}
