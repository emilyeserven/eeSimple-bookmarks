import type { FastifyInstance } from "fastify";
import {
  addBookmarkImage,
  fetchAndStoreOgImage,
  removeBookmarkImage,
  removeBookmarkImageById,
  removeBookmarkScreenshot,
  setBookmarkImage,
  setMainImage,
  storeBookmarkImagesFromCandidates,
  storeUploadedScreenshot,
  takeAndStoreScreenshot,
} from "@/services/bookmarkImages";
import { queueReelArchive, removeBookmarkReelArchive } from "@/services/reelArchive";
import { importIsbnCover } from "@/services/isbn";
import { importKavitaSeriesCover, kavitaEnabledAsync } from "@/services/kavita";
import { importBookmarkPodcastArtwork, resolveBookmarkPodcastFeedPreview } from "@/services/podcastFeed";
import { importPlexPoster, plexEnabledAsync, resolveBookmarkPlexMetadata } from "@/services/plex";
import { isObjectStoreConfigured } from "@/utils/objectStore";
import { AppError, ImageTooLargeError, MaxImagesReachedError, NoFileUploadedError, NotFoundError, StorageUnconfiguredError, ValidationError } from "@/utils/errors";
import { imageGrabErrorReply } from "@/utils/imageGrabError";
import { bookmarkImageParams, bookmarkParams } from "./bookmarkParamsSchema";
import { importDocs, missingBookmark, noStorage, previewDocs, removeDocs, tooMany, uploadDocs } from "./bookmarkImageDocs";
import { errorResponse, invalidId, listOf, notFound, typeRef, validationError } from "./docResponses";

/** Bookmark image upload, auto-capture, and removal. */
export function registerBookmarkImageRoutes(app: FastifyInstance): void {
  // Upload an image for a bookmark (multipart). Replaces any existing image.
  app.post("/api/bookmarks/:id/image", {
    schema: {
      tags: ["images"],
      summary: "Upload a bookmark's main image",
      description: "Multipart upload of one image file. Replaces the main image.",
      params: bookmarkParams,
      consumes: ["multipart/form-data"],
    },
    config: uploadDocs(),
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
    const result = await setBookmarkImage(id, bytes, "upload");
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "bad_image") {
      throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    }
    return reply.code(201).send(result);
  });

  // Auto-capture: fetch the bookmark page's preview image (og:image) and store it.
  app.post("/api/bookmarks/:id/image/auto", {
    schema: {
      tags: ["images"],
      summary: "Fetch and store a bookmark's preview image",
      description: "Fetches the page's preview image (`og:image`) and stores it.",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        201: typeRef("BookmarkImage", "Stored. The new image."),
        400: invalidId,
        404: missingBookmark,
        502: errorResponse("The image couldn't be fetched. `code` says why: `no_image`, `bad_image`, `blocked` (retry later), `server_error` or `fetch_error`."),
        503: noStorage,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await fetchAndStoreOgImage(id);
    const success = typeof result !== "string";
    req.log[success ? "info" : "warn"](
      {
        bookmarkId: id,
        result: success ? "stored" : result,
      },
      success ? "[image-auto] auto-capture succeeded" : "[image-auto] auto-capture failed",
    );
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (typeof result === "string") {
      // Sanctioned discriminated-result → reply.code mapping: emit the standard error envelope shape.
      return reply.code(502).send(imageGrabErrorReply(result, "preview image"));
    }
    return reply.code(201).send(result);
  });

  // Import the linked Kavita series' cover as the bookmark's main image (keeps other images).
  app.post("/api/bookmarks/:id/kavita-cover", {
    schema: {
      tags: ["images"],
      summary: "Use the linked Kavita series' cover as the main image",
      params: bookmarkParams,
    },
    config: importDocs("The bookmark isn't linked to a Kavita series", "Kavita didn't return the cover"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    if (!(await kavitaEnabledAsync())) {
      throw new StorageUnconfiguredError("Kavita is not configured");
    }
    const result = await importKavitaSeriesCover(id);
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "not_linked") {
      throw new ValidationError("Bookmark is not linked to a Kavita series");
    }
    if (result === "cover_unavailable") {
      throw new AppError("Could not fetch the cover from Kavita", "internal", 502);
    }
    if (result === "too_many") {
      throw new MaxImagesReachedError();
    }
    if (result === "bad_image") {
      throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    }
    return reply.code(201).send(result);
  });

  // Import the linked Plex item's poster as the bookmark's main image (keeps other images).
  app.post("/api/bookmarks/:id/plex-poster", {
    schema: {
      tags: ["images"],
      summary: "Use the linked Plex item's poster as the main image",
      params: bookmarkParams,
    },
    config: importDocs("The bookmark isn't linked to a Plex item", "Plex didn't return the poster"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    if (!(await plexEnabledAsync())) {
      throw new StorageUnconfiguredError("Plex is not configured");
    }
    const result = await importPlexPoster(id);
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "not_linked") {
      throw new ValidationError("Bookmark is not linked to a Plex item");
    }
    if (result === "poster_unavailable") {
      throw new AppError("Could not fetch the poster from Plex", "internal", 502);
    }
    if (result === "too_many") {
      throw new MaxImagesReachedError();
    }
    if (result === "bad_image") {
      throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    }
    return reply.code(201).send(result);
  });

  // Import the cover from the bookmark's stored ISBN/ASIN as its main image (keeps other images).
  app.post("/api/bookmarks/:id/isbn-cover", {
    schema: {
      tags: ["images"],
      summary: "Use the cover for the bookmark's ISBN as the main image",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        ...importDocs("The bookmark has no ISBN/ASIN", "No cover image could be fetched").docResponses,
        404: errorResponse("The bookmark doesn't exist, or no book matches its ISBN/ASIN (code `notFound`)."),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await importIsbnCover(id);
    if (result === "no_isbn") {
      throw new ValidationError("Bookmark has no ISBN/ASIN set");
    }
    if (result === "isbn_not_found") {
      throw new NotFoundError("Book", "No book found for that ISBN/ASIN");
    }
    if (result === "cover_unavailable") {
      throw new AppError("Could not fetch a cover image for that ISBN/ASIN", "internal", 502);
    }
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "too_many") {
      throw new MaxImagesReachedError();
    }
    if (result === "bad_image") {
      throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    }
    return reply.code(201).send(result);
  });

  // Resolve the bookmark's own promoted Plex identity's current Wikidata metadata (native/English
  // name, Wikipedia links) for the "Sync from source" review — never writes. See
  // `resolveBookmarkPlexMetadata` for the bookmark counterpart of the taxonomy `plex-metadata-preview`
  // route.
  app.get("/api/bookmarks/:id/plex-metadata-preview", {
    schema: {
      tags: ["images"],
      summary: "Preview metadata from the linked Plex item",
      description: "Read-only: the current Wikidata names and Wikipedia links for the bookmark's Plex item, for a \"sync from source\" review. Writes nothing.",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        ...previewDocs("The source's current metadata.", "The bookmark isn't linked to a Plex item").docResponses,
        503: noStorage,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!(await plexEnabledAsync())) {
      throw new StorageUnconfiguredError("Plex is not configured");
    }
    const result = await resolveBookmarkPlexMetadata(id);
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "not_linked") {
      throw new ValidationError("Bookmark is not linked to a Plex item");
    }
    return reply.code(200).send(result);
  });

  // Resolve the bookmark's own promoted podcast feed identity's current metadata (name/author/
  // description/artwork/provider links) for the "Sync from source" review — never writes. See
  // `resolveBookmarkPodcastFeedPreview` for the bookmark counterpart of the Podcasts taxonomy's
  // `feed-preview` route.
  app.get("/api/bookmarks/:id/feed-preview", {
    schema: {
      tags: ["images"],
      summary: "Preview metadata from the bookmark's podcast feed",
      description: "Read-only: the feed's current name, author, description, artwork and provider links. Writes nothing.",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        200: typeRef("PodcastFeedResult"),
        400: errorResponse("The bookmark has no usable podcast feed (code `validation`)."),
        404: missingBookmark,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const result = await resolveBookmarkPodcastFeedPreview(id);
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === null) {
      throw new ValidationError("Bookmark has no usable podcast feed source");
    }
    return reply.code(200).send(result);
  });

  // Import the bookmark's own promoted podcast identity's artwork as its main image (keeps other
  // images). The bookmark counterpart of the Podcasts taxonomy's artwork import.
  app.post("/api/bookmarks/:id/podcast-artwork", {
    schema: {
      tags: ["images"],
      summary: "Use the podcast's artwork as the main image",
      params: bookmarkParams,
    },
    config: importDocs("The bookmark has no podcast feed or iTunes id", "No artwork could be fetched"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await importBookmarkPodcastArtwork(id);
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "no_source") {
      throw new ValidationError("Bookmark has no podcast feed or iTunes id set");
    }
    if (result === "artwork_unavailable") {
      throw new AppError("Could not fetch artwork for that podcast", "internal", 502);
    }
    if (result === "too_many") {
      throw new MaxImagesReachedError();
    }
    if (result === "bad_image") {
      throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    }
    return reply.code(201).send(result);
  });

  // Remove a bookmark's image.
  app.delete("/api/bookmarks/:id/image", {
    schema: {
      tags: ["images"],
      summary: "Remove a bookmark's main image",
      params: bookmarkParams,
    },
    config: removeDocs("image"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const removed = await removeBookmarkImage(id);
    if (!removed) {
      throw new NotFoundError("Image", "No image to delete");
    }
    return reply.code(204).send();
  });

  registerBookmarkGalleryRoutes(app);
}

/** Bookmark multi-image gallery, screenshot, and reel-archive routes. */
function registerBookmarkGalleryRoutes(app: FastifyInstance): void {
  // Add an image to a bookmark (multipart), keeping its other images. The first image (or one sent
  // with `?main=1`) becomes the main image.
  app.post("/api/bookmarks/:id/images", {
    schema: {
      tags: ["images"],
      summary: "Add an image to a bookmark",
      description: "Multipart upload of one image file. Keeps the bookmark's other images.",
      params: bookmarkParams,
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: {
          main: {
            type: "boolean",
            description: "Make this the main image. The bookmark's first image is always main.",
          },
          // A tall full-page (scrolling) capture from the extension: width-bound the resize.
          fullPage: {
            type: "boolean",
            description: "The image is a tall full-page capture: resize by width instead of the longest edge.",
          },
        },
      },
      consumes: ["multipart/form-data"],
    },
    config: uploadDocs({
      409: tooMany,
    }),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      main, fullPage,
    } = req.query as { main?: boolean;
      fullPage?: boolean; };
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
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw new ImageTooLargeError();
      }
      throw err;
    }
    const result = await addBookmarkImage(id, bytes, "upload", {
      setMain: main === true,
      fullPage: fullPage === true,
    });
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "too_many") {
      throw new MaxImagesReachedError();
    }
    if (result === "bad_image") {
      throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    }
    return reply.code(201).send(result);
  });

  // Capture images chosen from a URL scan. SSRF-safe: the server re-derives the page's allowed
  // candidates from the bookmark's own stored URL and only stores the requested ones.
  app.post("/api/bookmarks/:id/images/from-candidates", {
    schema: {
      tags: ["images"],
      summary: "Store images picked from a scan",
      description: "Downloads and stores the chosen candidate images. Server-side re-check: only candidates found on the bookmark's own URL are stored.",
      params: bookmarkParams,
      body: {
        type: "object",
        required: ["urls"],
        additionalProperties: false,
        properties: {
          urls: {
            type: "array",
            description: "Image URLs to store, picked from the bookmark page's scan candidates. URLs that aren't candidates for the bookmark's own URL are ignored.",
            items: {
              type: "string",
              format: "uri",
            },
          },
          mainUrl: {
            type: "string",
            format: "uri",
            nullable: true,
            description: "Which of `urls` becomes the main image. Omit to keep the current main.",
          },
        },
      } as const,
    },
    config: {
      docResponses: {
        201: listOf("BookmarkImage", "The images stored."),
        400: validationError,
        404: missingBookmark,
        503: noStorage,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      urls, mainUrl,
    } = req.body as { urls: string[];
      mainUrl?: string | null; };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await storeBookmarkImagesFromCandidates(id, urls, mainUrl ?? null);
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    return reply.code(201).send(result);
  });

  // Make one of a bookmark's images its main/primary image.
  app.post("/api/bookmarks/:id/images/:imageId/main", {
    schema: {
      tags: ["images"],
      summary: "Make one image the main image",
      params: bookmarkImageParams,
    },
    config: {
      docResponses: {
        200: typeRef("BookmarkImage", "The new main image."),
        400: invalidId,
        404: notFound("Image"),
      },
    },
  }, async (req, reply) => {
    const {
      id, imageId,
    } = req.params as { id: string;
      imageId: string; };
    const result = await setMainImage(id, imageId);
    if (result === "not_found") {
      throw new NotFoundError("Image");
    }
    return reply.code(200).send(result);
  });

  // Remove one of a bookmark's images.
  app.delete("/api/bookmarks/:id/images/:imageId", {
    schema: {
      tags: ["images"],
      summary: "Remove one of a bookmark's images",
      params: bookmarkImageParams,
    },
    config: removeDocs("image"),
  }, async (req, reply) => {
    const {
      id, imageId,
    } = req.params as { id: string;
      imageId: string; };
    const removed = await removeBookmarkImageById(id, imageId);
    if (!removed) {
      throw new NotFoundError("Image", "No image to delete");
    }
    return reply.code(204).send();
  });

  // Take an on-demand Browserless screenshot and store it.
  app.post("/api/bookmarks/:id/screenshot", {
    schema: {
      tags: ["images"],
      summary: "Take a screenshot of the bookmark's page",
      description: "Captures the page with the configured screenshot provider (Browserless) and stores it, replacing any existing screenshot. The body is optional.",
      params: bookmarkParams,
      body: {
        type: "object",
        properties: {
          delayMs: {
            type: "integer",
            description: "Wait this long after load before capturing (ms).",
            minimum: 0,
            maximum: 30000,
          },
          width: {
            type: "integer",
            minimum: 200,
            description: "Viewport width. Only used together with `height`.",
            maximum: 3840,
          },
          height: {
            type: "integer",
            minimum: 200,
            description: "Viewport height. Only used together with `width`.",
            maximum: 2160,
          },
          scrollDistance: {
            type: "integer",
            description: "Scroll down this far (px) before capturing.",
            minimum: 0,
            maximum: 10000,
          },
        },
        additionalProperties: false,
      },
    },
    config: {
      docResponses: {
        201: typeRef("BookmarkImage", "Stored. The screenshot."),
        400: validationError,
        404: missingBookmark,
        502: errorResponse("The screenshot couldn't be captured (code `internal`)."),
        503: errorResponse("Object storage or a screenshot provider isn't configured (code `storageUnconfigured`)."),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      delayMs, width, height, scrollDistance,
    } = (req.body ?? {}) as { delayMs?: number;
      width?: number;
      height?: number;
      scrollDistance?: number; };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const viewport = width != null && height != null
      ? {
        width,
        height,
      }
      : undefined;
    const result = await takeAndStoreScreenshot(id, delayMs, viewport, scrollDistance);
    if (result === "not_found") throw new NotFoundError("Bookmark");
    if (result === "not_configured") throw new StorageUnconfiguredError("No screenshot provider configured");
    if (result === "bad_image") throw new AppError("Screenshot could not be captured", "internal", 502);
    return reply.code(201).send(result);
  });

  // Store a screenshot captured client-side by the browser extension (multipart). Unlike the
  // Browserless capture above, this accepts uploaded bytes, so it works on pages behind a login the
  // server can't reach. Replaces any existing screenshot.
  app.post("/api/bookmarks/:id/screenshot/upload", {
    schema: {
      tags: ["images"],
      summary: "Upload a screenshot for a bookmark",
      description: "Multipart upload of a screenshot taken elsewhere (e.g. by the browser extension on a logged-in page). Replaces any existing screenshot.",
      params: bookmarkParams,
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: {
          // A tall full-page (scrolling) capture: width-bound the resize instead of longest edge.
          fullPage: {
            type: "boolean",
            description: "The image is a tall full-page capture: resize by width instead of the longest edge.",
          },
        },
      },
      consumes: ["multipart/form-data"],
    },
    config: uploadDocs(),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      fullPage,
    } = req.query as { fullPage?: boolean };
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
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw new ImageTooLargeError();
      }
      throw err;
    }
    const result = await storeUploadedScreenshot(id, bytes, {
      fullPage: fullPage === true,
    });
    if (result === "not_found") {
      throw new NotFoundError("Bookmark");
    }
    if (result === "bad_image") {
      throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    }
    return reply.code(201).send(result);
  });

  // Remove a bookmark's screenshot.
  app.delete("/api/bookmarks/:id/screenshot", {
    schema: {
      tags: ["images"],
      summary: "Remove a bookmark's screenshot",
      params: bookmarkParams,
    },
    config: removeDocs("screenshot"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const removed = await removeBookmarkScreenshot(id);
    if (!removed) throw new NotFoundError("Screenshot", "No screenshot to delete");
    return reply.code(204).send();
  });

  // Queue a background job to archive a bookmark's Instagram reel video into object storage. Returns
  // immediately (202) with the queued job; progress surfaces in the header indicator and a toast
  // fires on completion (mirrors how imports run). The worker captures and records its own outcome.
  app.post("/api/bookmarks/:id/reel-archive", {
    schema: {
      tags: ["images"],
      summary: "Archive a bookmark's Instagram reel video",
      description: "Queues a background download of the reel and returns at once (202). Poll `GET /api/reel-archive/{jobId}`.",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        202: typeRef("ReelArchiveJob", "Queued."),
        400: invalidId,
        503: noStorage,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const job = await queueReelArchive(id);
    return reply.code(202).send(job);
  });

  // Remove a bookmark's archived reel.
  app.delete("/api/bookmarks/:id/reel-archive", {
    schema: {
      tags: ["images"],
      summary: "Remove a bookmark's archived reel",
      params: bookmarkParams,
    },
    config: removeDocs("reel archive"),
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const removed = await removeBookmarkReelArchive(id);
    if (!removed) throw new NotFoundError("Reel archive", "No reel archive to delete");
    return reply.code(204).send();
  });
}
