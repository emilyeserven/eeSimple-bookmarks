import type { FastifyInstance } from "fastify";
import type {
  AutofillApplyInput,
  AutofillPreviewInput,
  CreateAutofillRuleInput,
  UpdateAutofillRuleInput,
} from "@eesimple/types";
import {
  applyAutofillBackfill,
  bulkDeleteAutofillRules,
  createAutofillRule,
  deleteAutofillRule,
  getAutofillBackfillEntries,
  getAutofillRuleBySlug,
  getGlobalBackfill,
  listAutofillRules,
  previewAutofillMatches,
  removeAutofillExempt,
  setAutofillExempt,
  updateAutofillRule,
} from "@/services/autofill";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, invalidId, noContent, notFound, typeRef, validationError } from "@/routes/docResponses";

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

const numberValues = {
  type: "array",
  items: {
    type: "object",
    required: ["propertyId", "value"],
    additionalProperties: false,
    properties: {
      propertyId: {
        type: "string",
        format: "uuid",
      },
      value: {
        type: "number",
      },
      valueEnd: {
        type: ["number", "null"],
      },
    },
  },
} as const;

const booleanValues = {
  type: "array",
  items: {
    type: "object",
    required: ["propertyId", "value"],
    additionalProperties: false,
    properties: {
      propertyId: {
        type: "string",
        format: "uuid",
      },
      value: {
        type: "boolean",
      },
    },
  },
} as const;

const dateTimeValues = {
  type: "array",
  items: {
    type: "object",
    required: ["propertyId", "value"],
    additionalProperties: false,
    properties: {
      propertyId: {
        type: "string",
        format: "uuid",
      },
      value: {
        type: "string",
      },
    },
  },
} as const;

const createRuleBody = {
  type: "object",
  required: ["name", "conditions"],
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
    setCategoryId: {
      type: ["string", "null"],
      format: "uuid",
    },
    setMediaTypeId: {
      type: ["string", "null"],
      format: "uuid",
    },
    tagIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
    locationIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
    numberValues,
    booleanValues,
    dateTimeValues,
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

const previewBody = {
  type: "object",
  required: ["conditions"],
  additionalProperties: false,
  properties: {
    conditions: {
      $ref: "conditionTree#",
    },
    query: {
      type: "string",
    },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: 50,
    },
  },
} as const;

const docs = crudDocs("AutofillRule", "Autofill rule");
const CONDITIONS_DOC = "`conditions` is a root group `{ \"type\": \"group\", \"combinator\": \"and\" | \"or\", \"children\": [...] }` "
  + "whose children are leaves (website, category, tag, URL/title match, property value, …) or nested groups; "
  + "see `AutofillRule.conditions` in the schemas.";
const ruleFieldDocs = {
  conditions: "When the rule applies: a root group `{ \"type\": \"group\", \"combinator\": \"and\" | \"or\", \"children\": [...] }` whose children are leaves (website, category, tag, URL/title match, property value, …) or nested groups. See `AutofillRule.conditions`.",
};

/** CRUD routes for autofill rules, mounted under `/api/autofill-rules`. */
export async function autofillRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/autofill-rules", "autofill", bulkDeleteAutofillRules);

  app.get("/api/autofill-rules", {
    schema: {
      tags: ["autofill"],
      summary: "List autofill rules",
      description: "Every rule that prefills new bookmarks (category, media type, tags, locations, property values) when its conditions match, with how many existing bookmarks match.",
    },
    config: docs.list,
  }, async () => listAutofillRules());

  app.get("/api/autofill-rules/by-slug/:slug", {
    schema: {
      tags: ["autofill"],
      summary: "Get an autofill rule by slug",
      params: slugParams,
    },
    config: {
      docResponses: {
        200: typeRef("AutofillRule"),
        404: notFound("Autofill rule"),
      },
    },
  }, async (req, reply) => {
    const {
      slug,
    } = req.params as { slug: string };
    const rule = await getAutofillRuleBySlug(slug);
    if (!rule) throw new NotFoundError("Autofill rule");
    return rule;
  });

  app.post("/api/autofill-rules/preview", {
    schema: {
      tags: ["autofill"],
      summary: "Test conditions against existing bookmarks",
      description: "Read-only: which bookmarks a condition tree matches. With `query`, lists bookmarks whose title or URL contains it, each marked matching or not. " + CONDITIONS_DOC,
      body: describeFrom(previewBody, "AutofillPreviewInput"),
    },
    config: {
      docResponses: {
        200: typeRef("AutofillPreviewResult"),
        400: validationError,
      },
    },
  }, async req => previewAutofillMatches(req.body as AutofillPreviewInput));

  app.get("/api/autofill-rules/backfill", {
    schema: {
      tags: ["autofill"],
      summary: "List bookmarks every rule would still change",
      description: "Read-only overview, grouped by rule: matching bookmarks that applying the rule would change, plus exempted ones.",
    },
    config: {
      docResponses: {
        200: typeRef("GlobalAutofillBackfillResult"),
      },
    },
  }, async () => getGlobalBackfill());

  app.post("/api/autofill-rules", {
    schema: {
      tags: ["autofill"],
      summary: "Create an autofill rule",
      description: "Applies to bookmarks created from now on. To apply it to existing bookmarks, use the backfill routes. " + CONDITIONS_DOC,
      body: describeFrom(createRuleBody, "AutofillRule", ruleFieldDocs),
    },
    config: docs.create,
  }, async (req, reply) => {
    const rule = await createAutofillRule(req.body as CreateAutofillRuleInput);
    return reply.code(201).send(rule);
  });

  app.patch("/api/autofill-rules/:id", {
    schema: {
      tags: ["autofill"],
      summary: "Update an autofill rule",
      description: "Partial update. Array fields replace the rule's whole list.",
      params: ruleParams,
      body: describeFrom(updateRuleBody, "AutofillRule", ruleFieldDocs),
    },
    config: docs.update,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const rule = await updateAutofillRule(id, req.body as UpdateAutofillRuleInput);
    if (!rule) throw new NotFoundError("Autofill rule");
    return rule;
  });

  app.delete("/api/autofill-rules/:id", {
    schema: {
      tags: ["autofill"],
      summary: "Delete an autofill rule",
      description: "Bookmarks it already changed keep their values.",
      params: ruleParams,
    },
    config: docs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteAutofillRule(id);
    if (!deleted) throw new NotFoundError("Autofill rule");
    return reply.code(204).send();
  });

  app.get("/api/autofill-rules/:id/backfill", {
    schema: {
      tags: ["autofill"],
      summary: "List bookmarks a rule matches",
      description: "Read-only: every bookmark matching the rule, with whether applying it would change anything and whether the bookmark is exempt.",
      params: ruleParams,
    },
    config: {
      docResponses: {
        200: typeRef("AutofillBackfillResult"),
        400: invalidId,
        404: notFound("Autofill rule"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const result = await getAutofillBackfillEntries(id);
    if (!result) throw new NotFoundError("Autofill rule");
    return result;
  });

  const applyBackfillBody = {
    type: "object",
    required: ["bookmarkIds"],
    additionalProperties: false,
    properties: {
      bookmarkIds: {
        type: "array",
        items: {
          type: "string",
          format: "uuid",
        },
        minItems: 1,
      },
    },
  } as const;

  app.post("/api/autofill-rules/:id/backfill/apply", {
    schema: {
      tags: ["autofill"],
      summary: "Apply a rule to existing bookmarks",
      description: "Applies the rule's values to the given bookmarks. Conditions are re-checked: bookmarks that don't match, or are already up to date, are skipped.",
      params: ruleParams,
      body: describeFrom(applyBackfillBody, "AutofillApplyInput"),
    },
    config: {
      docResponses: {
        200: typeRef("AutofillApplyResult"),
        400: validationError,
        404: notFound("Autofill rule"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const result = await applyAutofillBackfill(id, req.body as AutofillApplyInput);
    if (!result) throw new NotFoundError("Autofill rule");
    return result;
  });

  const exemptBody = {
    type: "object",
    required: ["bookmarkId"],
    additionalProperties: false,
    properties: {
      bookmarkId: {
        type: "string",
        format: "uuid",
      },
    },
  } as const;

  const exemptParams = {
    type: "object",
    required: ["id", "bookmarkId"],
    properties: {
      id: {
        type: "string",
        format: "uuid",
      },
      bookmarkId: {
        type: "string",
        format: "uuid",
      },
    },
  } as const;

  app.post("/api/autofill-rules/:id/exempt", {
    schema: {
      tags: ["autofill"],
      summary: "Exempt a bookmark from a rule's backfill",
      params: ruleParams,
      body: describeProps(exemptBody, {
        bookmarkId: "The bookmark that this rule's backfill should leave alone.",
      }),
    },
    config: {
      docResponses: {
        204: noContent("Exempted. No body."),
        400: validationError,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      bookmarkId,
    } = req.body as { bookmarkId: string };
    await setAutofillExempt(id, bookmarkId);
    return reply.code(204).send();
  });

  app.delete("/api/autofill-rules/:id/exempt/:bookmarkId", {
    schema: {
      tags: ["autofill"],
      summary: "Remove a bookmark's exemption from a rule",
      params: exemptParams,
    },
    config: {
      docResponses: {
        204: noContent("Removed (or there was none). No body."),
        400: invalidId,
      },
    },
  }, async (req, reply) => {
    const {
      id, bookmarkId,
    } = req.params as { id: string;
      bookmarkId: string; };
    await removeAutofillExempt(id, bookmarkId);
    return reply.code(204).send();
  });
}
