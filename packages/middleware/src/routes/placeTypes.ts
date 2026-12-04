import type { FastifyInstance } from "fastify";
import type { CreatePlaceTypeInput, UpdatePlaceTypeInput } from "@eesimple/types";
import {
  bulkDeletePlaceTypes,
  createPlaceType,
  deletePlaceType,
  listPlaceTypes,
  updatePlaceType,
} from "@/services/placeTypes";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, duplicateName, errorResponse } from "@/routes/docResponses";

const placeTypeParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const deletePlaceTypeQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    reassignTo: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createPlaceTypeBody = {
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

const updatePlaceTypeBody = {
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

const docs = crudDocs("PlaceType", "Place type");
const duplicate = duplicateName("place type");

/** Routes for the Place Types vocabulary, mounted under `/api/place-types`. */
export async function placeTypeRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/place-types", "place-types", bulkDeletePlaceTypes);

  app.get("/api/place-types", {
    schema: {
      tags: ["place-types"],
      summary: "List place types",
      description: "Every place type (City, Country, Restaurant, …) with how many locations use it.",
    },
    config: docs.list,
  }, async () => listPlaceTypes());

  app.post("/api/place-types", {
    schema: {
      tags: ["place-types"],
      summary: "Create a place type",
      body: describeFrom(createPlaceTypeBody, "PlaceType", {
        name: "Display name, e.g. `City`. Must be unique. Locations reference a place type by its slug.",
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
    const placeType = await createPlaceType(req.body as CreatePlaceTypeInput);
    return reply.code(201).send(placeType);
  });

  app.patch("/api/place-types/:id", {
    schema: {
      tags: ["place-types"],
      summary: "Update a place type",
      params: placeTypeParams,
      body: describeFrom(updatePlaceTypeBody, "PlaceType", {
        name: "New name. Must be unique.",
        sortOrder: "Display ordering weight; lower sorts first.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const placeType = await updatePlaceType(id, req.body as UpdatePlaceTypeInput);
    if (!placeType) throw new NotFoundError("Place type");
    return placeType;
  });

  app.delete("/api/place-types/:id", {
    schema: {
      tags: ["place-types"],
      summary: "Delete a place type",
      description: "Pass `reassignTo` to move its locations onto another place type first.",
      params: placeTypeParams,
      querystring: describeProps(deletePlaceTypeQuery, {
        reassignTo: "Optional place type id. Locations using the deleted type, and its map display settings, move onto it first. Without it those locations keep the old type's slug, which no longer matches a place type.",
      }),
    },
    config: {
      docResponses: {
        ...docs.remove.docResponses,
        400: errorResponse("`reassignTo` is this place type or doesn't exist (code `invalidReassignTarget`)."),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      reassignTo,
    } = req.query as { reassignTo?: string };
    const deleted = await deletePlaceType(id, reassignTo);
    if (!deleted) throw new NotFoundError("Place type");
    return reply.code(204).send();
  });
}
