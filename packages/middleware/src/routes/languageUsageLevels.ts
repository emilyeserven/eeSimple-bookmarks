import type { FastifyInstance } from "fastify";
import type { CreateLanguageUsageLevelInput, LanguageUsageKind, UpdateLanguageUsageLevelInput } from "@eesimple/types";
import {
  bulkDeleteLanguageUsageLevels,
  createLanguageUsageLevel,
  deleteLanguageUsageLevel,
  listLanguageUsageLevels,
  updateLanguageUsageLevel,
} from "@/services/languageUsageLevels";
import { listLanguageUsageAssociations } from "@/services/languageUsages";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, duplicateName, errorResponse, listOf } from "@/routes/docResponses";

const levelParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const listQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: {
      type: "string",
      enum: ["availability", "proficiency"],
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
  required: ["name", "kind"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    kind: {
      type: "string",
      enum: ["availability", "proficiency"],
    },
    sortOrder: {
      type: "integer",
    },
    description: {
      type: ["string", "null"],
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
    description: {
      type: ["string", "null"],
    },
    hidden: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("LanguageUsageLevel", "Usage level");
const duplicate = duplicateName("usage level");
const builtIn = errorResponse("Built-in usage levels can't be changed or deleted, only hidden (code `builtInImmutable`).");

/** Routes for the Language Usage Levels vocabulary, mounted under `/api/language-usage-levels`. */
export async function languageUsageLevelRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/language-usage-levels", "language-usage-levels", bulkDeleteLanguageUsageLevels);

  app.get("/api/language-usage-levels/associations", {
    schema: {
      tags: ["language-usage-levels"],
      summary: "List language and usage-level pairings",
      description: "Every distinct (language, level) pair in use across all owners, with how many usages carry it.",
    },
    config: {
      docResponses: {
        200: listOf("LanguageUsageAssociation", "The pairs in use."),
      },
    },
  }, async () => listLanguageUsageAssociations());

  app.get("/api/language-usage-levels", {
    schema: {
      tags: ["language-usage-levels"],
      summary: "List usage levels",
      description: "Every level, including hidden ones, with how many usages reference it.",
      querystring: describeProps(listQuery, {
        kind: "Only levels of this kind: `availability` (content: Dub, Subtitles…) or `proficiency` (people: Native, Fluent…). Omit for both.",
      }),
    },
    config: docs.list,
  }, async (req) => {
    const {
      kind,
    } = req.query as { kind?: LanguageUsageKind };
    return listLanguageUsageLevels(kind);
  });

  app.post("/api/language-usage-levels", {
    schema: {
      tags: ["language-usage-levels"],
      summary: "Create a usage level",
      body: describeFrom(createBody, "LanguageUsageLevel", {
        name: "Display name. Must be unique.",
        sortOrder: "Display ordering weight; lower sorts first.",
        kind: "`availability` (qualifies content) or `proficiency` (qualifies people). Fixed once created.",
      }),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const level = await createLanguageUsageLevel(req.body as CreateLanguageUsageLevelInput);
    return reply.code(201).send(level);
  });

  app.patch("/api/language-usage-levels/:id", {
    schema: {
      tags: ["language-usage-levels"],
      summary: "Update a usage level",
      description: "Partial update. `kind` can't change. Built-ins can only be hidden.",
      params: levelParams,
      body: describeFrom(updateBody, "LanguageUsageLevel", {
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
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const level = await updateLanguageUsageLevel(id, req.body as UpdateLanguageUsageLevelInput);
    if (!level) throw new NotFoundError("Usage level");
    return level;
  });

  app.delete("/api/language-usage-levels/:id", {
    schema: {
      tags: ["language-usage-levels"],
      summary: "Delete a usage level",
      description: "Deletes a user-made level. Without `reassignTo`, every usage at that level is deleted too.",
      params: levelParams,
      querystring: describeProps(deleteQuery, {
        reassignTo: "Optional usage level id. Usages at the deleted level move to it (duplicates dropped). Without it those usages are deleted.",
      }),
    },
    config: {
      docResponses: {
        ...docs.remove.docResponses,
        400: errorResponse("`reassignTo` is this level or doesn't exist (code `invalidReassignTarget`)."),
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
    const deleted = await deleteLanguageUsageLevel(id, reassignTo);
    if (!deleted) throw new NotFoundError("Usage level");
    return reply.code(204).send();
  });
}
