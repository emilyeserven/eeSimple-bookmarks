import type { FastifyInstance } from "fastify";
import type {
  CreateRelationshipTypeInput,
  UpdateRelationshipTypeInput,
} from "@eesimple/types";
import {
  bulkDeleteRelationshipTypes,
  createRelationshipType,
  deleteRelationshipType,
  listRelationshipTypes,
  updateRelationshipType,
} from "@/services/relationshipTypes";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, errorResponse } from "@/routes/docResponses";

const relationshipTypeParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createRelationshipTypeBody = {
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
    directional: {
      type: "boolean",
    },
    sortOrder: {
      type: "integer",
    },
  },
} as const;

const updateRelationshipTypeBody = {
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
    directional: {
      type: "boolean",
    },
    sortOrder: {
      type: "integer",
    },
    hidden: {
      type: "boolean",
    },
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("RelationshipType", "Relationship type");
const duplicateName = errorResponse("Another relationship type already has this name (code `duplicateName`).");
const builtIn = errorResponse(
  "Built-in relationship types can't be renamed or deleted (code `builtInImmutable`). Hiding them is allowed.",
);

/** Routes for the "Relationship Types" taxonomy, mounted under `/api/relationship-types`. */
export async function relationshipTypeRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(
    app,
    "/api/relationship-types",
    "relationship-types",
    bulkDeleteRelationshipTypes,
  );

  app.get("/api/relationship-types", {
    schema: {
      tags: ["relationship-types"],
      summary: "List relationship types",
      description: "Every relationship type, including hidden ones, with edge and bookmark counts. Use an id from here when linking two bookmarks.",
    },
    config: docs.list,
  }, async () => listRelationshipTypes());

  app.post("/api/relationship-types", {
    schema: {
      tags: ["relationship-types"],
      summary: "Create a relationship type",
      body: describeFrom(createRelationshipTypeBody, "RelationshipType", {
        directional: "Whether the relationship has a direction (parent→child) rather than being symmetric. Defaults to false.",
      }),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        409: duplicateName,
      },
    },
  }, async (req, reply) => {
    const relationshipType = await createRelationshipType(
      req.body as CreateRelationshipTypeInput,
    );
    return reply.code(201).send(relationshipType);
  });

  app.patch("/api/relationship-types/:id", {
    schema: {
      tags: ["relationship-types"],
      summary: "Update a relationship type",
      description: "Partial update. Built-ins can be hidden and reordered but not renamed.",
      params: relationshipTypeParams,
      body: describeFrom(updateRelationshipTypeBody, "RelationshipType", {
        name: "New name. Refused (403) on a built-in.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        403: builtIn,
        409: duplicateName,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const relationshipType = await updateRelationshipType(
      id,
      req.body as UpdateRelationshipTypeInput,
    );
    if (!relationshipType) throw new NotFoundError("Relationship type");
    return relationshipType;
  });

  app.delete("/api/relationship-types/:id", {
    schema: {
      tags: ["relationship-types"],
      summary: "Delete a relationship type",
      description: "Deletes a user-made relationship type AND every bookmark relationship that uses it.",
      params: relationshipTypeParams,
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
    const deleted = await deleteRelationshipType(id);
    if (!deleted) throw new NotFoundError("Relationship type");
    return reply.code(204).send();
  });
}
