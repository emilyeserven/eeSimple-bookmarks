import type { FastifyInstance } from "fastify";
import type { BrokenBookmark, LinkRecheckResult } from "@eesimple/types";
import { getLinkCheckJobStatus, setLinkCheckJobStatus } from "@/services/linkCheckState";
import { bulkCheckBookmarkLinks, listBrokenBookmarks, recheckBookmarkLink } from "@/services/linkHealth";
import { AppError } from "@/utils/errors";
import { errorResponse, invalidId, listOf, notFound, typeRef } from "@/routes/docResponses";

const bookmarkParams = {
  type: "object",
  required: ["bookmarkId"],
  properties: {
    bookmarkId: {
      type: "string",
      format: "uuid",
    },
  },
} as const;

/**
 * Link Health routes for the Advanced settings page: an on-demand dead-link batch check (202 +
 * fire-and-forget + status polling, mirroring the gallery auto-fetch job), the broken-bookmarks
 * listing, and a single-bookmark re-check.
 */
export async function linkHealthRoutes(app: FastifyInstance): Promise<void> {
  // Bulk link check: start a background job and return immediately.
  // A second POST while a job is running returns 409.
  app.post("/api/link-health/check", {
    schema: {
      tags: ["maintenance"],
      summary: "Check every bookmark's link",
      description: "Starts a background job that requests every bookmark URL and records whether it answered. Answers 202 at once; poll `GET /api/link-health/check/status` until `status` is `done`, then read `GET /api/link-health/broken`.",
    },
    config: {
      docResponses: {
        202: typeRef("AutoFetchJobStatus", "Started. The job status (`running`)."),
        409: errorResponse("A link check is already running (code `conflict`)."),
      },
    },
  }, async (_req, reply) => {
    if (getLinkCheckJobStatus().status === "running") {
      throw new AppError("A link check is already in progress", "conflict", 409);
    }

    // Kick off the job in the background without awaiting.
    setLinkCheckJobStatus({
      status: "running",
      totalCount: 0,
      processedCount: 0,
    });
    void bulkCheckBookmarkLinks((processed, total) => {
      setLinkCheckJobStatus({
        status: "running",
        totalCount: total,
        processedCount: processed,
      });
    }).then((result) => {
      setLinkCheckJobStatus({
        status: "done",
        ...result,
      });
    }).catch(() => {
      setLinkCheckJobStatus({
        status: "idle",
      });
    });

    return reply.code(202).send(getLinkCheckJobStatus());
  });

  // Return the current status of the background link-check job.
  app.get("/api/link-health/check/status", {
    schema: {
      tags: ["maintenance"],
      summary: "Get link-check progress",
      description: "`idle` before any run, `running` with counts while checking, `done` with `fetched` (reachable) and `failed` (broken) counts after. Held in memory, so a restart resets it to `idle`.",
    },
    config: {
      docResponses: {
        200: typeRef("AutoFetchJobStatus"),
      },
    },
  }, async () => getLinkCheckJobStatus());

  // Every bookmark whose last link check failed.
  app.get("/api/link-health/broken", {
    schema: {
      tags: ["maintenance"],
      summary: "List bookmarks with broken links",
      description: "Every bookmark whose last link check failed, with the HTTP status or error kind in `detail`.",
    },
    config: {
      docResponses: {
        200: listOf("BrokenBookmark", "Every bookmark whose last check failed."),
      },
    },
  }, async (): Promise<BrokenBookmark[]> => listBrokenBookmarks());

  // Re-check a single bookmark's link on demand.
  app.post("/api/link-health/bookmarks/:bookmarkId/check", {
    schema: {
      tags: ["maintenance"],
      summary: "Re-check one bookmark's link",
      description: "Requests the bookmark's URL now and records the result.",
      params: bookmarkParams,
    },
    config: {
      docResponses: {
        200: typeRef("LinkRecheckResult"),
        400: invalidId,
        404: notFound("Bookmark"),
      },
    },
  }, async (req): Promise<LinkRecheckResult> => {
    const {
      bookmarkId,
    } = req.params as { bookmarkId: string };
    return recheckBookmarkLink(bookmarkId);
  });
}
