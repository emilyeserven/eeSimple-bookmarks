import type { FastifyInstance } from "fastify";
import type { CreateYouTubeChannelInput, UpdateYouTubeChannelInput } from "@eesimple/types";
import { getChannelImageAutoFetchJobStatus, setChannelImageAutoFetchJobStatus } from "@/services/channelImageAutoFetchState";
import {
  bulkBackfillChannelImages,
  countMissingChannelImages,
  fetchAndStoreChannelImage,
  getYouTubeChannelImageRow,
  removeYouTubeChannelImage,
  resolveChannelAvatarUrl,
  setYouTubeChannelImageFromBytes,
} from "@/services/youtubeChannelImages";
import {
  bulkDeleteYouTubeChannels,
  createYouTubeChannel,
  deleteYouTubeChannel,
  getYouTubeChannel,
  listYouTubeChannels,
  updateYouTubeChannel,
} from "@/services/youtubeChannels";
import { labeledWebsitesSchema } from "@/routes/labeledWebsitesSchema";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { deleteObject, getObjectStream, isObjectStoreConfigured } from "@/utils/objectStore";
import { AppError, ImageTooLargeError, NoFileUploadedError, NotFoundError, StorageUnconfiguredError } from "@/utils/errors";
import { imageGrabErrorReply } from "@/utils/imageGrabError";
import { crudDocs, describeFrom, entityImageDocs, errorResponse, num, obj, typeRef } from "@/routes/docResponses";

const channelParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const updateChannelBody = {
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
    selfIds: {
      type: "array",
      items: {
        type: "string",
        minLength: 1,
      },
    },
    categoryId: {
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
    websiteIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
    groupIds: {
      type: "array",
      items: {
        type: "string",
        format: "uuid",
      },
    },
    labeledWebsites: labeledWebsitesSchema,
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const createChannelBody = {
  type: "object",
  required: ["channelUrl", "name"],
  additionalProperties: false,
  properties: {
    channelUrl: {
      type: "string",
      minLength: 1,
    },
    name: {
      type: "string",
      minLength: 1,
    },
    description: {
      type: ["string", "null"],
    },
  },
} as const;

const docs = crudDocs("YouTubeChannel", "Channel");
const imageDocs = entityImageDocs("Channel", "avatar");
const noStorage = errorResponse("Object storage isn't configured on this server (code `storageUnconfigured`).");
const duplicateName = errorResponse("Another channel already has this name (code `duplicateName`).");

/** Routes for the built-in YouTube Channels taxonomy, mounted under `/api/youtube-channels`. */
export async function youtubeChannelRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/youtube-channels", "youtube-channels", bulkDeleteYouTubeChannels);

  app.get("/api/youtube-channels", {
    schema: {
      tags: ["youtube-channels"],
      summary: "List YouTube channels",
      description: "Every channel with its bookmark count and defaults. Channels are created automatically when a YouTube video is bookmarked.",
    },
    config: docs.list,
  }, async () => listYouTubeChannels());

  // Count of channels currently missing an avatar — backs the Backfill settings page so it doesn't
  // need to fetch the full channel list client-side just to display a count.
  app.get("/api/youtube-channels/missing-image-count", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Count channels with no avatar",
    },
    config: {
      docResponses: {
        200: obj("How many channels have no stored avatar.", {
          count: num("Channels missing an avatar."),
        }),
      },
    },
  }, async () => ({
    count: await countMissingChannelImages(),
  }));

  // Bulk backfill: start a background job that fetches avatars for every channel currently
  // missing one, batched to avoid rate-limiting. A second POST while a job is running returns 409.
  app.post("/api/youtube-channels/backfill-images", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Start fetching avatars for every channel missing one",
      description: "Starts a background job and returns at once (202). Poll `GET /api/youtube-channels/backfill-images/status` until `status` is `done`.",
    },
    config: {
      docResponses: {
        202: typeRef("AutoFetchJobStatus", "Started. The job's status (`running`)."),
        409: errorResponse("A backfill job is already running (code `conflict`)."),
        503: noStorage,
      },
    },
  }, async (_req, reply) => {
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    if (getChannelImageAutoFetchJobStatus().status === "running") {
      throw new AppError("A channel-image backfill job is already in progress", "conflict", 409);
    }

    setChannelImageAutoFetchJobStatus({
      status: "running",
      totalCount: 0,
      processedCount: 0,
    });
    void bulkBackfillChannelImages((processed, total) => {
      setChannelImageAutoFetchJobStatus({
        status: "running",
        totalCount: total,
        processedCount: processed,
      });
    }).then((result) => {
      setChannelImageAutoFetchJobStatus({
        status: "done",
        ...result,
      });
    }).catch(() => {
      setChannelImageAutoFetchJobStatus({
        status: "idle",
      });
    });

    return reply.code(202).send(getChannelImageAutoFetchJobStatus());
  });

  // Return the current status of the background channel-image backfill job.
  app.get("/api/youtube-channels/backfill-images/status", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Get the avatar backfill job's status",
    },
    config: {
      docResponses: {
        200: typeRef("AutoFetchJobStatus"),
        503: noStorage,
      },
    },
  }, async () => {
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    return getChannelImageAutoFetchJobStatus();
  });

  app.post("/api/youtube-channels", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Create a YouTube channel",
      description: "Usually unnecessary: bookmarking a video creates its channel. The channel key comes from `channelUrl`.",
      body: describeFrom(createChannelBody, "CreateYouTubeChannelInput", {
        description: "Free-text description.",
      }),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        400: errorResponse("Schema validation failed, or `channelUrl` isn't a YouTube channel URL (code `validation`)."),
        409: errorResponse("A channel with this key already exists (code `duplicateChannelKey`)."),
      },
    },
  }, async (req, reply) => {
    // A duplicate throws `DuplicateChannelKeyError` (409, code `duplicateChannelKey`) from the
    // service and is serialized centrally — the client translates the code (don't reword it here).
    const channel = await createYouTubeChannel(req.body as CreateYouTubeChannelInput);
    return reply.code(201).send(channel);
  });

  app.patch("/api/youtube-channels/:id", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Update a YouTube channel",
      description: "Partial update. List fields (`selfIds`, `tagIds`, `websiteIds`, `groupIds`, `labeledWebsites`) REPLACE the whole list.",
      params: channelParams,
      body: describeFrom(updateChannelBody, "UpdateYouTubeChannelInput", {
        name: "New display name; must be unique among channels.",
        description: "Free-text description. `null` clears it.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        409: duplicateName,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const channel = await updateYouTubeChannel(id, req.body as UpdateYouTubeChannelInput);
    if (!channel) throw new NotFoundError("Channel");
    return channel;
  });

  app.delete("/api/youtube-channels/:id", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Delete a YouTube channel",
      description: "Deletes the channel and its avatar. Its bookmarks stay, unlinked.",
      params: channelParams,
    },
    config: docs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    // Read the avatar row before deleting (it cascades away with the channel), then drop its bytes
    // after a confirmed delete — its object-storage prefix isn't covered by the Gallery
    // reconciliation, so without this the object would leak. Best-effort.
    const avatarRow = await getYouTubeChannelImageRow(id);
    const deleted = await deleteYouTubeChannel(id);
    if (!deleted) throw new NotFoundError("Channel");
    if (avatarRow) await deleteObject(avatarRow.objectKey).catch(() => undefined);
    return reply.code(204).send();
  });

  // Upload an avatar for a channel (multipart). Replaces any existing one.
  app.post("/api/youtube-channels/:id/image", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Upload a channel's avatar",
      description: "Multipart upload of one image file. Replaces any existing avatar.",
      params: channelParams,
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
    const result = await setYouTubeChannelImageFromBytes(id, bytes);
    if (result === "not_found") {
      throw new NotFoundError("Channel");
    }
    // Sanctioned discriminated-result → reply.code mapping: emit the standard error envelope shape.
    if (typeof result === "object" && "code" in result) {
      return reply.code(415).send({
        message: "Unsupported or invalid image",
        code: result.code,
        statusCode: 415,
      });
    }
    return reply.code(201).send(result);
  });

  // Auto-capture: fetch the channel's avatar (its channel-page `og:image`) and store it.
  app.post("/api/youtube-channels/:id/image/auto", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Fetch and store a channel's avatar",
      description: "Fetches the avatar from the channel's public page (its `og:image`) and stores it. YouTube often blocks this (502 `blocked`): retry later.",
      params: channelParams,
    },
    config: imageDocs.auto,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await fetchAndStoreChannelImage(id);
    if (result === "not_found") {
      throw new NotFoundError("Channel");
    }
    // Sanctioned discriminated-result → reply.code mapping (external avatar fetch failed): emit the
    // standard error envelope shape via the shared helper.
    if (typeof result === "object" && "code" in result) {
      return reply.code(502).send(imageGrabErrorReply(result.code, "avatar"));
    }
    if (typeof result === "string") {
      return reply.code(502).send(imageGrabErrorReply(result, "avatar"));
    }
    return reply.code(201).send(result);
  });

  // Preview the channel's source avatar URL WITHOUT storing it, so the client can show the NEW
  // avatar before applying. Resolves the same candidate `POST /:id/image/auto` would grab.
  app.get("/api/youtube-channels/:id/image/source-preview", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Preview the avatar auto-capture would grab",
      params: channelParams,
    },
    config: imageDocs.sourcePreview,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const channel = await getYouTubeChannel(id);
    if (!channel) {
      throw new NotFoundError("Channel");
    }
    return {
      imageUrl: await resolveChannelAvatarUrl(id),
    };
  });

  // Remove a channel's avatar.
  app.delete("/api/youtube-channels/:id/image", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Remove a channel's avatar",
      params: channelParams,
    },
    config: imageDocs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const removed = await removeYouTubeChannelImage(id);
    if (!removed) {
      throw new NotFoundError("Avatar", "No avatar to delete");
    }
    return reply.code(204).send();
  });

  // Serve a channel's avatar bytes by streaming them from object storage. The `?v=` version param
  // makes the response safe to cache immutably — a replaced avatar gets a new URL.
  app.get("/api/youtube-channels/:id/image", {
    schema: {
      tags: ["youtube-channels"],
      summary: "Get a channel's avatar image",
      description: "Streams the stored avatar bytes.",
      params: channelParams,
    },
    config: imageDocs.serve,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const row = await getYouTubeChannelImageRow(id);
    if (!row) {
      throw new NotFoundError("Avatar", "No avatar");
    }
    const object = await getObjectStream(row.objectKey);
    if (!object) {
      throw new NotFoundError("Avatar", "No avatar");
    }
    reply.header("Content-Type", row.contentType);
    reply.header("Cache-Control", "public, max-age=31536000, immutable");
    return reply.send(object.body);
  });
}
