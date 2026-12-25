import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify, { type FastifyInstance } from "fastify";
import { errorHandler } from "@/utils/errorHandler";
import { aiAutotagRoutes } from "@/routes/aiAutotag";
import { aiSummarizationRoutes } from "@/routes/aiSummarization";
import { appSettingsRoutes } from "@/routes/appSettings";
import { backupRoutes } from "@/routes/backups";
import { personRoutes } from "@/routes/people";
import { autofillRoutes } from "@/routes/autofill";
import { bookmarkRoutes } from "@/routes/bookmarks";
import { categoryRoutes } from "@/routes/categories";
import { cardDisplayRulesRoutes } from "@/routes/cardDisplayRules";
import { cardFieldTemplatesRoutes } from "@/routes/cardFieldTemplates";
import { parseTemplatesRoutes } from "@/routes/parseTemplates";
import { entityLayoutsRoutes } from "@/routes/entityLayouts";
import { conditionNodeSchema, conditionTreeSchema } from "@/routes/conditionSchema";
import { customPropertyRoutes } from "@/routes/customProperties";
import { extensionRoutes } from "@/routes/extension";
import { galleryRoutes } from "@/routes/gallery";
import { healthRoutes } from "@/routes/health";
import { homepageSectionsRoutes } from "@/routes/homepageSections";
import { importRoutes } from "@/routes/imports";
import { importRulesRoutes } from "@/routes/importRules";
import { customAspectRatioRoutes } from "@/routes/customAspectRatios";
import { pinnedSectionRoutes } from "@/routes/pinnedSections";
import { pinnedSidebarItemRoutes } from "@/routes/pinnedSidebarItems";
import { favoriteSettingsPageRoutes } from "@/routes/favoriteSettingsPages";
import { savedFilterRoutes } from "@/routes/savedFilters";
import { maintenanceRoutes } from "@/routes/maintenance";
import { linkHealthRoutes } from "@/routes/linkHealth";
import { duplicatesRoutes } from "@/routes/duplicates";
import { collectionInsightsRoutes } from "@/routes/collectionInsights";
import { languageRoutes } from "@/routes/languages";
import { languageUsageLevelRoutes } from "@/routes/languageUsageLevels";
import { languageUsageRoutes } from "@/routes/languageUsages";
import { translationSourceRoutes } from "@/routes/translationSources";
import { entityNameRoutes } from "@/routes/entityNames";
import { mediaTypeRoutes } from "@/routes/mediaTypes";
import { genreMoodRoutes } from "@/routes/genreMoods";
import { genreMoodAssignmentRoutes } from "@/routes/genreMoodAssignments";
import { bookCopyRoutes } from "@/routes/bookCopies";
import { taxonomyRoutes } from "@/routes/taxonomies";
import { taxonomyAssignmentRoutes } from "@/routes/taxonomyAssignments";
import { locationRoutes } from "@/routes/locations";
import { locationRelationRoutes } from "@/routes/locationRelations";
import { placeTypeRoutes } from "@/routes/placeTypes";
import { connectorsRoutes } from "@/routes/connectors";
import { scanPipelineRoutes } from "@/routes/scanPipeline";
import { kavitaRoutes } from "@/routes/kavita";
import { plexRoutes } from "@/routes/plex";
import { metadataRoutes } from "@/routes/metadata";
import { newsletterRoutes } from "@/routes/newsletters";
import { groupRoutes } from "@/routes/groups";
import { groupTypeRoutes } from "@/routes/groupTypes";
import { reelArchiveRoutes } from "@/routes/reelArchive";
import { relationshipTypeRoutes } from "@/routes/relationshipTypes";
import { tagRoutes } from "@/routes/tags";
import { websiteRoutes } from "@/routes/websites";
import { youtubeChannelRoutes } from "@/routes/youtubeChannels";
import { docResponsesTransform } from "@/routes/docResponses";
import { docSchemas } from "@/routes/docSchemas.gen";

/**
 * Whether to register the Swagger/OpenAPI docs (`/docs`).
 *
 * `DOCS_ENABLED` overrides explicitly (`true`/`1` on, `false`/`0` off); when unset it defaults to
 * **on outside production and off in production**. The production gateway runs the middleware with
 * `NODE_ENV=production`, so the docs stay off on a Coolify deploy unless `DOCS_ENABLED=true` is set.
 * The gateway parses the same flag the same way to decide whether to proxy `/docs` — keep the two in
 * sync (see `packages/gateway/server.js`).
 */
export function docsEnabled(): boolean {
  const flag = process.env.DOCS_ENABLED;
  if (flag === undefined || flag === "") return process.env.NODE_ENV !== "production";
  return flag === "true" || flag === "1";
}

/**
 * The top of `/docs` and the OpenAPI `info.description`. External LLM agents read the served spec, so
 * the ground rules for recording reading progress (the most common agent write) live here.
 */
const API_DESCRIPTION = [
  "## For LLM agents",
  "",
  "- **Auth:** none; this app is only reachable on a private network. JSON in and out. Errors are "
  + "`{ message, code, statusCode }`.",
  "- **Bodies drop unknown fields silently** (`additionalProperties: false` with AJV `removeAdditional`): check "
  + "the response to confirm a write did what you meant.",
  "- **Never use `PATCH /api/bookmarks/{id}` for reading progress.** Every `*Values` array you send "
  + "(`sectionsValues`, `progressValues`, `choicesValues`, …) replaces all of the bookmark's values of that type, so "
  + "a one-section update wipes the rest. A duplicated or malformed entry fails as a 500.",
  "- **Use the focused reading-state endpoints:** `GET /api/bookmarks/{id}/reading` first, then "
  + "`PATCH …/sections/{sectionId}` or `PATCH …/sections` (`ids` / `upTo`), `PUT …/progress/{property}`, "
  + "`PUT …/choices/{property}`. They write only what they name and are safe to repeat.",
  "- **Gotchas:** completing a chapter completes its children; a progress value with `derived: true` can't be set "
  + "(400: mark sections instead); a section id found in two sections properties is a 400 until you pass "
  + "`?propertyId=`; choices must match the listed `options`.",
  "- If a TripTap instance proxies this app for you, prefer its `/api/bookmarks/{id}/…` routes: same rules, and "
  + "every write answers with the refreshed reading state.",
].join("\n");

/** Build and configure the Fastify application (without starting it). */
export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      ...(process.env.NODE_ENV !== "production" && {
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "HH:MM:ss.l",
            ignore: "pid,hostname",
          },
        },
      }),
    },
  });

  // Single error envelope for the whole API. Routes `throw` an `AppError` (or let a Fastify
  // schema-validation error bubble); the handler serializes it to `{ message, code, statusCode,
  // params? }` so the client can translate `code` and fall back to the English `message`. The
  // middleware stays i18n-free — no translation happens here.
  app.setErrorHandler(errorHandler);

  await app.register(cors, {
    origin: true,
  });

  // Bookmark image uploads. Cap the raw upload so a huge file can't exhaust memory; `sharp`
  // shrinks whatever lands to an 800px WebP afterwards.
  await app.register(multipart, {
    throwFileSizeLimit: true,
    limits: {
      fileSize: 8 * 1024 * 1024,
      files: 1,
    },
  });

  const enableDocs = docsEnabled();
  if (enableDocs) {
    await app.register(swagger, {
      transform: docResponsesTransform,
      openapi: {
        info: {
          title: "eeSimple Bookmarks API",
          version: "0.1.0",
          description: API_DESCRIPTION,
        },
        // The wire types the route docs reference by name (`typeRef`), generated from `@eesimple/types`.
        components: {
          schemas: docSchemas,
        },
        tags: [
          {
            name: "bookmarks",
            description: "Bookmark management endpoints",
          },
          {
            name: "tags",
            description: "Tag taxonomy endpoints",
          },
          {
            name: "websites",
            description: "Built-in Websites taxonomy endpoints",
          },
          {
            name: "media-types",
            description: "Built-in Media Types taxonomy endpoints",
          },
          {
            name: "youtube-channels",
            description: "Built-in YouTube Channels taxonomy endpoints",
          },
          {
            name: "custom-properties",
            description: "User-defined custom property endpoints",
          },
          {
            name: "categories",
            description: "Category endpoints for grouping custom properties",
          },
          {
            name: "people",
            description: "People taxonomy: people or entities credited as creators of bookmarked items",
          },
          {
            name: "autofill",
            description: "Autofill rules that prefill the bookmark form",
          },
          {
            name: "homepage-sections",
            description: "Named, ordered homepage sections with their own condition filters",
          },
          {
            name: "saved-filters",
            description: "Named filter presets that can be applied to any bookmark listing",
          },
          {
            name: "pinned-sidebar-items",
            description: "Entities and saved filters pinned as quick-access links in the sidebar",
          },
          {
            name: "display-presets",
            description: "Named display presets (columns, image settings) that can be applied to any listing page",
          },
          {
            name: "app-settings",
            description: "Global application settings (e.g. the URL-shortener ignore list)",
          },
          {
            name: "health",
            description: "Service health",
          },
          {
            name: "metadata",
            description: "URL metadata helpers (page-title lookup)",
          },
          {
            name: "images",
            description: "Bookmark image upload, auto-capture, and serving",
          },
          {
            name: "gallery",
            description: "Storage bucket manifest, scan/reconcile, and orphan cleanup",
          },
          {
            name: "newsletters",
            description: "Newsletters publication taxonomy: CRUD and a newsletter's issues",
          },
          {
            name: "imports",
            description: "Imports: ingest links into the Inbox review queue, approve/reject/block, purge",
          },
          {
            name: "place-types",
            description: "User-managed place type vocabulary for classifying locations",
          },
          {
            name: "group-types",
            description: "User-managed group type vocabulary for classifying groups",
          },
        ],
      },
    });
    await app.register(swaggerUi, {
      routePrefix: "/docs",
    });
  }

  // Log params / query / body at debug level so `LOG_LEVEL=debug` surfaces request detail
  // without polluting the default info output.
  app.addHook("preHandler", (req, _reply, done) => {
    req.log.debug(
      {
        params: req.params,
        query: req.query,
        ...(req.body !== undefined && {
          body: req.body,
        }),
      },
      "route detail",
    );
    done();
  });

  // Shared recursive condition-tree schema, referenced by autofill + homepage-filter bodies.
  app.addSchema(conditionNodeSchema);
  app.addSchema(conditionTreeSchema);

  await app.register(healthRoutes);
  await app.register(extensionRoutes);
  await app.register(metadataRoutes);
  await app.register(connectorsRoutes);
  await app.register(scanPipelineRoutes);
  await app.register(kavitaRoutes);
  await app.register(plexRoutes);
  await app.register(personRoutes);
  await app.register(newsletterRoutes);
  await app.register(groupRoutes);
  await app.register(groupTypeRoutes);
  await app.register(importRoutes);
  await app.register(reelArchiveRoutes);
  await app.register(bookmarkRoutes);
  await app.register(bookCopyRoutes);
  await app.register(tagRoutes);
  await app.register(websiteRoutes);
  await app.register(mediaTypeRoutes);
  await app.register(genreMoodRoutes);
  await app.register(genreMoodAssignmentRoutes);
  await app.register(taxonomyRoutes);
  await app.register(taxonomyAssignmentRoutes);
  await app.register(languageRoutes);
  await app.register(languageUsageLevelRoutes);
  await app.register(languageUsageRoutes);
  await app.register(translationSourceRoutes);
  await app.register(entityNameRoutes);
  await app.register(locationRoutes);
  await app.register(placeTypeRoutes);
  await app.register(locationRelationRoutes);
  await app.register(youtubeChannelRoutes);
  await app.register(customPropertyRoutes);
  await app.register(relationshipTypeRoutes);
  await app.register(categoryRoutes);
  await app.register(autofillRoutes);
  await app.register(importRulesRoutes);
  await app.register(homepageSectionsRoutes);
  await app.register(cardDisplayRulesRoutes);
  await app.register(cardFieldTemplatesRoutes);
  await app.register(parseTemplatesRoutes);
  await app.register(entityLayoutsRoutes);
  await app.register(savedFilterRoutes);
  await app.register(pinnedSidebarItemRoutes);
  await app.register(pinnedSectionRoutes);
  await app.register(favoriteSettingsPageRoutes);
  await app.register(customAspectRatioRoutes);
  await app.register(appSettingsRoutes);
  await app.register(backupRoutes);
  await app.register(aiSummarizationRoutes);
  await app.register(aiAutotagRoutes);
  await app.register(maintenanceRoutes);
  await app.register(linkHealthRoutes);
  await app.register(duplicatesRoutes);
  await app.register(collectionInsightsRoutes);
  await app.register(galleryRoutes);

  return app;
}
