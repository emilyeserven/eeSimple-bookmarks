import type { FastifyInstance } from "fastify";
import type { CreateLocationRelationInput, UpdateLocationRelationInput } from "@eesimple/types";
import {
  bulkDeleteLocationRelations,
  createLocationRelation,
  deleteLocationRelation,
  listLocationRelations,
  updateLocationRelation,
} from "@/services/locationRelations";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, duplicateName, errorResponse } from "@/routes/docResponses";

const locationRelationParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const deleteLocationRelationQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    reassignTo: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createLocationRelationBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    sortOrder: {
      type: "integer",
    },
    description: {
      type: ["string", "null"],
    },
  },
} as const;

const updateLocationRelationBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    sortOrder: {
      type: "integer",
    },
    description: {
      type: ["string", "null"],
    },
  },
} as const;

const docs = crudDocs("LocationRelation", "Location relation");
const duplicate = duplicateName("location relation");
const builtIn = errorResponse("Built-in location relations can't be changed or deleted (code `builtInImmutable`).");

/** Routes for the Location Relations vocabulary, mounted under `/api/location-relations`. */
export async function locationRelationRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/location-relations", "location-relations", bulkDeleteLocationRelations);

  app.get("/api/location-relations", {
    schema: {
      tags: ["location-relations"],
      summary: "List location relations",
      description: "Every relation that qualifies how a bookmark is tied to a location (e.g. Physical Place, Created In, Inspired By).",
    },
    config: docs.list,
  }, async () => listLocationRelations());

  app.post("/api/location-relations", {
    schema: {
      tags: ["location-relations"],
      summary: "Create a location relation",
      body: describeFrom(createLocationRelationBody, "LocationRelation", {
        name: "Display name. Must be unique.",
        sortOrder: "Display ordering weight; lower sorts first.",
      }),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const relation = await createLocationRelation(req.body as CreateLocationRelationInput);
    return reply.code(201).send(relation);
  });

  app.patch("/api/location-relations/:id", {
    schema: {
      tags: ["location-relations"],
      summary: "Update a location relation",
      params: locationRelationParams,
      body: describeFrom(updateLocationRelationBody, "LocationRelation", {
        name: "New name. Must be unique.",
        sortOrder: "Display ordering weight; lower sorts first.",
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
    const relation = await updateLocationRelation(id, req.body as UpdateLocationRelationInput);
    if (!relation) throw new NotFoundError("Location relation");
    return relation;
  });

  app.delete("/api/location-relations/:id", {
    schema: {
      tags: ["location-relations"],
      summary: "Delete a location relation",
      params: locationRelationParams,
      querystring: describeProps(deleteLocationRelationQuery, {
        reassignTo: "Optional location relation id. Bookmark–location links using the deleted relation switch to it. Without it they keep the link but lose the relation.",
      }),
    },
    config: {
      docResponses: {
        ...docs.remove.docResponses,
        400: errorResponse("`reassignTo` is this relation or doesn't exist (code `invalidReassignTarget`)."),
        403: builtIn,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      reassignTo,
    } = req.query as { reassignTo?: string };
    const deleted = await deleteLocationRelation(id, reassignTo);
    if (!deleted) throw new NotFoundError("Location relation");
    return reply.code(204).send();
  });
}
