import type {
  ImportBlacklistEntry,
  PlaceTypeColorConfig,
  PlaceTypeDisplayConfig,
  PlaceTypeIconConfig,
  PlaceTypeLevelGroupConfig,
  UpdateAdvancedSettingsInput,
  UpdateAiAutotagInput,
  UpdateAiSummarizationInput,
  UpdateAutomationInput,
  UpdateBookmarkAddFormInput,
  UpdateBookmarkGraphInput,
  UpdateConnectorsSettingsInput,
  UpdateDisplayPreferenceInput,
  UpdateHomepageContentInput,
  UpdatePersonSourceLabelInput,
  UpdateAiBulkEditInput,
  UpdateAiPromptBuilderInput,
  UpdateBookmarkAiUpdateInput,
  UpdateScratchpadInput,
  UpdateSidebarCustomizationInput,
  UpdateTagReparentInput,
} from "@eesimple/types";
import type { FastifyInstance } from "fastify";
import { getDatabaseTableDetail, getDatabaseUsageReport } from "@/services/databaseUsage";
import { NotFoundError } from "@/utils/errors";
import type { DocResponsesConfig, Schema } from "@/routes/docResponses";
import { arr, describeFrom, describeProps, listOf, notFound, typeRef, validationError } from "@/routes/docResponses";
import {
  advancedBody,
  automationBody,
  bookmarkAddFormBody,
  bookmarkGraphBody,
  connectorsBody,
  displayPreferenceBody,
  homepageContentBody,
  ignoreListBody,
  importBlacklistBody,
  personSourceLabelBody,
  placeTypeColorsBody,
  placeTypeDisplayBody,
  placeTypeIconsBody,
  placeTypeLevelGroupsBody,
  sidebarCustomizationBody,
} from "./appSettingsSchema";
import {
  getAdvancedSettings,
  getAiAutotagSettings,
  getAiBulkEditSettings,
  getAiPromptBuilderSettings,
  getAiSummarizationSettings,
  getAutomationSettings,
  getBookmarkAddFormSettings,
  getBookmarkAiUpdateSettings,
  getBookmarkGraphSettings,
  getConnectorsSettings,
  getCustomStripParams,
  getDisplayPreferenceSettings,
  getHomepageContentSettings,
  getImportBlacklist,
  getPersonSourceLabelSettings,
  getPlaceTypeColors,
  getPlaceTypeDisplay,
  getPlaceTypeIcons,
  getPlaceTypeLevelGroups,
  getRedirectIgnoreList,
  getScratchpadSettings,
  getShortenerIgnoreList,
  getSidebarCustomizationSettings,
  getTagReparentSettings,
  updateAdvancedSettings,
  updateAiAutotagSettings,
  updateAiBulkEditSettings,
  updateAiPromptBuilderSettings,
  updateAiSummarizationSettings,
  updateAutomationSettings,
  updateBookmarkAddFormSettings,
  updateBookmarkAiUpdateSettings,
  updateBookmarkGraphSettings,
  updateConnectorsSettings,
  updateCustomStripParams,
  updateDisplayPreferenceSettings,
  updateHomepageContentSettings,
  updateImportBlacklist,
  updatePersonSourceLabelSettings,
  updatePlaceTypeColors,
  updatePlaceTypeDisplay,
  updatePlaceTypeIcons,
  updatePlaceTypeLevelGroups,
  updateRedirectIgnoreList,
  updateScratchpadSettings,
  updateShortenerIgnoreList,
  updateSidebarCustomizationSettings,
  updateTagReparentSettings,
} from "@/services/appSettings";

/** Documented responses for a settings GET: the group as stored. */
function read(group: Schema, extra: Record<number, Schema> = {}): DocResponsesConfig {
  return {
    docResponses: {
      200: group,
      ...extra,
    },
  };
}

/** Documented responses for a settings PUT: the whole group after the save, or a validation error. */
function saved(group: Schema): DocResponsesConfig {
  return {
    docResponses: {
      200: group,
      400: validationError,
    },
  };
}

/** Global app-settings endpoints, mounted under `/api/app-settings`. */
export async function appSettingsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/app-settings/shortener-ignore-list", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the URL-shortener ignore list",
      description: "Domains NOT treated as URL shorteners, so their links are kept as-is instead of being expanded on save.",
    },
    config: read(arr("Domains, e.g. `bit.ly`.", {
      type: "string",
    })),
  }, async () => getShortenerIgnoreList());

  app.put("/api/app-settings/shortener-ignore-list", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the URL-shortener ignore list",
      description: "Replaces the whole list.",
      body: describeProps(ignoreListBody, {
        domains: "The complete list of domains (bare hosts, e.g. `example.com`).",
      }),
    },
    config: saved(arr("Domains, e.g. `bit.ly`.", {
      type: "string",
    })),
  }, async (req) => {
    const {
      domains,
    } = req.body as { domains: string[] };
    return updateShortenerIgnoreList(domains);
  });

  app.get("/api/app-settings/custom-strip-params", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the custom tracking-parameter strip list",
      description: "Extra query parameters stripped from URLs when a bookmark is saved, on top of the built-in tracking list (`utm_*`, `fbclid`...).",
    },
    config: read(arr("Query-parameter names, e.g. `ref`.", {
      type: "string",
    })),
  }, async () => getCustomStripParams());

  app.put("/api/app-settings/custom-strip-params", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the custom tracking-parameter strip list",
      description: "Replaces the whole list.",
      body: {
        type: "object",
        required: ["params"],
        additionalProperties: false,
        properties: {
          params: {
            type: "array",
            description: "The complete list of query-parameter names to strip, e.g. `ref`.",
            items: {
              type: "string",
            },
          },
        },
      },
    },
    config: saved(arr("Query-parameter names, e.g. `ref`.", {
      type: "string",
    })),
  }, async (req) => {
    const {
      params,
    } = req.body as { params: string[] };
    return updateCustomStripParams(params);
  });

  app.get("/api/app-settings/redirect-ignore-list", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the redirect-follow ignore list",
      description: "Domains whose redirects are NOT followed when a URL is saved or scanned.",
    },
    config: read(arr("Domains, e.g. `example.com`.", {
      type: "string",
    })),
  }, async () => getRedirectIgnoreList());

  app.put("/api/app-settings/redirect-ignore-list", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the redirect-follow ignore list",
      description: "Replaces the whole list.",
      body: describeProps(ignoreListBody, {
        domains: "The complete list of domains (bare hosts, e.g. `example.com`).",
      }),
    },
    config: saved(arr("Domains, e.g. `example.com`.", {
      type: "string",
    })),
  }, async (req) => {
    const {
      domains,
    } = req.body as { domains: string[] };
    return updateRedirectIgnoreList(domains);
  });

  app.get("/api/app-settings/import-blacklist", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the import blacklist",
      description: "URLs that imports skip. Each rule matches an exact URL, a whole domain, or a path prefix; `value` is stored normalized.",
    },
    config: read(listOf("ImportBlacklistEntry", "Every rule.")),
  }, async () => getImportBlacklist());

  app.put("/api/app-settings/import-blacklist", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the import blacklist",
      description: "Replaces the whole list. Values are normalized on save.",
      body: describeProps(importBlacklistBody, {
        entries: "The complete list of rules. `kind` is `exact`, `domain` or `path-prefix`; `value` is the URL, host or prefix.",
      }),
    },
    config: saved(listOf("ImportBlacklistEntry", "Every rule.")),
  }, async (req) => {
    const {
      entries,
    } = req.body as { entries: ImportBlacklistEntry[] };
    return updateImportBlacklist(entries);
  });

  app.get("/api/app-settings/homepage-content", {
    schema: {
      tags: ["app-settings"],
      summary: "Get homepage content settings",
      description: "The homepage's text block, header and quick-add bar.",
    },
    config: read(typeRef("HomepageContentSettings")),
  }, async () => getHomepageContentSettings());

  app.put("/api/app-settings/homepage-content", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace homepage content settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(homepageContentBody, "HomepageContentSettings"),
    },
    config: saved(typeRef("HomepageContentSettings")),
  }, async req => updateHomepageContentSettings(req.body as UpdateHomepageContentInput));

  app.get("/api/app-settings/advanced", {
    schema: {
      tags: ["app-settings"],
      summary: "Get advanced settings",
      description: "The opt-in Advanced sidebar links (Coolify, API docs, Storybook, Drizzle Gateway, GitHub).",
    },
    config: read(typeRef("AdvancedSettings")),
  }, async () => getAdvancedSettings());

  app.put("/api/app-settings/advanced", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace advanced settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(advancedBody, "AdvancedSettings"),
    },
    config: saved(typeRef("AdvancedSettings")),
  }, async req => updateAdvancedSettings(req.body as UpdateAdvancedSettingsInput));

  app.get("/api/app-settings/sidebar-customization", {
    schema: {
      tags: ["app-settings"],
      summary: "Get sidebar customization",
      description: "Which sidebar items and groups are hidden or tucked under See More. Values are sidebar item keys.",
    },
    config: read(typeRef("SidebarCustomizationSettings")),
  }, async () => getSidebarCustomizationSettings());

  app.put("/api/app-settings/sidebar-customization", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace sidebar customization",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(sidebarCustomizationBody, "SidebarCustomizationSettings"),
    },
    config: saved(typeRef("SidebarCustomizationSettings")),
  }, async req => updateSidebarCustomizationSettings(req.body as UpdateSidebarCustomizationInput));

  app.get("/api/app-settings/bookmark-add-form", {
    schema: {
      tags: ["app-settings"],
      summary: "Get Add Bookmark form placement",
      description: "Where each field shows on the Add Bookmark form (main area, Advanced, or hidden). Edit forms are unaffected.",
    },
    config: read(typeRef("BookmarkAddFormSettings")),
  }, async () => getBookmarkAddFormSettings());

  app.put("/api/app-settings/bookmark-add-form", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace Add Bookmark form placement",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(bookmarkAddFormBody, "BookmarkAddFormSettings"),
    },
    config: saved(typeRef("BookmarkAddFormSettings")),
  }, async req => updateBookmarkAddFormSettings(req.body as UpdateBookmarkAddFormInput));

  app.get("/api/app-settings/automation", {
    schema: {
      tags: ["app-settings"],
      summary: "Get add-bookmark automation settings",
      description: "What happens automatically when a bookmark is added: title/image fetch, tag and location auto-apply from the title, share-target Inbox bypass, and the fallback category.",
    },
    config: read(typeRef("AutomationSettings")),
  }, async () => getAutomationSettings());

  app.put("/api/app-settings/automation", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace add-bookmark automation settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(automationBody, "AutomationSettings"),
    },
    config: saved(typeRef("AutomationSettings")),
  }, async req => updateAutomationSettings(req.body as UpdateAutomationInput));

  app.get("/api/app-settings/bookmark-graph", {
    schema: {
      tags: ["app-settings"],
      summary: "Get related-bookmarks graph settings",
      description: "Weights per relatedness dimension and how many related bookmarks a bookmark page shows.",
    },
    config: read(typeRef("BookmarkGraphSettings")),
  }, async () => getBookmarkGraphSettings());

  app.put("/api/app-settings/bookmark-graph", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace related-bookmarks graph settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(bookmarkGraphBody, "BookmarkGraphSettings"),
    },
    config: saved(typeRef("BookmarkGraphSettings")),
  }, async req => updateBookmarkGraphSettings(req.body as UpdateBookmarkGraphInput));

  app.get("/api/app-settings/person-source-labels", {
    schema: {
      tags: ["app-settings"],
      summary: "Get person source-link labels",
      description: "Which `labeledWebsites` label counts as a person's website and which as their biography (used by avatar auto-fetch).",
    },
    config: read(typeRef("PersonSourceLabelSettings")),
  }, async () => getPersonSourceLabelSettings());

  app.put("/api/app-settings/person-source-labels", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace person source-link labels",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(personSourceLabelBody, "PersonSourceLabelSettings"),
    },
    config: saved(typeRef("PersonSourceLabelSettings")),
  }, async req => updatePersonSourceLabelSettings(req.body as UpdatePersonSourceLabelInput));

  app.get("/api/app-settings/location-display", {
    schema: {
      tags: ["app-settings"],
      summary: "Get per-place-type map display",
      description: "Map of place-type key to how it renders on maps. Sparse: a missing key uses the default (visible area). Usually derived from the level groups; prefer `/location-level-groups`.",
    },
    config: read(typeRef("PlaceTypeDisplayConfig")),
  }, async () => getPlaceTypeDisplay());

  app.put("/api/app-settings/location-display", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace per-place-type map display",
      description: "Replaces the whole map.",
      body: placeTypeDisplayBody,
    },
    config: saved(typeRef("PlaceTypeDisplayConfig")),
  }, async req => updatePlaceTypeDisplay(req.body as PlaceTypeDisplayConfig));

  app.get("/api/app-settings/location-level-groups", {
    schema: {
      tags: ["app-settings"],
      summary: "Get location level groups",
      description: "The ordered level groups (e.g. Countries, Cities) that decide which place types show together on maps and how.",
    },
    config: read(typeRef("PlaceTypeLevelGroupConfig")),
  }, async () => getPlaceTypeLevelGroups());

  app.put("/api/app-settings/location-level-groups", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace location level groups",
      description: "Replaces the whole list, in order.",
      body: placeTypeLevelGroupsBody,
    },
    config: saved(typeRef("PlaceTypeLevelGroupConfig")),
  }, async req => updatePlaceTypeLevelGroups(req.body as PlaceTypeLevelGroupConfig));

  app.get("/api/app-settings/place-type-icons", {
    schema: {
      tags: ["app-settings"],
      summary: "Get place-type map icons",
      description: "Map of place-type key to a Lucide icon name drawn in its map pin. Sparse: a missing key uses the plain pin.",
    },
    config: read(typeRef("PlaceTypeIconConfig")),
  }, async () => getPlaceTypeIcons());

  app.put("/api/app-settings/place-type-icons", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace place-type map icons",
      description: "Replaces the whole map.",
      body: placeTypeIconsBody,
    },
    config: saved(typeRef("PlaceTypeIconConfig")),
  }, async req => updatePlaceTypeIcons(req.body as PlaceTypeIconConfig));

  app.get("/api/app-settings/place-type-colors", {
    schema: {
      tags: ["app-settings"],
      summary: "Get place-type map colors",
      description: "Map of place-type key to its map color. Sparse: a missing key uses the default color.",
    },
    config: read(typeRef("PlaceTypeColorConfig")),
  }, async () => getPlaceTypeColors());

  app.put("/api/app-settings/place-type-colors", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace place-type map colors",
      description: "Replaces the whole map.",
      body: placeTypeColorsBody,
    },
    config: saved(typeRef("PlaceTypeColorConfig")),
  }, async req => updatePlaceTypeColors(req.body as PlaceTypeColorConfig));

  app.get("/api/app-settings/display-preferences", {
    schema: {
      tags: ["app-settings"],
      summary: "Get display preferences",
      description: "Cross-device display preferences: listing views, sort orders, card and page options.",
    },
    config: read(typeRef("DisplayPreferenceSettings")),
  }, async () => getDisplayPreferenceSettings());

  app.put("/api/app-settings/display-preferences", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace display preferences",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom(displayPreferenceBody, "DisplayPreferenceSettings"),
    },
    config: saved(typeRef("DisplayPreferenceSettings")),
  }, async req => updateDisplayPreferenceSettings(req.body as UpdateDisplayPreferenceInput));

  app.get("/api/app-settings/database-usage", {
    schema: {
      tags: ["app-settings"],
      summary: "Get database disk usage",
      description: "Read-only snapshot of how much disk the database and each table use, largest first.",
    },
    config: read(typeRef("DatabaseUsageReport")),
  }, async () => getDatabaseUsageReport());

  app.get("/api/app-settings/database-usage/:tableName", {
    schema: {
      tags: ["app-settings"],
      summary: "Get one table's disk usage",
      description: "Size of one table, its indexes and its TOAST data. Read-only.",
      params: {
        type: "object",
        required: ["tableName"],
        properties: {
          tableName: {
            type: "string",
            description: "Table name as listed by `GET /api/app-settings/database-usage`.",
          },
        },
      },
    },
    config: read(typeRef("DatabaseTableDetail"), {
      404: notFound("Table"),
    }),
  }, async (req) => {
    const {
      tableName,
    } = req.params as { tableName: string };
    const detail = await getDatabaseTableDetail(tableName);
    if (!detail) {
      throw new NotFoundError("Table");
    }
    return detail;
  });

  app.get("/api/app-settings/ai-summarization", {
    schema: {
      tags: ["app-settings"],
      summary: "Get AI summarization prompt settings",
      description: "The prompt template for the AI Summary Queue's generated prompt, and whether it asks for tag suggestions.",
    },
    config: read(typeRef("AiSummarizationSettings")),
  }, async () => getAiSummarizationSettings());

  app.put("/api/app-settings/ai-summarization", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace AI summarization prompt settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom({
        type: "object",
        required: ["aiSummarizationPrompt", "aiSummarizationSuggestTags"],
        additionalProperties: false,
        properties: {
          aiSummarizationPrompt: {
            type: "string",
          },
          aiSummarizationSuggestTags: {
            type: "boolean",
          },
        },
      }, "AiSummarizationSettings"),
    },
    config: saved(typeRef("AiSummarizationSettings")),
  }, async req => updateAiSummarizationSettings(req.body as UpdateAiSummarizationInput));

  app.get("/api/app-settings/scratchpad", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the scratchpad note",
      description: "The single free-form Markdown note kept in the sidebar footer.",
    },
    config: read(typeRef("ScratchpadSettings")),
  }, async () => getScratchpadSettings());

  app.put("/api/app-settings/scratchpad", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the scratchpad note",
      description: "Replaces the whole note.",
      body: describeFrom({
        type: "object",
        required: ["scratchpadText"],
        additionalProperties: false,
        properties: {
          scratchpadText: {
            type: "string",
          },
        },
      }, "ScratchpadSettings"),
    },
    config: saved(typeRef("ScratchpadSettings")),
  }, async req => updateScratchpadSettings(req.body as UpdateScratchpadInput));

  app.get("/api/app-settings/ai-autotag", {
    schema: {
      tags: ["app-settings"],
      summary: "Get AI auto-tag prompt settings",
      description: "The prompt template for the AI auto-tag queue's generated prompt, and whether it lists existing tags.",
    },
    config: read(typeRef("AiAutotagSettings")),
  }, async () => getAiAutotagSettings());

  app.put("/api/app-settings/ai-autotag", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace AI auto-tag prompt settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom({
        type: "object",
        required: ["aiAutotagPrompt", "aiAutotagIncludeExistingTags"],
        additionalProperties: false,
        properties: {
          aiAutotagPrompt: {
            type: "string",
          },
          aiAutotagIncludeExistingTags: {
            type: "boolean",
          },
        },
      }, "AiAutotagSettings"),
    },
    config: saved(typeRef("AiAutotagSettings")),
  }, async req => updateAiAutotagSettings(req.body as UpdateAiAutotagInput));

  app.get("/api/app-settings/tag-reparent", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the tag-reparent prompt",
      description: "The prompt template at the top of the generated tag-hierarchy reparenting prompt.",
    },
    config: read(typeRef("TagReparentSettings")),
  }, async () => getTagReparentSettings());

  app.put("/api/app-settings/tag-reparent", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the tag-reparent prompt",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom({
        type: "object",
        required: ["tagReparentPrompt"],
        additionalProperties: false,
        properties: {
          tagReparentPrompt: {
            type: "string",
          },
        },
      }, "TagReparentSettings"),
    },
    config: saved(typeRef("TagReparentSettings")),
  }, async req => updateTagReparentSettings(req.body as UpdateTagReparentInput));

  app.get("/api/app-settings/bookmark-ai-update", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the bookmark AI-update prompt",
      description: "The prompt template at the top of the field-update prompt on a bookmark's AI tab.",
    },
    config: read(typeRef("BookmarkAiUpdateSettings")),
  }, async () => getBookmarkAiUpdateSettings());

  app.put("/api/app-settings/bookmark-ai-update", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the bookmark AI-update prompt",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom({
        type: "object",
        required: ["bookmarkAiUpdatePrompt"],
        additionalProperties: false,
        properties: {
          bookmarkAiUpdatePrompt: {
            type: "string",
          },
        },
      }, "BookmarkAiUpdateSettings"),
    },
    config: saved(typeRef("BookmarkAiUpdateSettings")),
  }, async req => updateBookmarkAiUpdateSettings(req.body as UpdateBookmarkAiUpdateInput));

  app.get("/api/app-settings/ai-bulk-edit", {
    schema: {
      tags: ["app-settings"],
      summary: "Get AI bulk-edit prompt settings",
      description: "The prompt template for the AI Bulk Edit action, the tags it must never suggest, and whether it prefers leaf tags.",
    },
    config: read(typeRef("AiBulkEditSettings")),
  }, async () => getAiBulkEditSettings());

  app.put("/api/app-settings/ai-bulk-edit", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace AI bulk-edit prompt settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom({
        type: "object",
        required: ["aiBulkEditPrompt", "aiBulkEditExcludedTagIds", "aiBulkEditPreferLeafTags"],
        additionalProperties: false,
        properties: {
          aiBulkEditPrompt: {
            type: "string",
          },
          aiBulkEditExcludedTagIds: {
            type: "array",
            items: {
              type: "string",
            },
          },
          aiBulkEditPreferLeafTags: {
            type: "boolean",
          },
        },
      }, "AiBulkEditSettings"),
    },
    config: saved(typeRef("AiBulkEditSettings")),
  }, async req => updateAiBulkEditSettings(req.body as UpdateAiBulkEditInput));

  app.get("/api/app-settings/ai-prompt-builder", {
    schema: {
      tags: ["app-settings"],
      summary: "Get the AI prompt-builder preamble",
      description: "The preamble prepended to the AI Prompt Builder's generated prompt. Empty uses the built-in default.",
    },
    config: read(typeRef("AiPromptBuilderSettings")),
  }, async () => getAiPromptBuilderSettings());

  app.put("/api/app-settings/ai-prompt-builder", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace the AI prompt-builder preamble",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes.",
      body: describeFrom({
        type: "object",
        required: ["aiPromptBuilderPrompt"],
        additionalProperties: false,
        properties: {
          aiPromptBuilderPrompt: {
            type: "string",
          },
        },
      }, "AiPromptBuilderSettings"),
    },
    config: saved(typeRef("AiPromptBuilderSettings")),
  }, async req => updateAiPromptBuilderSettings(req.body as UpdateAiPromptBuilderInput));

  app.get("/api/app-settings/connectors", {
    schema: {
      tags: ["app-settings"],
      summary: "Get connector settings",
      description: "Endpoints and keys for the hosted metadata provider, ArchiveBox, Kavita, Plex, YouTube and CARTO. Keys are never returned: only whether one is set.",
    },
    config: read(typeRef("ConnectorsAppSettings")),
  }, async () => getConnectorsSettings());

  app.put("/api/app-settings/connectors", {
    schema: {
      tags: ["app-settings"],
      summary: "Replace connector settings",
      description: "Replaces the whole group: every field is required, so GET it first and send every field back with your changes. For each key or token field: `null` keeps the stored value, `\"\"` clears it, any other string replaces it. Send `null` to leave a key alone.",
      body: describeFrom(connectorsBody, "ConnectorsAppSettings", {
        hostedMetadataEndpoint: "Base URL of the hosted metadata provider, or `\"\"` to turn it off.",
        hostedMetadataProvider: "Which hosted metadata provider the endpoint speaks to.",
        hostedMetadataApiKey: "`null` keeps the stored key, `\"\"` clears it, any other string replaces it. Never returned by GET.",
        kavitaApiKey: "`null` keeps the stored key, `\"\"` clears it, any other string replaces it. Never returned by GET.",
        plexToken: "`null` keeps the stored token, `\"\"` clears it, any other string replaces it. Never returned by GET.",
        youtubeApiKey: "YouTube Data API key. `null` keeps the stored key, `\"\"` clears it, any other string replaces it. Never returned by GET.",
        cartoApiKey: "CARTO basemap tiles key. `null` keeps the stored key, `\"\"` clears it, any other string replaces it. Never returned by GET.",
      }),
    },
    config: saved(typeRef("ConnectorsAppSettings")),
  }, async req => updateConnectorsSettings(req.body as UpdateConnectorsSettingsInput));
}
