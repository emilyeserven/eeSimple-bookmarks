import type { FastifyInstance } from "fastify";
import type {
  CreateLanguageInput,
  UpdateLanguageInput,
} from "@eesimple/types";
import {
  bulkDeleteLanguages,
  createLanguage,
  deleteLanguage,
  listLanguages,
  updateLanguage,
} from "@/services/languages";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, errorResponse } from "@/routes/docResponses";

const languageParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createLanguageBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    isoCode: {
      type: ["string", "null"],
    },
    description: {
      type: ["string", "null"],
    },
    sortOrder: {
      type: "integer",
    },
  },
} as const;

const updateLanguageBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    isoCode: {
      type: ["string", "null"],
    },
    description: {
      type: ["string", "null"],
    },
    sortOrder: {
      type: "integer",
    },
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("Language", "Language");
const duplicate = errorResponse("Another language already has this name or ISO code (code `duplicateName`).");
const builtIn = errorResponse("Built-in languages can't be renamed or deleted (code `builtInImmutable`).");

/** Routes for the "Languages" taxonomy, mounted under `/api/languages`. */
export async function languageRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/languages", "languages", bulkDeleteLanguages);

  app.get("/api/languages", {
    schema: {
      tags: ["languages"],
      summary: "List languages",
      description: "Every language with its ISO code and bookmark count. Use these ids for language usages and multilingual names.",
    },
    config: docs.list,
  }, async () => listLanguages());

  app.post("/api/languages", {
    schema: {
      tags: ["languages"],
      summary: "Create a language",
      body: describeFrom(createLanguageBody, "Language"),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const language = await createLanguage(req.body as CreateLanguageInput);
    return reply.code(201).send(language);
  });

  app.patch("/api/languages/:id", {
    schema: {
      tags: ["languages"],
      summary: "Update a language",
      params: languageParams,
      body: describeFrom(updateLanguageBody, "Language", {
        name: "New display name. Must be unique. Refused (403) on a built-in.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        403: builtIn,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const language = await updateLanguage(id, req.body as UpdateLanguageInput);
    if (!language) throw new NotFoundError("Language");
    return language;
  });

  app.delete("/api/languages/:id", {
    schema: {
      tags: ["languages"],
      summary: "Delete a language",
      description: "Deletes a user-made language AND every language usage and multilingual name in it.",
      params: languageParams,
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
    const deleted = await deleteLanguage(id);
    if (!deleted) throw new NotFoundError("Language");
    return reply.code(204).send();
  });
}
