import type { FastifyInstance } from "fastify";
import type {
  CreateTaxonomyInput,
  CreateTaxonomyTermInput,
  DemoteTaxonomyInput,
  PromoteTagInput,
  UpdateTaxonomyInput,
  UpdateTaxonomyTermInput,
} from "@eesimple/types";
import {
  bulkDeleteTaxonomies,
  createTaxonomy,
  deleteTaxonomy,
  getTaxonomyBySlug,
  listTaxonomies,
  updateTaxonomy,
} from "@/services/taxonomies";
import {
  bulkDeleteTaxonomyTerms,
  createTaxonomyTerm,
  deleteTaxonomyTerm,
  getTaxonomyTermTree,
  listAllTaxonomyTerms,
  listFavoriteTaxonomyTerms,
  listTaxonomyTerms,
  updateTaxonomyTerm,
} from "@/services/taxonomyTerms";
import { demoteTaxonomy, promoteTagToTaxonomy } from "@/services/taxonomyPromotion";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { NotFoundError } from "@/utils/errors";
import { crudDocs, describeFrom, describeProps, duplicateName, errorResponse, invalidId, listOf, notFound, obj, str, typeRef, validationError } from "@/routes/docResponses";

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

const taxonomyIdParams = {
  type: "object",
  required: ["taxonomyId"],
  properties: {
    taxonomyId: {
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
    },
  },
} as const;

const createTaxonomyBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    slug: {
      type: "string",
    },
    description: {
      type: ["string", "null"],
    },
    hierarchical: {
      type: "boolean",
    },
    singleValue: {
      type: "boolean",
    },
    icon: {
      type: ["string", "null"],
    },
    showInSidebar: {
      type: "boolean",
    },
    customLayout: {
      type: ["boolean", "null"],
    },
    sortOrder: {
      type: "number",
    },
  },
} as const;

const updateTaxonomyBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    slug: {
      type: "string",
    },
    description: {
      type: ["string", "null"],
    },
    hierarchical: {
      type: "boolean",
    },
    singleValue: {
      type: "boolean",
    },
    icon: {
      type: ["string", "null"],
    },
    showInSidebar: {
      type: "boolean",
    },
    hidden: {
      type: ["boolean", "null"],
    },
    customLayout: {
      type: ["boolean", "null"],
    },
    sortOrder: {
      type: "number",
    },
  },
} as const;

const createTermBody = {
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

const updateTermBody = {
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

const promoteBody = {
  type: "object",
  required: ["tagId"],
  additionalProperties: false,
  properties: {
    tagId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const demoteBody = {
  type: "object",
  additionalProperties: false,
  properties: {
    parentTagId: {
      type: "string",
      format: "uuid",
      nullable: true,
    },
  },
} as const;

const docs = crudDocs("Taxonomy", "Taxonomy");
const termDocs = crudDocs("TaxonomyTerm", "Taxonomy term");
const builtIn = errorResponse(
  "Built-in taxonomies (e.g. Genres & Moods) can't be renamed or deleted; hide or demote them instead (code `builtInImmutable`).",
);
const blocked = errorResponse("The conversion is blocked; the message says by what (code `conflict`).");
const termCycle = errorResponse("The new parent is the term itself or one of its descendants (code `cycle`).");

/** CRUD for user-configurable taxonomies, their terms, and promote/demote. Mounted under `/api`. */
export async function taxonomyRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/taxonomies", "taxonomies", bulkDeleteTaxonomies);
  registerBulkDelete(app, "/api/taxonomy-terms", "taxonomies", bulkDeleteTaxonomyTerms, "taxonomy terms");

  app.get("/api/taxonomies", {
    schema: {
      tags: ["taxonomies"],
      summary: "List taxonomies",
      description: "Every user-defined taxonomy (including built-in Genres & Moods and hidden ones) with term and bookmark counts. Terms are under `/api/taxonomies/{taxonomyId}/terms`.",
    },
    config: docs.list,
  }, async () => listTaxonomies());

  app.get("/api/taxonomies/by-slug/:slug", {
    schema: {
      tags: ["taxonomies"],
      summary: "Get a taxonomy by slug",
      params: slugParams,
    },
    config: {
      docResponses: {
        200: typeRef("Taxonomy"),
        404: notFound("Taxonomy"),
      },
    },
  }, async (req) => {
    const {
      slug,
    } = req.params as { slug: string };
    const taxonomy = await getTaxonomyBySlug(slug);
    if (!taxonomy) throw new NotFoundError("Taxonomy");
    return taxonomy;
  });

  app.post("/api/taxonomies", {
    schema: {
      tags: ["taxonomies"],
      summary: "Create a taxonomy",
      body: describeFrom(createTaxonomyBody, "Taxonomy", {
        description: "Free-text description. `null` clears it.",
        slug: "URL-friendly identifier. Defaults to one derived from `name`; made unique.",
        hierarchical: "True = a `parentId` term tree; false = a flat vocabulary. Defaults to false.",
        singleValue: "True = at most one term per bookmark; false = many. Defaults to false.",
      }),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        409: duplicateName("taxonomy"),
      },
    },
  }, async (req, reply) => {
    const taxonomy = await createTaxonomy(req.body as CreateTaxonomyInput);
    return reply.code(201).send(taxonomy);
  });

  app.patch("/api/taxonomies/:id", {
    schema: {
      tags: ["taxonomies"],
      summary: "Update a taxonomy",
      description: "Partial update of its configuration. Built-ins can be hidden and reconfigured but not renamed.",
      params: idParams,
      body: describeFrom(updateTaxonomyBody, "Taxonomy", {
        description: "Free-text description. `null` clears it.",
        name: "New display name. Refused (403) on a built-in.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        403: builtIn,
        409: duplicateName("taxonomy"),
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const taxonomy = await updateTaxonomy(id, req.body as UpdateTaxonomyInput);
    if (!taxonomy) throw new NotFoundError("Taxonomy");
    return taxonomy;
  });

  app.delete("/api/taxonomies/:id", {
    schema: {
      tags: ["taxonomies"],
      summary: "Delete a taxonomy",
      description: "Deletes the taxonomy, ALL of its terms, and every assignment of them (on bookmarks and other entities). To keep the terms as tags, demote it instead.",
      params: idParams,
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
    const deleted = await deleteTaxonomy(id);
    if (!deleted) throw new NotFoundError("Taxonomy");
    return reply.code(204).send();
  });

  app.post("/api/taxonomies/promote-tag", {
    schema: {
      tags: ["taxonomies"],
      summary: "Turn a tag subtree into a taxonomy",
      description: "The tag becomes a new taxonomy, its descendant tags become terms (structure kept), and their bookmark tags move to term assignments. The promoted tags are deleted. Refused (422) when the root tag has bookmarks of its own, or the subtree is used as a default by websites, channels, newsletters, locations, homepage sections, autofill or the blacklist.",
      body: describeProps(promoteBody, {
        tagId: "The tag whose subtree becomes a taxonomy. The tag becomes the taxonomy and its descendants become terms.",
      }),
    },
    config: {
      docResponses: {
        201: typeRef("Taxonomy", "Created. The new taxonomy."),
        400: validationError,
        404: notFound("Tag"),
        422: blocked,
      },
    },
  }, async (req, reply) => {
    const {
      tagId,
    } = req.body as PromoteTagInput;
    const taxonomy = await promoteTagToTaxonomy(tagId);
    if (!taxonomy) throw new NotFoundError("Tag");
    return reply.code(201).send(taxonomy);
  });

  app.post("/api/taxonomies/:id/demote", {
    schema: {
      tags: ["taxonomies"],
      summary: "Turn a taxonomy back into tags",
      description: "The terms become child tags of a parent tag (new, or `parentTagId`), bookmark assignments become bookmark tags, and the taxonomy is deleted. Refused (422) for built-ins and when terms are assigned to non-bookmark entities.",
      params: idParams,
      body: describeProps(demoteBody, {
        parentTagId: "Optional existing tag to put the terms under. Omit for a new tag named after the taxonomy.",
      }),
    },
    config: {
      docResponses: {
        200: obj("Demoted.", {
          parentTagId: str("The tag the terms now sit under."),
        }),
        400: validationError,
        404: notFound("Taxonomy"),
        422: blocked,
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      parentTagId,
    } = req.body as DemoteTaxonomyInput;
    const result = await demoteTaxonomy(id, parentTagId);
    if (!result) throw new NotFoundError("Taxonomy");
    return result;
  });

  // Terms — scoped under a taxonomy for list/tree/create; flat by id for update/delete/bulk.
  app.get("/api/taxonomies/:taxonomyId/terms", {
    schema: {
      tags: ["taxonomies"],
      summary: "List a taxonomy's terms",
      description: "Every term in the taxonomy as a flat list, with bookmark counts. An unknown taxonomy id returns an empty list.",
      params: taxonomyIdParams,
    },
    config: {
      docResponses: {
        200: listOf("TaxonomyTerm", "The taxonomy's terms."),
        400: invalidId,
      },
    },
  }, async (req) => {
    const {
      taxonomyId,
    } = req.params as { taxonomyId: string };
    return listTaxonomyTerms(taxonomyId);
  });

  app.get("/api/taxonomies/:taxonomyId/terms/tree", {
    schema: {
      tags: ["taxonomies"],
      summary: "Get a taxonomy's term tree",
      description: "Terms nested under their parents (`children`).",
      params: taxonomyIdParams,
    },
    config: {
      docResponses: {
        200: listOf("TaxonomyTermNode", "The root terms, each with its descendants."),
        400: invalidId,
      },
    },
  }, async (req) => {
    const {
      taxonomyId,
    } = req.params as { taxonomyId: string };
    return getTaxonomyTermTree(taxonomyId);
  });

  app.post("/api/taxonomies/:taxonomyId/terms", {
    schema: {
      tags: ["taxonomies"],
      summary: "Create a taxonomy term",
      params: taxonomyIdParams,
      body: describeFrom(createTermBody, "TaxonomyTerm", {
        description: "Free-text description. `null` clears it.",
        parentId: "Parent term id, or `null`/omitted for a root term. Only meaningful in a hierarchical taxonomy.",
      }),
    },
    config: {
      docResponses: {
        ...termDocs.create.docResponses,
        409: duplicateName("term under the same parent"),
      },
    },
  }, async (req, reply) => {
    const {
      taxonomyId,
    } = req.params as { taxonomyId: string };
    const term = await createTaxonomyTerm(taxonomyId, req.body as CreateTaxonomyTermInput);
    return reply.code(201).send(term);
  });

  // Literal paths — registered before `/api/taxonomy-terms/:id` so they win over the param route.
  app.get("/api/taxonomy-terms/favorites", {
    schema: {
      tags: ["taxonomies"],
      summary: "List starred taxonomy terms",
      description: "Terms with `isFavorite`, across every taxonomy.",
    },
    config: {
      docResponses: {
        200: listOf("TaxonomyTerm", "The starred terms."),
      },
    },
  }, async () => listFavoriteTaxonomyTerms());

  app.get("/api/taxonomy-terms", {
    schema: {
      tags: ["taxonomies"],
      summary: "List every taxonomy term",
      description: "Every term of every taxonomy, flat. Group by `taxonomyId`.",
    },
    config: termDocs.list,
  }, async () => listAllTaxonomyTerms());

  app.patch("/api/taxonomy-terms/:id", {
    schema: {
      tags: ["taxonomies"],
      summary: "Update a taxonomy term",
      description: "Partial update: rename, move (`parentId`), describe or star.",
      params: idParams,
      body: describeFrom(updateTermBody, "TaxonomyTerm", {
        description: "Free-text description. `null` clears it.",
        parentId: "New parent term id, or `null` for the root. Omit to leave it where it is.",
      }),
    },
    config: {
      docResponses: {
        ...termDocs.update.docResponses,
        400: termCycle,
        409: duplicateName("term under the same parent"),
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const term = await updateTaxonomyTerm(id, req.body as UpdateTaxonomyTermInput);
    if (!term) throw new NotFoundError("Taxonomy term");
    return term;
  });

  app.delete("/api/taxonomy-terms/:id", {
    schema: {
      tags: ["taxonomies"],
      summary: "Delete a taxonomy term and its descendants",
      description: "Deletes the term AND every term under it, and removes them from everything they're assigned to.",
      params: idParams,
    },
    config: termDocs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const deleted = await deleteTaxonomyTerm(id);
    if (!deleted) throw new NotFoundError("Taxonomy term");
    return reply.code(204).send();
  });
}
