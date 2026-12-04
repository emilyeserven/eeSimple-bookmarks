import type { FastifyInstance } from "fastify";
import type { CreateGenreMoodInput, UpdateGenreMoodInput } from "@eesimple/types";
import {
  bulkDeleteGenreMoods,
  createGenreMood,
  deleteGenreMood,
  getGenreMoodTree,
  listGenreMoods,
  updateGenreMood,
} from "@/services/genreMoods";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, duplicateName, errorResponse, listOf } from "@/routes/docResponses";

const genreMoodParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createGenreMoodBody = {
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
    parentId: {
      type: "string",
      format: "uuid",
      nullable: true,
    },
  },
} as const;

const updateGenreMoodBody = {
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
    parentId: {
      type: "string",
      format: "uuid",
      nullable: true,
    },
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("GenreMood", "Genres & Moods entry");
const duplicate = duplicateName("entry under the same parent");
const cycle = errorResponse("The new parent is the entry itself or one of its descendants (code `cycle`).");
const retired = errorResponse(
  "The entry doesn't exist, or Genres & Moods was demoted to Tags so there is nothing to write to (code `notFound`).",
);
const LEGACY = " Legacy view of the built-in Genres & Moods taxonomy; the `/api/taxonomies` routes reach the same data.";

/** Routes for the "Genres & Moods" taxonomy, mounted under `/api/genre-moods`. */
export async function genreMoodRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/genre-moods", "genre-moods", bulkDeleteGenreMoods);

  app.get("/api/genre-moods", {
    schema: {
      tags: ["genre-moods"],
      summary: "List Genres & Moods entries",
      description: "Every entry as a flat list. Empty once Genres & Moods has been demoted to Tags." + LEGACY,
    },
    config: docs.list,
  }, async () => listGenreMoods());

  app.get("/api/genre-moods/tree", {
    schema: {
      tags: ["genre-moods"],
      summary: "Get the Genres & Moods tree",
      description: "Entries nested under their parents (`children`)." + LEGACY,
    },
    config: {
      docResponses: {
        200: listOf("GenreMoodNode", "The top-level entries, each with its descendants."),
      },
    },
  }, async () => getGenreMoodTree());

  app.post("/api/genre-moods", {
    schema: {
      tags: ["genre-moods"],
      summary: "Create a Genres & Moods entry",
      description: LEGACY.trim(),
      body: describeFrom(createGenreMoodBody, "GenreMood"),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        404: retired,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const genreMood = await createGenreMood(req.body as CreateGenreMoodInput);
    return reply.code(201).send(genreMood);
  });

  app.patch("/api/genre-moods/:id", {
    schema: {
      tags: ["genre-moods"],
      summary: "Update a Genres & Moods entry",
      description: LEGACY.trim(),
      params: genreMoodParams,
      body: describeFrom(updateGenreMoodBody, "GenreMood", {
        parentId: "New parent entry id, or `null` for the top level. Omit to leave it where it is.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        400: cycle,
        404: retired,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const genreMood = await updateGenreMood(id, req.body as UpdateGenreMoodInput);
    if (!genreMood) throw new NotFoundError("Genres & Moods entry");
    return genreMood;
  });

  app.delete("/api/genre-moods/:id", {
    schema: {
      tags: ["genre-moods"],
      summary: "Delete a Genres & Moods entry and its descendants",
      description: "Deletes the entry AND every entry under it, and removes them from everything they're assigned to." + LEGACY,
      params: genreMoodParams,
    },
    config: docs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteGenreMood(id);
    if (!deleted) throw new NotFoundError("Genres & Moods entry");
    return reply.code(204).send();
  });
}
