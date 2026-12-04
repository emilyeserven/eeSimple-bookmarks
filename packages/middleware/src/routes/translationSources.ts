import type { FastifyInstance } from "fastify";
import type { CreateTranslationSourceInput, UpdateTranslationSourceInput } from "@eesimple/types";
import {
  bulkDeleteTranslationSources,
  createTranslationSource,
  deleteTranslationSource,
  listTranslationSources,
  updateTranslationSource,
} from "@/services/translationSources";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, duplicateName, errorResponse } from "@/routes/docResponses";

const sourceParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const deleteQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    reassignTo: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createBody = {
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
  },
} as const;

const updateBody = {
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
  },
} as const;

const docs = crudDocs("TranslationSource", "Translation source");
const duplicate = duplicateName("translation source");
const builtIn = errorResponse("Built-in translation sources can't be changed or deleted (code `builtInImmutable`).");

/** Routes for the Translation Sources vocabulary, mounted under `/api/translation-sources`. */
export async function translationSourceRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/translation-sources", "translation-sources", bulkDeleteTranslationSources);

  app.get("/api/translation-sources", {
    schema: {
      tags: ["translation-sources"],
      summary: "List translation sources",
      description: "Every way a translation can be produced (AI generated, Fan-translated, …), with usage counts. Optional on a language usage.",
    },
    config: docs.list,
  }, async () => listTranslationSources());

  app.post("/api/translation-sources", {
    schema: {
      tags: ["translation-sources"],
      summary: "Create a translation source",
      body: describeFrom(createBody, "TranslationSource", {
        name: "Display name, e.g. `Fan-translated`. Must be unique.",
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
    const source = await createTranslationSource(req.body as CreateTranslationSourceInput);
    return reply.code(201).send(source);
  });

  app.patch("/api/translation-sources/:id", {
    schema: {
      tags: ["translation-sources"],
      summary: "Update a translation source",
      params: sourceParams,
      body: describeFrom(updateBody, "TranslationSource", {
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
    const source = await updateTranslationSource(id, req.body as UpdateTranslationSourceInput);
    if (!source) throw new NotFoundError("Translation source");
    return source;
  });

  app.delete("/api/translation-sources/:id", {
    schema: {
      tags: ["translation-sources"],
      summary: "Delete a translation source",
      params: sourceParams,
      querystring: describeProps(deleteQuery, {
        reassignTo: "Optional translation source id. Usages carrying the deleted source switch to it. Without it they keep the usage but lose the source.",
      }),
    },
    config: {
      docResponses: {
        ...docs.remove.docResponses,
        400: errorResponse("`reassignTo` is this source or doesn't exist (code `invalidReassignTarget`)."),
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
    const deleted = await deleteTranslationSource(id, reassignTo);
    if (!deleted) throw new NotFoundError("Translation source");
    return reply.code(204).send();
  });
}
