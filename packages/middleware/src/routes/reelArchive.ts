import type { FastifyInstance } from "fastify";
import { getReelArchiveJob, listActiveReelArchiveJobs } from "@/services/reelArchive";
import { NotFoundError } from "@/utils/errors";
import { invalidId, listOf, notFound, typeRef } from "@/routes/docResponses";

/**
 * Reel-archive job status, mounted under `/api`. Mirrors `GET /api/imports/active`: the header
 * progress indicator polls the active list while any capture is in flight, and resolves each job's
 * final outcome via `/:id` once it leaves the active set (to fire a completion toast). The per-job
 * enqueue lives on the bookmark route (`POST /api/bookmarks/:id/reel-archive`).
 */
export async function reelArchiveRoutes(app: FastifyInstance): Promise<void> {
  // List the reel-archive jobs currently in flight (queued/processing) — polled by the header.
  app.get("/api/reel-archive/active", {
    schema: {
      tags: ["images"],
      summary: "List reel archive jobs in progress",
      description: "Jobs that are queued or processing. A finished job drops out of this list; read it by id.",
    },
    config: {
      docResponses: {
        200: listOf("ActiveReelArchiveJob", "The jobs in flight."),
      },
    },
  }, () => listActiveReelArchiveJobs());

  // One reel-archive job's full record, used to resolve a completion toast.
  app.get("/api/reel-archive/:id", {
    schema: {
      tags: ["images"],
      summary: "Get a reel archive job",
      params: {
        type: "object",
        required: ["id"],
        properties: {
          id: {
            type: "string",
            format: "uuid",
          },
        },
      },
    },
    config: {
      docResponses: {
        200: typeRef("ReelArchiveJob", "The job; `errorReason` is set when it failed."),
        400: invalidId,
        404: notFound("Reel archive job"),
      },
    },
  }, async (req) => {
    const {
      id,
    } = req.params as { id: string };
    const job = await getReelArchiveJob(id);
    if (!job) throw new NotFoundError("Reel archive job");
    return job;
  });
}
