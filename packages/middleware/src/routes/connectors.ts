import type { FastifyInstance } from "fastify";
import type { ConnectorsStatus } from "@eesimple/types";
import { archiveBoxBaseUrl } from "@/services/archiveBox";
import { geocodingEnabled, geocodingEndpoint } from "@/services/geocoding";
import { wikidataEnabled, wikidataEndpoint } from "@/services/wikidataGeocoding";
import { hostedMetadataEnabledAsync, hostedMetadataProviderAsync } from "@/services/hostedMetadata";
import { instagramApiEnabled } from "@/services/socialImages";
import { kavitaEnabledAsync } from "@/services/kavita";
import { getPlexMachineIdentifier, plexEnabledAsync } from "@/services/plex";
import { getActiveHostedEndpoint, getActiveKavitaEndpoint, getActiveKavitaSidebarUrl, getActivePlexEndpoint, getDecryptedCartoApiKey, getYoutubeEmbedUsesNoCookie } from "@/services/appSettings";
import { youtubeApiEnabledAsync } from "@/services/youtube";
import { isObjectStoreConfigured } from "@/utils/objectStore";
import { typeRef } from "@/routes/docResponses";

/**
 * Connector status, mounted under `/api`. Reports which optional/gated metadata connectors are
 * configured so the Settings → Connectors page can show live Active/Inactive badges. Carries no
 * server credentials — only booleans, the hosted provider's name, and the (non-secret) ArchiveBox
 * base URL the client needs to build archive link-outs.
 *
 * The one exception is `basemap.cartoApiKey`, returned raw on purpose: CARTO's map tiles are
 * fetched by Leaflet in the browser, so that key has to reach the client to go in the tile URL.
 * It's a low-value, referrer-restrictable, fair-use basemap key — not a server credential — and
 * every other key here still stays inside the middleware.
 */
export async function connectorsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/connectors", {
    schema: {
      tags: ["connectors"],
      summary: "Get connector status",
      description: "Which optional connectors are configured (hosted metadata, YouTube, Instagram, object storage, ArchiveBox, Kavita, Plex, geocoding, Wikidata). Only booleans and non-secret base URLs, except `basemap.cartoApiKey`, which the browser needs for map tiles. To change them, use `PUT /api/app-settings/connectors`.",
    },
    config: {
      docResponses: {
        200: typeRef("ConnectorsStatus"),
      },
    },
  }, async (): Promise<ConnectorsStatus> => {
    const archiveUrl = await archiveBoxBaseUrl();
    const storageConfigured = isObjectStoreConfigured();
    return {
      hostedMetadata: {
        enabled: await hostedMetadataEnabledAsync(),
        provider: await hostedMetadataProviderAsync(),
        // Non-secret base URL so the client can link out to the provider's instance (e.g. Browserless).
        baseUrl: await getActiveHostedEndpoint(),
      },
      youtubeDataApi: {
        enabled: await youtubeApiEnabledAsync(),
      },
      youtubeEmbed: {
        useNoCookie: await getYoutubeEmbedUsesNoCookie(),
      },
      instagram: {
        apiKey: instagramApiEnabled(),
      },
      instagramReelArchive: {
        // The video URL is extracted keylessly (Instagram's public embed endpoint); object storage
        // (to store the MP4) is the only hard requirement. A configured Browserless instance is an
        // optional fallback for reels the keyless embed doesn't expose.
        enabled: storageConfigured,
      },
      objectStorage: {
        configured: storageConfigured,
      },
      archiveBox: {
        enabled: Boolean(archiveUrl),
        baseUrl: archiveUrl,
      },
      kavita: {
        // Enabled requires both the base URL and the API key; the base URL alone is still returned
        // (non-secret) so the client can build series deep links.
        enabled: await kavitaEnabledAsync(),
        baseUrl: await getActiveKavitaEndpoint(),
        // Optional browser-facing override for the sidebar link-out; null = fall back to baseUrl.
        sidebarUrl: await getActiveKavitaSidebarUrl(),
      },
      plex: {
        // Enabled requires both the base URL and the token. The base URL and the server's
        // machineIdentifier (non-secret) are returned so the client can build item deep links; the
        // machineIdentifier is null until Plex is reachable (it's read from /identity and cached).
        enabled: await plexEnabledAsync(),
        baseUrl: await getActivePlexEndpoint(),
        machineIdentifier: await getPlexMachineIdentifier(),
      },
      geocoding: {
        enabled: geocodingEnabled(),
        endpoint: geocodingEndpoint(),
      },
      wikidata: {
        enabled: wikidataEnabled(),
        endpoint: wikidataEndpoint(),
      },
      basemap: {
        // Browser-facing by design — Leaflet fetches CARTO's tiles directly. See the file doc above.
        cartoApiKey: await getDecryptedCartoApiKey(),
      },
    };
  });
}
