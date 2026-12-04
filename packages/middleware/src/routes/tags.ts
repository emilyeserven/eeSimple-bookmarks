import type { FastifyInstance } from "fastify";
import type {
  CreateTagInput,
  TagReparentPlanInput,
  UpdateTagInput,
} from "@eesimple/types";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import {
  applyTagReparentPlan,
  bulkDeleteTags,
  bulkReparentTags,
  createTag,
  deleteTag,
  getTagTree,
  listTags,
  removeTagBookmarkAssociations,
  updateTag,
} from "@/services/tags";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, errorResponse, invalidId, listOf, noContent, notFound, typeRef, validationError } from "@/routes/docResponses";

const tagParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const deleteTagQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    reassignTo: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createTagBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    parentId: {
      type: ["string", "null"],
      format: "uuid",
    },
    description: {
      type: ["string", "null"],
    },
  },
} as const;

const updateTagBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    ...createTagBody.properties,
    editableOnCard: {
      type: "boolean",
    },
    excludeFromBackfill: {
      type: "boolean",
    },
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

// `parentId` must be declared AND required here: the body is `additionalProperties: false`, so an
// undeclared field would be silently stripped by AJV's `removeAdditional` and read as `undefined`
// (which `updateTag` treats as "no change") — see the add-endpoint skill.
const bulkReparentBody = {
  type: "object",
  required: ["ids", "parentId"],
  additionalProperties: false,
  properties: {
    ids: {
      type: "array",
      minItems: 1,
      items: {
        type: "string",
        format: "uuid",
      },
    },
    parentId: {
      type: ["string", "null"],
      format: "uuid",
    },
  },
} as const;

// Every nested field must be declared: the bodies are `additionalProperties: false`, so AJV's
// `removeAdditional` would silently strip any undeclared prop (see the add-endpoint skill). `parentId`
// carries no `format: "uuid"` — a move's parent may be a `tempId` (an arbitrary AI-coined string) or an
// existing id, and the service resolves/skips unknowns per-item rather than 400-ing the whole plan.
const reparentPlanBody = {
  type: "object",
  required: ["newTags", "moves"],
  additionalProperties: false,
  properties: {
    newTags: {
      type: "array",
      items: {
        type: "object",
        required: ["tempId", "name", "parentId"],
        additionalProperties: false,
        properties: {
          tempId: {
            type: "string",
            minLength: 1,
          },
          name: {
            type: "string",
            minLength: 1,
          },
          parentId: {
            type: ["string", "null"],
          },
        },
      },
    },
    moves: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "parentId"],
        additionalProperties: false,
        properties: {
          id: {
            type: "string",
            minLength: 1,
          },
          parentId: {
            type: ["string", "null"],
          },
        },
      },
    },
  },
} as const;

const docs = crudDocs("Tag", "Tag");
const tagCycle = errorResponse("The new parent is the tag itself or one of its descendants (code `cycle`).");
const badReassign = errorResponse(
  "`reassignTo` is the tag itself, one of its descendants (they are deleted too), or no tag (code `invalidReassignTarget`).",
);

/** CRUD routes for the tag taxonomy, mounted under `/api/tags`. */
export async function tagRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/tags", "tags", bulkDeleteTags);

  app.post("/api/tags/reparent-plan", {
    schema: {
      tags: ["tags"],
      summary: "Apply a tag reorganization plan",
      description: "Creates the plan's grouping tags, then moves existing tags under them. Failures are per item and never abort the batch: unresolved ids, missing parents and would-be cycles are listed in `notFound`.",
      body: describeProps(reparentPlanBody, {
        newTags: "Grouping tags to create first. Each has a `tempId` you make up, a `name`, and a `parentId` (an existing tag id, another `tempId`, or `null`).",
        moves: "Existing tags to move. `parentId` may be an existing tag id, a `tempId` from `newTags`, or `null` for the top level.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("TagReparentResult"),
        400: validationError,
      },
    },
  }, async req => applyTagReparentPlan(req.body as TagReparentPlanInput));

  app.post("/api/tags/bulk-reparent", {
    schema: {
      tags: ["tags"],
      summary: "Move several tags under one parent",
      description: "Moves each tag under `parentId`. Always 200: a tag that would form a cycle, or doesn't exist, reports its own `error`/`not-found` row.",
      body: describeProps(bulkReparentBody, {
        ids: "The tags to move.",
        parentId: "The new parent for every tag, or `null` for the top level. Required: send `null` explicitly.",
      }),
    },
    config: {
      docResponses: {
        200: listOf("BulkBookmarkResult", "One result per id, in request order. Check each `status`."),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      ids, parentId,
    } = req.body as { ids: string[];
      parentId: string | null; };
    return bulkReparentTags(ids, parentId);
  });

  app.get("/api/tags", {
    schema: {
      tags: ["tags"],
      summary: "List tags",
      description: "Every tag as a flat list, with bookmark counts. Use `parentId` to rebuild the hierarchy, or call `GET /api/tags/tree`.",
    },
    config: docs.list,
  }, async () => listTags());

  app.get("/api/tags/tree", {
    schema: {
      tags: ["tags"],
      summary: "Get the tag tree",
      description: "Every tag nested under its parent (`children`). Roots are the top-level array.",
    },
    config: {
      docResponses: {
        200: listOf("TagNode", "The root tags, each with its descendants nested in `children`."),
      },
    },
  }, async () => getTagTree());

  app.post("/api/tags", {
    schema: {
      tags: ["tags"],
      summary: "Create a tag",
      description: "Creates a tag at the top level, or under `parentId`.",
      body: describeFrom(createTagBody, "Tag"),
    },
    config: docs.create,
  }, async (req, reply) => {
    const tag = await createTag(req.body as CreateTagInput);
    return reply.code(201).send(tag);
  });

  app.patch("/api/tags/:id", {
    schema: {
      tags: ["tags"],
      summary: "Update a tag",
      description: "Partial update: rename, move (`parentId`), describe, or set the card/backfill/favorite flags. Moving changes which bookmarks match ancestor tags.",
      params: tagParams,
      body: describeFrom(updateTagBody, "Tag", {
        parentId: "New parent tag id, or `null` to move to the top level. Omit to leave it where it is.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        400: tagCycle,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const tag = await updateTag(id, req.body as UpdateTagInput);
    if (!tag) throw new NotFoundError("Tag");
    return tag;
  });

  app.delete("/api/tags/:id", {
    schema: {
      tags: ["tags"],
      summary: "Delete a tag and its descendants",
      description: "Deletes the tag AND every descendant tag. Their bookmark links are dropped unless `reassignTo` names a tag to move them onto. To clear a parent tag's own links without deleting its children, use `DELETE /api/tags/{id}/associations`.",
      params: tagParams,
      querystring: describeProps(deleteTagQuery, {
        reassignTo: "Optional tag id. The deleted tag's (and its descendants') bookmarks and section tag references move onto it first. Without it they are dropped.",
      }),
    },
    config: {
      docResponses: {
        ...docs.remove.docResponses,
        400: badReassign,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      reassignTo,
    } = req.query as { reassignTo?: string };
    const deleted = await deleteTag(id, reassignTo);
    if (!deleted) throw new NotFoundError("Tag");
    return reply.code(204).send();
  });

  app.delete("/api/tags/:id/associations", {
    schema: {
      tags: ["tags"],
      summary: "Untag every bookmark from a tag",
      description: "Removes this tag from every bookmark (and from section entries) without deleting the tag. Descendant tags and their links are untouched.",
      params: tagParams,
    },
    config: {
      docResponses: {
        204: noContent("Removed. No body."),
        400: invalidId,
        404: notFound("Tag"),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const removed = await removeTagBookmarkAssociations(id);
    if (!removed) throw new NotFoundError("Tag");
    return reply.code(204).send();
  });
}
