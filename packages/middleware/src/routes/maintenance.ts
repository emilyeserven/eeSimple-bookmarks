import type { FastifyInstance } from "fastify";
import { countOrphanedBookmarks, deleteOrphanedBookmarks } from "@/services/bookmarks";
import { countOrphanedImportItems, deleteOrphanedImportItems } from "@/services/imports";
import { num, obj, typeRef } from "@/routes/docResponses";

/**
 * Housekeeping routes for the Advanced settings page: report and sweep orphaned records — bookmarks
 * with no category and inbox items whose import has no newsletter.
 */
export async function maintenanceRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/maintenance/orphans", {
    schema: {
      tags: ["maintenance"],
      summary: "Count orphaned records",
      description: "How many bookmarks have no category and how many Inbox items belong to an import with no newsletter. Read-only.",
    },
    config: {
      docResponses: {
        200: obj("Orphan counts.", {
          bookmarks: num("Bookmarks with no category."),
          inboxItems: num("Inbox items whose import has no newsletter."),
        }),
      },
    },
  }, async () => {
    const [bookmarks, inboxItems] = await Promise.all([
      countOrphanedBookmarks(),
      countOrphanedImportItems(),
    ]);
    return {
      bookmarks,
      inboxItems,
    };
  });

  app.delete("/api/maintenance/orphan-bookmarks", {
    schema: {
      tags: ["maintenance"],
      summary: "Delete bookmarks with no category",
      description: "Permanently deletes every bookmark with no category. Cannot be undone; check `GET /api/maintenance/orphans` first.",
    },
    config: {
      docResponses: {
        200: typeRef("OrphanDeleteResult"),
      },
    },
  }, () => deleteOrphanedBookmarks());

  app.delete("/api/maintenance/orphan-inbox-items", {
    schema: {
      tags: ["maintenance"],
      summary: "Delete orphaned Inbox items",
      description: "Permanently deletes every Inbox item whose import has no newsletter. Cannot be undone.",
    },
    config: {
      docResponses: {
        200: typeRef("OrphanDeleteResult"),
      },
    },
  }, () => deleteOrphanedImportItems());
}
