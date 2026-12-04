import type { FastifyInstance } from "fastify";
import type { CreateMediaTypeInput, UpdateMediaTypeInput } from "@eesimple/types";
import {
  bulkDeleteMediaTypes,
  createMediaType,
  deleteMediaType,
  getMediaTypeTree,
  listMediaTypes,
  updateMediaType,
} from "@/services/mediaTypes";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, errorResponse, listOf } from "@/routes/docResponses";

const mediaTypeParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createMediaTypeBody = {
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
    icon: {
      type: "string",
      nullable: true,
    },
    parentId: {
      type: "string",
      format: "uuid",
      nullable: true,
    },
  },
} as const;

const updateMediaTypeBody = {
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
    icon: {
      type: "string",
      nullable: true,
    },
    parentId: {
      type: "string",
      format: "uuid",
      nullable: true,
    },
    hidden: {
      type: "boolean",
    },
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("MediaType", "Media type");
const duplicateName = errorResponse("Another media type already has this name (code `duplicateName`).");
const builtIn = errorResponse(
  "Built-in media types can't be renamed or deleted (code `builtInImmutable`). Hiding them is allowed.",
);
const badNesting = errorResponse(
  "The parent doesn't exist, is this media type, or is itself a child: media types nest one level deep (code `validation`).",
);

/** Routes for the built-in Media Types taxonomy, mounted under `/api/media-types`. */
export async function mediaTypeRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/media-types", "media-types", bulkDeleteMediaTypes);

  app.get("/api/media-types", {
    schema: {
      tags: ["media-types"],
      summary: "List media types",
      description: "Every media type as a flat list, including hidden ones, with bookmark counts.",
    },
    config: docs.list,
  }, async () => listMediaTypes());

  app.get("/api/media-types/tree", {
    schema: {
      tags: ["media-types"],
      summary: "Get the media type tree",
      description: "Top-level media types with their children nested in `children` (one level deep).",
    },
    config: {
      docResponses: {
        200: listOf("MediaTypeNode", "The top-level media types, each with its children."),
      },
    },
  }, async () => getMediaTypeTree());

  app.post("/api/media-types", {
    schema: {
      tags: ["media-types"],
      summary: "Create a media type",
      description: "Creates a media type, optionally under a top-level `parentId`.",
      body: describeFrom(createMediaTypeBody, "MediaType"),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        400: badNesting,
        409: duplicateName,
      },
    },
  }, async (req, reply) => {
    const mediaType = await createMediaType(req.body as CreateMediaTypeInput);
    return reply.code(201).send(mediaType);
  });

  app.patch("/api/media-types/:id", {
    schema: {
      tags: ["media-types"],
      summary: "Update a media type",
      description: "Partial update. Built-ins can be hidden, reordered and re-iconed but not renamed.",
      params: mediaTypeParams,
      body: describeFrom(updateMediaTypeBody, "MediaType", {
        name: "New name. Refused (403) on a built-in.",
        hidden: "Hide from pickers and filters. Allowed on built-ins; existing bookmarks keep the type.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        400: badNesting,
        403: builtIn,
        409: duplicateName,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const mediaType = await updateMediaType(id, req.body as UpdateMediaTypeInput);
    if (!mediaType) throw new NotFoundError("Media type");
    return mediaType;
  });

  app.delete("/api/media-types/:id", {
    schema: {
      tags: ["media-types"],
      summary: "Delete a media type",
      description: "Deletes a user-made media type and its children. Bookmarks that had them are left with no media type.",
      params: mediaTypeParams,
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
    const deleted = await deleteMediaType(id);
    if (!deleted) throw new NotFoundError("Media type");
    return reply.code(204).send();
  });
}
