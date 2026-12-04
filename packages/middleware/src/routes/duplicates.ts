import type { FastifyInstance } from "fastify";
import type { Bookmark, DuplicateScanResult, MergeBookmarksInput } from "@eesimple/types";
import { mergeBody } from "@/routes/duplicatesSchema";
import { scanDuplicateGroups } from "@/services/bookmarkDuplicateGroups";
import { mergeBookmarks } from "@/services/bookmarkMerge";
import { describeFrom, errorResponse, typeRef } from "@/routes/docResponses";

/**
 * Duplicates manager routes for the Advanced settings page: an on-demand whole-collection
 * duplicate scan (pure DB work — synchronous, unlike the Link Health background job) and the
 * merge-a-group-into-one-survivor write.
 */
export async function duplicatesRoutes(app: FastifyInstance): Promise<void> {
  // Scan every bookmark and return the duplicate groups, tiered by confidence.
  app.get("/api/duplicates", {
    schema: {
      tags: ["duplicates"],
      summary: "Find duplicate bookmarks",
      description: "Scans every bookmark and returns groups of likely duplicates, tiered by confidence. Read-only.",
    },
    config: {
      docResponses: {
        200: typeRef("DuplicateScanResult"),
      },
    },
  }, async (): Promise<DuplicateScanResult> => scanDuplicateGroups());

  // Merge a duplicate group into one survivor. Scalars follow the per-field picks;
  // associations are unioned; the losers are deleted. Returns the hydrated survivor.
  app.post("/api/duplicates/merge", {
    schema: {
      tags: ["duplicates"],
      summary: "Merge duplicate bookmarks into one",
      description: "Keeps the survivor, takes each picked field from the bookmark chosen in `fieldChoices`, unions tags and other associations, then DELETES the losers. Not reversible.",
      body: describeFrom(mergeBody, "MergeBookmarksInput", {
        survivorId: "The bookmark to keep.",
        loserIds: "The bookmarks to merge into the survivor and then delete. Must not include `survivorId`.",
        fieldChoices: "Per field (`title`, `url`, …), the id of the merged bookmark whose value wins. An omitted field keeps the survivor's value.",
      }),
    },
    config: {
      docResponses: {
        200: typeRef("Bookmark", "The merged survivor, hydrated."),
        400: errorResponse("Schema validation failed, or `survivorId` is in `loserIds`, `loserIds` repeats, or a `fieldChoices` id isn't one of the merged bookmarks (code `validation`)."),
        404: errorResponse("The survivor or a loser doesn't exist (code `notFound`)."),
      },
    },
  }, async (req): Promise<Bookmark> => mergeBookmarks(req.body as MergeBookmarksInput));
}
