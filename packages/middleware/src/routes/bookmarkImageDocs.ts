import type { DocResponsesConfig, Schema } from "./docResponses";
import { errorResponse, invalidId, noContent, notFound, obj, typeRef } from "./docResponses";

/**
 * Documented responses for the bookmark image routes (`bookmarkImageRoutes.ts`, the image GETs in
 * `bookmarks.ts`, `reelArchive.ts`, `bookmarkPropertyFileRoutes.ts`). Shared so the many routes that
 * fail the same way (no storage, too many images, unreadable image) describe it once.
 */

export const noStorage = errorResponse(
  "Object storage (or the named connector, e.g. Kavita or Plex) isn't configured (code `storageUnconfigured`).",
);
export const noFile = errorResponse("No file was in the multipart body (code `noFileUploaded`).");
export const tooLarge = errorResponse("The file is over the upload size limit (code `imageTooLarge`).");
export const unreadable = errorResponse("The bytes aren't a readable image (code `unsupportedImage`).");
export const tooMany = errorResponse("The bookmark already has the maximum number of images (code `maxImagesReached`).");
export const missingBookmark = notFound("Bookmark");

const stored: Schema = typeRef("BookmarkImage", "Stored. The new image.");

/** An upload (multipart) that stores one image. */
export function uploadDocs(extra: Record<number, Schema> = {}): DocResponsesConfig {
  return {
    docResponses: {
      201: stored,
      400: noFile,
      404: missingBookmark,
      413: tooLarge,
      415: unreadable,
      503: noStorage,
      ...extra,
    },
  };
}

/** An import of a cover/poster/artwork from a linked source, added as the main image. */
export function importDocs(notLinked: string, upstream: string): DocResponsesConfig {
  return {
    docResponses: {
      201: typeRef("BookmarkImage", "Stored as the main image. The bookmark's other images are kept."),
      400: errorResponse(`${notLinked} (code \`validation\`).`),
      404: missingBookmark,
      409: tooMany,
      415: unreadable,
      502: errorResponse(`${upstream} (code \`internal\`).`),
      503: noStorage,
    },
  };
}

/** Removing a stored image-like object. */
export function removeDocs(noun: string): DocResponsesConfig {
  return {
    docResponses: {
      204: noContent("Removed. No body."),
      400: invalidId,
      404: errorResponse(`There is no ${noun} to delete (code \`notFound\`).`),
    },
  };
}

/** Streaming stored bytes. */
export function serveDocs(noun: string): DocResponsesConfig {
  return {
    docResponses: {
      200: {
        description: `The ${noun} bytes, with the stored \`Content-Type\` and an immutable cache header.`,
        type: "string",
        format: "binary",
      },
      400: invalidId,
      404: errorResponse(`No ${noun} is stored (code \`notFound\`).`),
    },
  };
}

/** A read-only "what would sync from the source" preview. */
export function previewDocs(description: string, notLinked: string): DocResponsesConfig {
  return {
    docResponses: {
      200: obj(description, {}),
      400: errorResponse(`${notLinked} (code \`validation\`).`),
      404: missingBookmark,
    },
  };
}
