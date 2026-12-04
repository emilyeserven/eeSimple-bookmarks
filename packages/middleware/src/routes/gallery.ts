import type { FastifyInstance } from "fastify";
import type { AttachOrphanInput } from "@eesimple/types";
import { bulkAutoFetchImages, bulkAutoFetchWithScreenshotFallback, setBookmarkImage } from "@/services/bookmarkImages";
import { deleteOrphans, forgetManifestObject, getCatalog, MANAGED_PREFIX, scanBucket, verifyIsOrphan } from "@/services/gallery";
import { getAutoFetchJobStatus, getScreenshotFallbackJobStatus, setAutoFetchJobStatus, setScreenshotFallbackJobStatus } from "@/services/imageAutoFetchState";
import { deleteObject, getObjectBytes, getObjectStream, isObjectStoreConfigured } from "@/utils/objectStore";
import { AppError, NotFoundError, StorageUnconfiguredError, ValidationError } from "@/utils/errors";
import { describeFrom, describeProps, errorResponse, typeRef, validationError } from "@/routes/docResponses";

const deleteOrphansBody = {
  type: "object",
  required: ["keys"],
  additionalProperties: false,
  properties: {
    keys: {
      type: "array",
      items: {
        type: "string",
        minLength: 1,
      },
    },
  },
} as const;

const attachBody = {
  type: "object",
  required: ["key", "bookmarkId"],
  additionalProperties: false,
  properties: {
    key: {
      type: "string",
      minLength: 1,
    },
    bookmarkId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const imageQuery = {
  type: "object",
  required: ["key"],
  additionalProperties: false,
  properties: {
    key: {
      type: "string",
      minLength: 1,
    },
  },
} as const;

const noStorage = errorResponse("Object storage isn't configured on this server (code `storageUnconfigured`).");
const jobRunning = errorResponse("An auto-fetch job is already running (code `conflict`).");
const startedDocs = {
  docResponses: {
    202: typeRef("AutoFetchJobStatus", "Started. The job's status (`running`)."),
    409: jobRunning,
    503: noStorage,
  },
};
const statusDocs = {
  docResponses: {
    200: typeRef("AutoFetchJobStatus"),
    503: noStorage,
  },
};

/** Routes for the Gallery: the bucket manifest, scan/reconcile, orphan cleanup, and by-key serving. */
export async function galleryRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/gallery", {
    schema: {
      tags: ["gallery"],
      summary: "List stored images",
      description: "Every stored image object, split into ones linked to a bookmark and orphans (left behind by deleted bookmarks), with the storage quota.",
    },
    config: {
      docResponses: {
        200: typeRef("GalleryCatalog"),
        503: noStorage,
      },
    },
  }, async () => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    return getCatalog();
  });

  app.post("/api/gallery/scan", {
    schema: {
      tags: ["gallery"],
      summary: "Rescan the storage bucket",
      description: "Reconciles the catalog with what's actually in storage and returns the refreshed catalog with counts.",
    },
    config: {
      docResponses: {
        200: typeRef("GalleryScanResult"),
        503: noStorage,
      },
    },
  }, async () => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    return scanBucket();
  });

  app.delete("/api/gallery/orphans", {
    schema: {
      tags: ["gallery"],
      summary: "Delete orphaned images",
      description: "Permanently deletes the given orphan objects from storage.",
      body: describeProps(deleteOrphansBody, {
        keys: "Object-storage keys of orphans to delete, from `GET /api/gallery`. Keys that aren't orphans are skipped.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("DeleteOrphansResult"),
        400: validationError,
        503: noStorage,
      },
    },
  }, async (req) => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    const {
      keys,
    } = req.body as { keys: string[] };
    return deleteOrphans(keys);
  });

  // Re-link an orphaned object to a bookmark. Downloads the orphan's bytes, re-processes and stores
  // them under the bookmark's canonical key, then removes the old orphan. Orchestrated here rather
  // than in the gallery service to avoid a circular import with bookmarkImages.
  app.post("/api/gallery/attach", {
    schema: {
      tags: ["gallery"],
      summary: "Attach an orphaned image to a bookmark",
      description: "Stores the orphan as the bookmark's image and removes the orphan object.",
      body: describeFrom(attachBody, "AttachOrphanInput"),
    },
    config: {
      docResponses: {
        200: typeRef("BookmarkImage", "Stored. The bookmark's new image."),
        400: errorResponse("Schema validation failed, or the key is outside the managed prefix (code `validation`)."),
        404: errorResponse("The bookmark doesn't exist (code `notFound`)."),
        409: errorResponse("The object isn't an orphan, or isn't in the catalog (code `conflict`)."),
        415: errorResponse("The stored object isn't a valid image (code `unsupportedImage`)."),
        502: errorResponse("The object is missing from storage (code `internal`)."),
        503: noStorage,
      },
    },
  }, async (req) => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    const {
      key, bookmarkId,
    } = req.body as AttachOrphanInput;

    if (!key.startsWith(MANAGED_PREFIX)) {
      throw new ValidationError("Invalid key");
    }

    const isOrphan = await verifyIsOrphan(key);
    if (!isOrphan) {
      throw new AppError("Image is not an orphan or does not exist in the manifest", "conflict", 409);
    }

    const bytes = await getObjectBytes(key);
    if (!bytes) {
      throw new AppError("Object is missing from storage", "internal", 502);
    }

    const result = await setBookmarkImage(bookmarkId, bytes, "upload");
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "bad_image") {
      throw new AppError("Stored object is not a valid image", "unsupportedImage", 415);
    }

    // Remove the old orphan key when it differs from the bookmark's canonical key.
    const canonicalKey = `${MANAGED_PREFIX}${bookmarkId}.webp`;
    if (key !== canonicalKey) {
      await deleteObject(key);
      await forgetManifestObject(key);
    }

    return result;
  });

  // Bulk auto-fetch: start a background job and return immediately.
  // A second POST while a job is running returns 409.
  app.post("/api/gallery/auto-fetch", {
    schema: {
      tags: ["gallery"],
      summary: "Fetch preview images for every bookmark missing one",
      description: "Starts a background job and returns at once (202). Poll `GET /api/gallery/auto-fetch/status`.",
    },
    config: startedDocs,
  }, async (_req, reply) => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    if (getAutoFetchJobStatus().status === "running" || getScreenshotFallbackJobStatus().status === "running") {
      throw new AppError("An auto-fetch job is already in progress", "conflict", 409);
    }

    // Kick off the job in the background without awaiting.
    setAutoFetchJobStatus({
      status: "running",
      totalCount: 0,
      processedCount: 0,
    });
    void bulkAutoFetchImages((processed, total) => {
      setAutoFetchJobStatus({
        status: "running",
        totalCount: total,
        processedCount: processed,
      });
    }).then((result) => {
      setAutoFetchJobStatus({
        status: "done",
        ...result,
      });
    }).catch(() => {
      setAutoFetchJobStatus({
        status: "idle",
      });
    });

    return reply.code(202).send(getAutoFetchJobStatus());
  });

  // Return the current status of the background auto-fetch job.
  app.get("/api/gallery/auto-fetch/status", {
    schema: {
      tags: ["gallery"],
      summary: "Get the image auto-fetch job's status",
    },
    config: statusDocs,
  }, async () => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    return getAutoFetchJobStatus();
  });

  // Bulk auto-fetch with screenshot fallback: try og:image first; if that fails, capture a
  // screenshot. A second POST while a job is running (either this or the plain auto-fetch) returns
  // 409.
  app.post("/api/gallery/auto-fetch-screenshot-fallback", {
    schema: {
      tags: ["gallery"],
      summary: "Fetch images for every bookmark missing one, with screenshots as fallback",
      description: "Like `POST /api/gallery/auto-fetch`, but takes a screenshot when the page has no preview image. Background job (202); poll its `/status`.",
    },
    config: startedDocs,
  }, async (_req, reply) => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    if (getAutoFetchJobStatus().status === "running" || getScreenshotFallbackJobStatus().status === "running") {
      throw new AppError("An auto-fetch job is already in progress", "conflict", 409);
    }

    setScreenshotFallbackJobStatus({
      status: "running",
      totalCount: 0,
      processedCount: 0,
    });
    void bulkAutoFetchWithScreenshotFallback((processed, total) => {
      setScreenshotFallbackJobStatus({
        status: "running",
        totalCount: total,
        processedCount: processed,
      });
    }).then((result) => {
      setScreenshotFallbackJobStatus({
        status: "done",
        ...result,
      });
    }).catch(() => {
      setScreenshotFallbackJobStatus({
        status: "idle",
      });
    });

    return reply.code(202).send(getScreenshotFallbackJobStatus());
  });

  // Return the current status of the screenshot-fallback bulk auto-fetch job.
  app.get("/api/gallery/auto-fetch-screenshot-fallback/status", {
    schema: {
      tags: ["gallery"],
      summary: "Get the screenshot-fallback job's status",
    },
    config: statusDocs,
  }, async () => {
    if (!isObjectStoreConfigured()) throw new StorageUnconfiguredError();
    return getScreenshotFallbackJobStatus();
  });

  // Serve an arbitrary object by key so orphan thumbnails (which have no bookmark) can be previewed.
  // Guarded to the managed prefix so this can't be used to read outside the app's own objects.
  app.get("/api/gallery/image", {
    schema: {
      tags: ["gallery"],
      summary: "Get a stored image by key",
      description: "Streams any managed object, including orphans with no bookmark.",
      querystring: describeProps(imageQuery, {
        key: "Object-storage key, from `GET /api/gallery`. Must be under the app's managed prefix.",
      }),
    },
    config: {
      docResponses: {
        200: {
          description: "The object bytes.",
          type: "string",
          format: "binary",
        },
        400: errorResponse("The key is outside the managed prefix (code `validation`)."),
        404: errorResponse("No object has that key (code `notFound`)."),
      },
    },
  }, async (req, reply) => {
    const {
      key,
    } = req.query as { key: string };
    if (!key.startsWith(MANAGED_PREFIX)) {
      throw new ValidationError("Invalid key");
    }
    const object = await getObjectStream(key);
    if (!object) {
      throw new NotFoundError("Item", "Not found");
    }
    if (object.contentType) reply.header("Content-Type", object.contentType);
    reply.header("Cache-Control", "private, max-age=60");
    return reply.send(object.body);
  });
}
