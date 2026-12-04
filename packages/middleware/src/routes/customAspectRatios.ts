import type { FastifyContextConfig, FastifyInstance } from "fastify";
import type { CreateCustomAspectRatioInput } from "@eesimple/types";

import {
  createCustomAspectRatio,
  deleteCustomAspectRatio,
  listCustomAspectRatios,
} from "@/services/customAspectRatios";
import type { DocResponsesConfig } from "@/routes/docResponses";
import { describeProps, listOf, noContent, typeRef, validationError } from "@/routes/docResponses";

const idParams = {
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
  required: ["name", "width", "height"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
    },
    width: {
      type: "integer",
      minimum: 1,
    },
    height: {
      type: "integer",
      minimum: 1,
    },
  },
} as const;

const createDocs: DocResponsesConfig = {
  docResponses: {
    201: typeRef("CustomAspectRatio", "Created."),
    400: validationError,
  },
};

const deleteDocs: DocResponsesConfig = {
  docResponses: {
    204: noContent("Deleted (or there was nothing to delete). No body."),
    400: validationError,
  },
};

/** CRUD for user-defined named aspect ratios shown in the Aspect dropdown. */
export async function customAspectRatioRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/custom-aspect-ratios", {
    schema: {
      tags: ["custom-aspect-ratios"],
      summary: "List custom aspect ratios",
      description: "The user's named image aspect ratios (shown alongside the built-in ones when cropping).",
    },
    config: {
      docResponses: {
        200: listOf("CustomAspectRatio", "Every custom aspect ratio."),
      },
    },
  }, async () => {
    return listCustomAspectRatios();
  });

  app.post<{ Body: CreateCustomAspectRatioInput }>(
    "/api/custom-aspect-ratios",
    {
      schema: {
        tags: ["custom-aspect-ratios"],
        summary: "Create a custom aspect ratio",
        body: describeProps(createBody, {
          name: "Label shown in the dropdown, e.g. `Poster`.",
          width: "Width part of the ratio (e.g. 2 for 2:3).",
          height: "Height part of the ratio (e.g. 3 for 2:3).",
        }),
      },
      config: createDocs as FastifyContextConfig,
    },
    async (request, reply) => {
      const ratio = await createCustomAspectRatio(request.body);
      return reply.status(201).send(ratio);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/custom-aspect-ratios/:id",
    {
      schema: {
        tags: ["custom-aspect-ratios"],
        summary: "Delete a custom aspect ratio",
        description: "Always 204, even for an unknown id.",
        params: idParams,
      },
      config: deleteDocs as FastifyContextConfig,
    },
    async (request, reply) => {
      await deleteCustomAspectRatio(request.params.id);
      return reply.status(204).send();
    },
  );
}
