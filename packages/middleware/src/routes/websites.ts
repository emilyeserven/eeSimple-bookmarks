import type { FastifyInstance } from "fastify";
import type { CreateWebsiteInput, UpdateWebsiteInput, WebsiteLookup } from "@eesimple/types";
import {
  fetchAndStoreWebsiteFavicon,
  getWebsiteFaviconRow,
  removeWebsiteFavicon,
  resolveWebsiteFaviconUrl,
  setWebsiteFaviconFromBytes,
} from "@/services/websiteFavicons";
import {
  bulkDeleteWebsites,
  bulkUpdateWebsites,
  bulkUpdateWebsiteTags,
  createWebsite,
  deleteWebsite,
  getWebsite,
  getWebsiteTree,
  listRedirectFailureWebsites,
  listWebsites,
  lookupWebsiteByUrl,
  resolveOrCreateWebsiteByUrl,
  updateWebsite,
} from "@/services/websites";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import {
  bulkTagsBody,
  bulkUpdateBody,
  createWebsiteBody,
  lookupQuery,
  resolveWebsiteBody,
  updateWebsiteBody,
  websiteParams,
} from "@/routes/websitesSchema";
import { deleteObject, getObjectStream, isObjectStoreConfigured } from "@/utils/objectStore";
import {
  ImageTooLargeError,
  NoFileUploadedError,
  NotFoundError,
  StorageUnconfiguredError,
  UnsupportedImageError,
  ValidationError,
} from "@/utils/errors";
import { imageGrabErrorReply } from "@/utils/imageGrabError";
import { crudDocs, describeFrom, describeProps, entityImageDocs, errorResponse, listOf, obj, str, typeRef, validationError } from "@/routes/docResponses";

const docs = crudDocs("Website", "Website");
const imageDocs = entityImageDocs("Website", "favicon");
const duplicateDomain = errorResponse("Another website already has this domain (code `duplicateDomain`, `params.domain`).");
const builtIn = errorResponse(
  "Built-in websites can't be deleted, renamed or given another domain (code `builtInImmutable`).",
);
const bulkResults = listOf("BulkBookmarkResult", "One result per id, in request order. Always 200: check each `status`.");
const bulkDocs = {
  docResponses: {
    200: bulkResults,
    400: validationError,
  },
};
const updateWebsiteBodyDoc = describeFrom(updateWebsiteBody, "UpdateWebsiteInput", {
  siteName: "Display name. Refused (403) on a built-in website.",
  domain: "The host, without `www.`. Must be unique. Refused (403) on a built-in website.",
  description: "Free-text description. `null` clears it.",
  shortenedLinks: "Full replacement list of short-link domains this site issues, and how each is expanded. Omit to leave unchanged.",
  paramRules: "Full replacement list of path-scoped query-param whitelists. Omit to leave unchanged.",
});

/** Routes for the built-in Websites taxonomy, mounted under `/api/websites`. */
export async function websiteRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/websites", "websites", bulkDeleteWebsites);

  app.post("/api/websites/bulk", {
    schema: {
      tags: ["websites"],
      summary: "Update several websites",
      description: "Applies one patch to each website. Per-item failures are reported, not thrown.",
      body: describeProps(bulkUpdateBody, {
        ids: "The websites to change.",
        patch: "The same fields as `PATCH /api/websites/{id}`, applied to each website. List fields replace each website's whole list.",
      }),
    },
    config: bulkDocs,
  }, async (req) => {
    const {
      ids, patch,
    } = req.body as { ids: string[];
      patch: UpdateWebsiteInput; };
    return bulkUpdateWebsites(ids, patch);
  });

  app.post("/api/websites/bulk-tags", {
    schema: {
      tags: ["websites"],
      summary: "Add or remove default tags on several websites",
      description: "Changes each website's default tags (applied to new bookmarks from that site).",
      body: describeProps(bulkTagsBody, {
        ids: "The websites to change.",
        tagIds: "Default tags to add to, or remove from, each website. Other default tags are kept.",
        op: "`add` or `remove`.",
      }),
    },
    config: bulkDocs,
  }, async (req) => {
    const {
      ids, tagIds, op,
    } = req.body as { ids: string[];
      tagIds: string[];
      op: "add" | "remove"; };
    return bulkUpdateWebsiteTags(ids, tagIds, op);
  });

  app.get("/api/websites", {
    schema: {
      tags: ["websites"],
      summary: "List websites",
      description: "Every website with its bookmark count and settings. Bookmarks link to a website automatically by URL host.",
    },
    config: docs.list,
  }, async () => listWebsites());

  app.get("/api/websites/tree", {
    schema: {
      tags: ["websites"],
      summary: "Get the website tree",
      description: "Websites with each subdomain nested under its parent domain (`children`).",
    },
    config: {
      docResponses: {
        200: listOf("WebsiteNode", "The top-level websites, each with its children."),
      },
    },
  }, async () => getWebsiteTree());

  app.get("/api/websites/lookup", {
    schema: {
      tags: ["websites"],
      summary: "Look up the website for a URL",
      description: "Read-only: says whether a website exists for the URL's host. Creates nothing.",
      querystring: describeProps(lookupQuery, {
        url: "A full URL. Its host (without `www.`) is looked up.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("WebsiteLookup"),
        400: validationError,
      },
    },
  }, async (req) => {
    const {
      url,
    } = req.query as { url: string };
    const {
      domain, website, shortener,
    } = await lookupWebsiteByUrl(url);
    const result: WebsiteLookup = {
      domain,
      exists: website !== null,
      siteName: website?.siteName ?? null,
      mediaTypeId: website?.mediaTypeId ?? null,
      shortener,
    };
    return result;
  });

  // Lookup-or-create a website by full URL, returning the id + slug the browser extension needs to
  // attach a fill rule and deep-link to its editor — so "Find a selector" works on a site the user
  // hasn't set up yet. Creates a bare record (via the same primitive as bookmark-create) when absent.
  app.post("/api/websites/resolve", {
    schema: {
      tags: ["websites"],
      summary: "Find or create the website for a URL",
      description: "Returns the website for the URL's host, creating a bare one when there is none.",
      body: describeProps(resolveWebsiteBody, {
        url: "A full URL. Its website is returned, and created first if there is none.",
      }),
    },
    config: {
      docResponses: {
        200: obj("The website (existing or just created).", {
          id: str("Website id."),
          slug: str("Website slug."),
          siteName: str("Display name."),
          extensionFillRules: listOf("WebsiteExtensionFillRule", "The site's browser-extension fill rules."),
        }),
        400: errorResponse("No website could be derived from the URL (code `validation`)."),
      },
    },
  }, async (req) => {
    const {
      url,
    } = req.body as { url: string };
    const website = await resolveOrCreateWebsiteByUrl(url);
    if (!website) throw new ValidationError("Could not resolve a website for that URL");
    return {
      id: website.id,
      slug: website.slug,
      siteName: website.siteName,
      extensionFillRules: website.extensionFillRules,
    };
  });

  app.get("/api/websites/redirect-failures", {
    schema: {
      tags: ["websites"],
      summary: "List websites whose redirects failed",
      description: "Websites flagged `redirectResolutionFailure`, each with the bookmarks whose short links couldn't be expanded.",
    },
    config: {
      docResponses: {
        200: listOf("RedirectFailureWebsite", "Flagged websites with their affected bookmarks."),
      },
    },
  }, async () => listRedirectFailureWebsites());

  app.post("/api/websites", {
    schema: {
      tags: ["websites"],
      summary: "Create a website",
      description: "Usually unnecessary: saving a bookmark creates its website. Use this to set one up ahead of time.",
      body: describeFrom(createWebsiteBody, "CreateWebsiteInput", {
        domain: "The host, e.g. `example.com`. `www.` is stripped and it is lowercased. Must be unique.",
        siteName: "Display name. Defaults to the domain.",
        description: "Free-text description.",
        shortenedLinks: "Short-link domains this site issues, and how each is expanded.",
        paramRules: "Path-scoped query-param whitelists.",
      }),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        400: errorResponse("Schema validation failed, or the domain is empty after trimming (code `validation`)."),
        409: duplicateDomain,
      },
    },
  }, async (req, reply) => {
    const website = await createWebsite(req.body as CreateWebsiteInput);
    return reply.code(201).send(website);
  });

  app.patch("/api/websites/:id", {
    schema: {
      tags: ["websites"],
      summary: "Update a website",
      description: "Partial update. Every list field (tags, social links, fill rules, …) REPLACES the whole list: read the website first and send the full list back.",
      params: websiteParams,
      body: updateWebsiteBodyDoc,
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        403: builtIn,
        409: duplicateDomain,
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const website = await updateWebsite(id, req.body as UpdateWebsiteInput);
    if (!website) throw new NotFoundError("Website");
    return website;
  });

  app.delete("/api/websites/:id", {
    schema: {
      tags: ["websites"],
      summary: "Delete a website",
      description: "Deletes a website and its favicon. Its bookmarks stay, unlinked.",
      params: websiteParams,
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
    // Read the favicon row before deleting: the row cascades away with the website, but its bytes
    // live under an object-storage prefix the Gallery reconciliation doesn't cover, so capture the
    // key now and drop the object after a confirmed delete (best-effort) to avoid leaking it.
    const faviconRow = await getWebsiteFaviconRow(id);
    const deleted = await deleteWebsite(id);
    if (!deleted) throw new NotFoundError("Website");
    if (faviconRow) await deleteObject(faviconRow.objectKey).catch(() => undefined);
    return reply.code(204).send();
  });

  // Upload a favicon for a website (multipart). Replaces any existing one.
  app.post("/api/websites/:id/image", {
    schema: {
      tags: ["websites"],
      summary: "Upload a website's favicon",
      description: "Multipart upload of one image file. Replaces any existing favicon.",
      params: websiteParams,
      consumes: ["multipart/form-data"],
    },
    config: imageDocs.upload,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    let bytes: Buffer;
    try {
      const file = await req.file();
      if (!file) {
        throw new NoFileUploadedError();
      }
      bytes = await file.toBuffer();
    }
    catch (err) {
      // @fastify/multipart throws this when the upload exceeds the configured size limit.
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw new ImageTooLargeError();
      }
      throw err;
    }
    const result = await setWebsiteFaviconFromBytes(id, bytes);
    if (result === "not_found") {
      throw new NotFoundError("Website");
    }
    if (result === "bad_image") {
      throw new UnsupportedImageError();
    }
    return reply.code(201).send(result);
  });

  // Auto-capture: fetch the site's favicon (from its homepage) and store it.
  app.post("/api/websites/:id/image/auto", {
    schema: {
      tags: ["websites"],
      summary: "Fetch and store a website's favicon",
      description: "Fetches the favicon from the site's homepage and stores it, replacing any existing one.",
      params: websiteParams,
    },
    config: imageDocs.auto,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await fetchAndStoreWebsiteFavicon(id);
    if (result === "not_found") {
      throw new NotFoundError("Website");
    }
    if (typeof result === "string") {
      // Sanctioned discriminated-result → reply.code mapping: emit the standard error envelope shape.
      return reply.code(502).send(imageGrabErrorReply(result, "favicon"));
    }
    return reply.code(201).send(result);
  });

  // Preview the site's source favicon URL WITHOUT storing it, so the client can show the NEW favicon
  // before applying. Resolves the same candidate `POST /:id/image/auto` would grab.
  app.get("/api/websites/:id/image/source-preview", {
    schema: {
      tags: ["websites"],
      summary: "Preview the favicon auto-capture would grab",
      params: websiteParams,
    },
    config: imageDocs.sourcePreview,
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const website = await getWebsite(id);
    if (!website) {
      throw new NotFoundError("Website");
    }
    return {
      imageUrl: await resolveWebsiteFaviconUrl(id),
    };
  });

  // Remove a website's favicon.
  app.delete("/api/websites/:id/image", {
    schema: {
      tags: ["websites"],
      summary: "Remove a website's favicon",
      params: websiteParams,
    },
    config: imageDocs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const removed = await removeWebsiteFavicon(id);
    if (!removed) {
      throw new NotFoundError("Favicon", "No favicon to delete");
    }
    return reply.code(204).send();
  });

  // Serve a website's favicon bytes by streaming them from object storage. The `?v=` version param
  // makes the response safe to cache immutably — a replaced favicon gets a new URL.
  app.get("/api/websites/:id/image", {
    schema: {
      tags: ["websites"],
      summary: "Get a website's favicon image",
      description: "Streams the stored favicon bytes.",
      params: websiteParams,
    },
    config: imageDocs.serve,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const row = await getWebsiteFaviconRow(id);
    if (!row) {
      throw new NotFoundError("Favicon", "No favicon");
    }
    const object = await getObjectStream(row.objectKey);
    if (!object) {
      throw new NotFoundError("Favicon", "No favicon");
    }
    reply.header("Content-Type", row.contentType);
    reply.header("Cache-Control", "public, max-age=31536000, immutable");
    return reply.send(object.body);
  });
}
