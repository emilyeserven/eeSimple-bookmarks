import type { FastifyInstance } from "fastify";
import type { CollectionInsights } from "@eesimple/types";
import { getCollectionInsights } from "@/services/collectionInsights";
import { typeRef } from "@/routes/docResponses";

/** The read-only aggregate snapshot behind the client's `/insights` dashboard. */
export async function collectionInsightsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/insights", {
    schema: {
      tags: ["insights"],
      summary: "Get collection statistics",
      description: "Totals, bookmarks added per month for the last 12 months, and breakdowns by category, media type and top websites. Read-only.",
    },
    config: {
      docResponses: {
        200: typeRef("CollectionInsights"),
      },
    },
  }, async (): Promise<CollectionInsights> => getCollectionInsights());
}
