import type { FastifyInstance } from "fastify";
import type { ScanPipelineReport } from "@eesimple/types";
import { buildScanPipelineReport, collectScanPipelineLiveState } from "@/services/scanPipeline";
import { SCAN_PIPELINE_DESCRIPTION } from "@/services/scanPipelineDescription";
import { typeRef } from "@/routes/docResponses";

/**
 * Scan-pipeline description, mounted under `/api`. Serves the static pipeline descriptor decorated
 * with live gate state for the Settings → Advanced → Scan Pipeline page. Strictly read-only and
 * carries no secrets — connector gates are booleans only (base URLs stay on `GET /api/connectors`),
 * plus counts and cache stats — so it's safe over the unauthenticated API.
 */
export async function scanPipelineRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/scan-pipeline", {
    schema: {
      tags: ["scan-pipeline"],
      summary: "Describe the URL scan pipeline",
      description: "The stages `GET /api/scan` runs, with which connectors are configured and cache stats. Read-only diagnostics.",
    },
    config: {
      docResponses: {
        200: typeRef("ScanPipelineReport"),
      },
    },
  }, async (): Promise<ScanPipelineReport> =>
    buildScanPipelineReport(SCAN_PIPELINE_DESCRIPTION, await collectScanPipelineLiveState()));
}
