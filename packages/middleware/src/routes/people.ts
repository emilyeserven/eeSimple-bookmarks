import type { FastifyInstance } from "fastify";
import type { CreatePersonInput, SocialMediaPlatform, UpdatePersonInput } from "@eesimple/types";
import { SOCIAL_MEDIA_PLATFORMS } from "@eesimple/types";
import {
  adoptChannelImageForPerson,
  adoptWebsiteFaviconForPerson,
  fetchAndStorePersonImage,
  fetchAndStorePersonImageFromSocial,
  getPersonImageRow,
  removePersonImage,
  resolvePersonImageUrl,
  setPersonImageFromBytes,
} from "@/services/personImages";
import {
  bulkDeletePeople,
  createPerson,
  deletePerson,
  detectPersonSocialLinksFromWebsite,
  listPeople,
  personExists,
  updatePerson,
} from "@/services/people";
import { labeledWebsitesSchema } from "@/routes/labeledWebsitesSchema";
import { registerBulkDelete } from "@/routes/bulkDeleteRoute";
import { deleteObject, getObjectStream, isObjectStoreConfigured } from "@/utils/objectStore";
import { AppError, ImageTooLargeError, NoFileUploadedError, NotFoundError, StorageUnconfiguredError, ValidationError } from "@/utils/errors";
import { imageGrabErrorReply } from "@/utils/imageGrabError";
import { crudDocs, describeFrom, describeProps, duplicateName, entityImageDocs, errorResponse, invalidId, listOf, notFound, obj, str } from "@/routes/docResponses";

const personParams = {
  type: "object",
  required: ["id"],
  properties: {
    id: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

const createPersonBody = {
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
  },
} as const;

const socialLinksSchema = {
  type: "array",
  items: {
    type: "object",
    required: ["platform", "url"],
    additionalProperties: false,
    properties: {
      platform: {
        type: "string",
        enum: SOCIAL_MEDIA_PLATFORMS,
      },
      url: {
        type: "string",
        minLength: 1,
      },
    },
  },
} as const;

const updatePersonBody = {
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
    socialLinks: socialLinksSchema,
    labeledWebsites: labeledWebsitesSchema,
    youtubeChannelIds: {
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
    isFavorite: {
      type: "boolean",
    },
  },
} as const;

const autoImageBody = {
  type: "object",
  required: ["source"],
  additionalProperties: false,
  properties: {
    source: {
      type: "string",
      enum: ["website", "biography", "social"],
    },
    platform: {
      type: "string",
      enum: SOCIAL_MEDIA_PLATFORMS,
    },
  },
} as const;

const sourcePreviewQuery = {
  type: "object",
  required: ["source"],
  additionalProperties: false,
  properties: {
    source: {
      type: "string",
      enum: ["website", "biography", "social"],
    },
    platform: {
      type: "string",
      enum: SOCIAL_MEDIA_PLATFORMS,
    },
  },
} as const;

const docs = crudDocs("Person", "Person");
const imageDocs = entityImageDocs("Person", "avatar");
const duplicate = duplicateName("person");
const noStorage = errorResponse("Object storage isn't configured on this server (code `storageUnconfigured`).");
const adopted = obj("Stored. Where the avatar is served from.", {
  imageUrl: str("Versioned URL of the stored avatar (`…/image?v=…`)."),
});
const imageSourceDocs = {
  source: "Where to find the avatar: `website` (the labeled website marked as the person's website, else the first one), `biography` (the labeled website marked as the biography; never guessed), or `social` (the social link for `platform`).",
  platform: "Which social link to use. Required when `source` is `social`.",
};

/** Routes for the People taxonomy, mounted under `/api/people`. */
export async function personRoutes(app: FastifyInstance): Promise<void> {
  registerBulkDelete(app, "/api/people", "people", bulkDeletePeople);

  app.get("/api/people", {
    schema: {
      tags: ["people"],
      summary: "List people",
      description: "Every person (creator credited on bookmarks) with bookmark counts, links and associations.",
    },
    config: docs.list,
  }, async () => listPeople());

  app.post("/api/people", {
    schema: {
      tags: ["people"],
      summary: "Create a person",
      body: describeFrom(createPersonBody, "Person", {
        name: "Display name. Must be unique among people.",
      }),
    },
    config: {
      docResponses: {
        ...docs.create.docResponses,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const person = await createPerson(req.body as CreatePersonInput);
    return reply.code(201).send(person);
  });

  app.patch("/api/people/:id", {
    schema: {
      tags: ["people"],
      summary: "Update a person",
      description: "Partial update. List fields (`socialLinks`, `labeledWebsites`, `youtubeChannelIds`, `websiteIds`, `groupIds`) REPLACE the whole list: read the person first and send the full list back.",
      params: personParams,
      body: describeFrom(updatePersonBody, "UpdatePersonInput", {
        name: "New display name. Must be unique among people.",
        description: "Free-text description. `null` clears it.",
      }),
    },
    config: {
      docResponses: {
        ...docs.update.docResponses,
        409: duplicate,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const person = await updatePerson(id, req.body as UpdatePersonInput);
    if (!person) throw new NotFoundError("Person");
    return person;
  });

  app.delete("/api/people/:id", {
    schema: {
      tags: ["people"],
      summary: "Delete a person",
      description: "Deletes the person and their avatar, and removes them from every bookmark.",
      params: personParams,
    },
    config: docs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const imageRow = await getPersonImageRow(id);
    const deleted = await deletePerson(id);
    if (!deleted) throw new NotFoundError("Person");
    if (imageRow) await deleteObject(imageRow.objectKey).catch(() => undefined);
    return reply.code(204).send();
  });

  // Upload an avatar for an person (multipart). Replaces any existing one.
  app.post("/api/people/:id/image", {
    schema: {
      tags: ["people"],
      summary: "Upload a person's avatar",
      description: "Multipart upload of one image file. Replaces any existing avatar.",
      params: personParams,
      consumes: ["multipart/form-data"],
    },
    config: {
      docResponses: {
        ...imageDocs.upload.docResponses,
        400: errorResponse("No file was in the multipart body (code `noFileUploaded`)."),
        415: errorResponse("The file isn't a readable image (code `unsupportedImage`)."),
      },
    },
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
      if (!file) throw new NoFileUploadedError();
      bytes = await file.toBuffer();
    }
    catch (err) {
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw new ImageTooLargeError();
      }
      throw err;
    }
    const result = await setPersonImageFromBytes(id, bytes);
    if (result === "not_found") throw new NotFoundError("Person");
    if (result === "bad_image") throw new AppError("Unsupported or invalid image", "unsupportedImage", 415);
    return reply.code(201).send(result);
  });

  // Auto-fetch: pull an avatar from the person's stored website/biography URL, or from a connected
  // social account (Instagram). `source: "social"` requires `platform`.
  app.post("/api/people/:id/image/auto", {
    schema: {
      tags: ["people"],
      summary: "Fetch and store a person's avatar",
      description: "Fetches the avatar from the chosen source (the page's `og:image`) and stores it, replacing any existing one.",
      params: personParams,
      body: describeProps(autoImageBody, imageSourceDocs),
    },
    config: {
      docResponses: {
        ...imageDocs.auto.docResponses,
        400: errorResponse("`source` is `social` without a `platform`, or the person has no URL for that source (code `validation`)."),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      source, platform,
    } = req.body as { source: "website" | "biography" | "social";
      platform?: SocialMediaPlatform; };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    if (source === "social" && !platform) {
      throw new ValidationError("A platform is required to fetch from a social account");
    }
    const result = source === "social"
      ? await fetchAndStorePersonImageFromSocial(id, platform!)
      : await fetchAndStorePersonImage(id, source);
    if (result === "not_found") throw new NotFoundError("Person");
    if (result === "no_url") throw new ValidationError("No URL configured for that source");
    if (typeof result === "string") {
      // Sanctioned discriminated-result → reply.code mapping: emit the standard error envelope shape.
      return reply.code(502).send(imageGrabErrorReply(result, "avatar"));
    }
    return reply.code(201).send(result);
  });

  // Preview the person's source avatar URL WITHOUT storing it, so the client can show the NEW avatar
  // before applying. Resolves the same candidate `POST /:id/image/auto` would grab.
  app.get("/api/people/:id/image/source-preview", {
    schema: {
      tags: ["people"],
      summary: "Preview the avatar auto-capture would grab",
      params: personParams,
      querystring: describeProps(sourcePreviewQuery, imageSourceDocs),
    },
    config: imageDocs.sourcePreview,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      source, platform,
    } = req.query as { source: "website" | "biography" | "social";
      platform?: SocialMediaPlatform; };
    if (!(await personExists(id))) {
      throw new NotFoundError("Person");
    }
    return {
      imageUrl: await resolvePersonImageUrl(id, source, platform),
    };
  });

  // Remove an person's avatar.
  app.delete("/api/people/:id/image", {
    schema: {
      tags: ["people"],
      summary: "Remove a person's avatar",
      params: personParams,
    },
    config: imageDocs.remove,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const removed = await removePersonImage(id);
    if (!removed) throw new NotFoundError("Avatar", "No avatar to delete");
    return reply.code(204).send();
  });

  // Serve an person's avatar bytes (immutable cache via `?v=` param).
  app.get("/api/people/:id/image", {
    schema: {
      tags: ["people"],
      summary: "Get a person's avatar image",
      description: "Streams the stored avatar bytes.",
      params: personParams,
    },
    config: imageDocs.serve,
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const row = await getPersonImageRow(id);
    if (!row) throw new NotFoundError("Avatar", "No avatar");
    const object = await getObjectStream(row.objectKey);
    if (!object) throw new NotFoundError("Avatar", "No avatar");
    reply.header("Content-Type", row.contentType);
    reply.header("Cache-Control", "public, max-age=31536000, immutable");
    return reply.send(object.body);
  });

  // Adopt a connected YouTube channel's stored avatar as the person's own avatar.
  app.post("/api/people/:id/image/from-channel", {
    schema: {
      tags: ["people"],
      summary: "Use a YouTube channel's avatar for a person",
      description: "Copies the channel's stored avatar onto the person.",
      params: personParams,
      body: {
        type: "object",
        required: ["channelId"],
        additionalProperties: false,
        properties: {
          channelId: {
            type: "string",
            format: "uuid",
            description: "The YouTube channel whose stored avatar to copy.",
          },
        },
      },
    },
    config: {
      docResponses: {
        201: adopted,
        400: invalidId,
        404: errorResponse("The person or channel doesn't exist, or the channel has no stored avatar (code `notFound`)."),
        503: noStorage,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      channelId,
    } = req.body as { channelId: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await adoptChannelImageForPerson(id, channelId);
    if (result === "not_found") throw new NotFoundError("Person", "Person or channel not found");
    if (result === "no_image") throw new NotFoundError("Channel", "Channel has no stored avatar");
    return reply.code(201).send(result);
  });

  // Scan the person's website for GitHub, Goodreads, and Bluesky profile links.
  app.post("/api/people/:id/social-links/detect", {
    schema: {
      tags: ["people"],
      summary: "Detect a person's social links from their website",
      description: "Read-only: fetches the person's website and returns the GitHub, Goodreads and Bluesky profile links found there. Nothing is saved; PATCH `socialLinks` to keep them.",
      params: personParams,
    },
    config: {
      docResponses: {
        200: obj("The links found.", {
          detected: listOf("SocialLink", "Profile links found on the website. Empty when none."),
        }),
        400: errorResponse("The person has no website URL (code `validation`)."),
        404: notFound("Person"),
        502: errorResponse("The website couldn't be fetched (code `internal`)."),
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const result = await detectPersonSocialLinksFromWebsite(id);
    if (result === "not_found") throw new NotFoundError("Person");
    if (result === "no_url") throw new ValidationError("No website URL configured for this person");
    if (result === "fetch_error") throw new AppError("Could not fetch the person's website", "internal", 502);
    return {
      detected: result,
    };
  });

  // Adopt a connected website's stored favicon as the person's own avatar.
  app.post("/api/people/:id/image/from-website", {
    schema: {
      tags: ["people"],
      summary: "Use a website's favicon for a person",
      description: "Copies the website's stored favicon onto the person.",
      params: personParams,
      body: {
        type: "object",
        required: ["websiteId"],
        additionalProperties: false,
        properties: {
          websiteId: {
            type: "string",
            format: "uuid",
            description: "The website whose stored favicon to copy.",
          },
        },
      },
    },
    config: {
      docResponses: {
        201: adopted,
        400: invalidId,
        404: errorResponse("The person or website doesn't exist, or the website has no stored favicon (code `notFound`)."),
        503: noStorage,
      },
    },
  }, async (req, reply) => {
    const {
      id,
    } = req.params as { id: string };
    const {
      websiteId,
    } = req.body as { websiteId: string };
    if (!isObjectStoreConfigured()) {
      throw new StorageUnconfiguredError();
    }
    const result = await adoptWebsiteFaviconForPerson(id, websiteId);
    if (result === "not_found") throw new NotFoundError("Person", "Person or website not found");
    if (result === "no_image") throw new NotFoundError("Website", "Website has no stored favicon");
    return reply.code(201).send(result);
  });
}
