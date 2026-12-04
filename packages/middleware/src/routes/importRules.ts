import type { FastifyInstance } from "fastify";
import type {
  CreateImportRuleInput,
  UpdateImportRuleInput,
} from "@eesimple/types";
import {
  bulkDeleteImportRules,
  createImportRule,
  deleteImportRule,
  getImportRuleBySlug,
  listImportRules,
  updateImportRule,
} from "@/services/importRules";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom } from "@/routes/docResponses";

const ruleParams = {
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
      minLength: 1,
    },
  },
} as const;

const createRuleBody = {
  type: "object",
  required: ["name", "conditions", "action"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    description: {
      type: ["string", "null"],
    },
    conditions: {
      $ref: "conditionTree#",
    },
    action: {
      type: "string",
      enum: ["approve", "reject", "block"],
    },
    sortOrder: {
      type: "integer",
    },
  },
} as const;

const updateRuleBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    ...createRuleBody.properties,
    // Update-only: starring is toggled via update, never set at create.
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const docs = crudDocs("ImportRule", "Import rule");
const RULE_DOC = "Rules run on every new Inbox item, lowest `sortOrder` first; the first match's `action` is applied (`approve`, `reject` or `block`). At import time only the URL and title are known, so only URL and title conditions can match. "
  + "`conditions` is a root group `{ \"type\": \"group\", \"combinator\": \"and\" | \"or\", \"children\": [...] }`; see `ImportRule.conditions` in the schemas.";
const ruleFieldDocs = {
  name: "Display name; the slug is derived from it.",
  description: "Optional note on what the rule is for.",
  action: "What happens to a matching item: `approve` creates the bookmark, `reject` marks it rejected, `block` blacklists it.",
  sortOrder: "Evaluation order; lower runs first. Default 0.",
};

/** CRUD routes for import rules, mounted under `/api/import-rules`. */
export async function importRulesRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(
    app,
    "/api/import-rules",
    "import-rules",
    bulkDeleteImportRules,
  );

  app.get("/api/import-rules", {
    schema: {
      tags: ["import-rules"],
      summary: "List import rules",
      description: "Every import rule, in evaluation order.",
    },
    config: docs.list,
  }, async () => listImportRules());

  app.get("/api/import-rules/by-slug/:slug", {
    schema: {
      tags: ["import-rules"],
      summary: "Get an import rule by slug",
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
    const rule = await getImportRuleBySlug(slug);
    if (!rule) throw new NotFoundError("Import rule");
    return rule;
  });

  app.post("/api/import-rules", {
    schema: {
      tags: ["import-rules"],
      summary: "Create an import rule",
      description: RULE_DOC,
      body: describeFrom(createRuleBody, "ImportRule", ruleFieldDocs),
    },
    config: docs.create,
  }, async (req, reply) => {
    const rule = await createImportRule(req.body as CreateImportRuleInput);
    return reply.code(201).send(rule);
  });

  app.patch("/api/import-rules/:id", {
    schema: {
      tags: ["import-rules"],
      summary: "Update an import rule",
      description: "Partial update: send only the fields to change. `conditions`, when sent, replaces the whole tree.",
      params: ruleParams,
      body: describeFrom(updateRuleBody, "ImportRule", ruleFieldDocs),
    },
    config: docs.update,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const rule = await updateImportRule(id, req.body as UpdateImportRuleInput);
    if (!rule) throw new NotFoundError("Import rule");
    return rule;
  });

  app.delete("/api/import-rules/:id", {
    schema: {
      tags: ["import-rules"],
      summary: "Delete an import rule",
      params: ruleParams,
    },
    config: docs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteImportRule(id);
    if (!deleted) throw new NotFoundError("Import rule");
    return reply.code(204).send();
  });
}
