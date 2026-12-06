/// <reference types="vitest/config" />
import type { Plugin } from "vite";

import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// --- Test-file partition for the three-project Vitest split (see the `test` block below). ---
// Mock-free files run with `isolate: false` (persistent workers: jsdom + the module graph are
// created once per worker instead of once per file — the bulk of the suite's former cost).
// Files using module mocks or global stubs keep default per-file isolation; project scoping
// guarantees their workers are never shared with fast-project files, so leakage into the fast
// path is impossible by construction.
// Caveat: this partition is computed at config load. In watch mode, adding a `vi.mock`/stub
// call to a previously mock-free file doesn't reclassify it until the vitest process restarts.
// CI and `vitest run` always cold-load the config, so they always see the correct partition.
function listTestFiles(dir: string): string[] {
  return readdirSync(dir, {
    withFileTypes: true,
  }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listTestFiles(path);
    return /\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const allTestFiles = listTestFiles(fileURLToPath(new URL("./src", import.meta.url)));
// Anything that mutates worker-global state vitest only resets under isolation: module mocks
// (the mocker registry is worker-global) and global/env/time stubs.
const usesIsolationDependentApi = (src: string) =>
  /\bvi\.(mock|doMock|unmock|hoisted|stubGlobal|stubEnv|setSystemTime)\s*\(/.test(src);
const hasNodePragma = (src: string) => src.includes("@vitest-environment node");

const mockedFiles: string[] = [];
const nodeFastFiles: string[] = [];
const domFastFiles: string[] = [];
for (const file of allTestFiles) {
  const src = readFileSync(file, "utf8");
  if (usesIsolationDependentApi(src)) mockedFiles.push(file);
  else if (hasNodePragma(src)) nodeFastFiles.push(file);
  else domFastFiles.push(file);
}
if (mockedFiles.length + nodeFastFiles.length + domFastFiles.length !== allTestFiles.length) {
  throw new Error("Test partition lost files — fix the classifier in vite.config.ts");
}

// --- The sub-path the app is served under (`BASE_URL`). ---
// Set `BASE_URL=/bookmarks` (or `/bookmarks/`) at build time to serve the app from a sub-path, e.g.
// behind `tailscale serve --set-path=/bookmarks`. Normalized to Vite's form — leading and trailing
// slash, `/` when unset — and read in the app as `import.meta.env.BASE_URL` (see src/lib/basePath.ts),
// which feeds the router basepath and every `/api` URL. The production gateway takes the same
// variable at runtime (packages/gateway/server.js).
function normalizeBase(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}/` : "/";
}
const base = normalizeBase(process.env.BASE_URL);
const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// --- The browser extension download (`/extension/eesimple-extension.zip`). ---
// Built by `packages/extension` (`wxt build && wxt zip`, which runs before this package in the root
// build and the Dockerfile). Served from its build output in dev and copied into `dist/` on build, so
// the generated zip never lives in this package's source tree.
const EXTENSION_ZIP_URL = "/extension/eesimple-extension.zip";
// Joined rather than written as `new URL("../extension/…", import.meta.url)`: fallow reads that form as
// a module import, and the zip doesn't exist until the extension is built, so the audit flagged it.
const extensionZipSource = join(dirname(fileURLToPath(import.meta.url)), "../extension/.output/eesimple-extension.zip");

function extensionZip(): Plugin {
  let outDir = "dist";
  // Vitest (and the dev server) also fire `closeBundle`, with a placeholder outDir — copy only on `vite build`.
  let isBuild = false;
  return {
    name: "eesimple-extension-zip",
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
      isBuild = config.command === "build" && !process.env.VITEST;
    },
    configureServer(server) {
      server.middlewares.use(`${base}${EXTENSION_ZIP_URL.slice(1)}`, (_req, res, next) => {
        if (!existsSync(extensionZipSource)) return next();
        res.setHeader("Content-Type", "application/zip");
        createReadStream(extensionZipSource).pipe(res);
      });
    },
    closeBundle() {
      if (!isBuild) return;
      if (!existsSync(extensionZipSource)) {
        this.warn(`${extensionZipSource} not found — build @eesimple/extension first; the Extension settings download will 404.`);
        return;
      }
      const target = join(outDir, EXTENSION_ZIP_URL);
      mkdirSync(dirname(target), {
        recursive: true,
      });
      copyFileSync(extensionZipSource, target);
    },
  };
}

export default defineConfig({
  base,
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  plugins: [
    // The router plugin must run before the React plugin.
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
    extensionZip(),
    // PWA shell: makes the app installable so Android registers it as a share target
    // (Web Share Target API). The service worker is generated by Workbox; the manifest's
    // `share_target` POSTs a shared URL/title/text to `/quick-add`, where our custom
    // `share-target-sw.js` (imported into the generated SW) intercepts it, saves to the Inbox,
    // and fires a notification — so an Android share never has to open the app UI.
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      workbox: {
        // The icon registry chunk bundles the full Lucide + Phosphor icon sets (the icon
        // picker exposes every icon), so it exceeds Workbox's default 2 MiB precache limit.
        // Lift the cap so the chunk is still precached for offline use. Keep an eye on this
        // if the icon libraries grow further.
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        // SPA navigation fallback, but never shadow the gateway's API/docs/storybook routes.
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [new RegExp(`^${escapedBase}(api|docs|storybook)`)],
        // Layer our share-target POST handler onto the generated SW. The `?v=` is part of the
        // generated sw.js bytes, so bumping it forces the SW (and the re-imported script) to
        // update — editing share-target-sw.js alone would otherwise be missed. Bump on change.
        importScripts: [`${base}share-target-sw.js?v=3`],
      },
      manifest: {
        name: "eeSimple Bookmarks",
        short_name: "Bookmarks",
        description: "Save and organize bookmarks.",
        start_url: base,
        scope: base,
        display: "standalone",
        background_color: "#0f172a",
        theme_color: "#0f172a",
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        // Registers the app in Android's share sheet. The share POSTs (multipart) to
        // `/quick-add`; `share-target-sw.js` intercepts the POST in the service worker, saves
        // the link to the Inbox, and shows a notification instead of opening the app. (The
        // bookmarklet still GETs `/quick-add?url=…`, which the React route handles as before —
        // the SW only claims the POST, so the two consumers no longer collide.)
        share_target: {
          action: `${base}quick-add`,
          method: "POST",
          enctype: "multipart/form-data",
          params: {
            title: "title",
            text: "text",
            url: "url",
          },
        },
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      // The middleware only knows `/api`, so drop the base path on the way through.
      [`${base}api`]: {
        target: "http://localhost:3001",
        rewrite: path => path.slice(base.length - 1),
      },
    },
  },
  test: {
    globals: true,
    // No test asserts on real CSS (the one getComputedStyle consumer stubs it), so skip CSS
    // processing entirely.
    css: false,
    setupFiles: ["./src/test-utils/setup.ts"],
    // groupOrder phases the projects (node -> dom -> mocked) so workers of one environment
    // finish before the next starts — interleaving environments would churn the persistent
    // workers that `isolate: false` relies on.
    projects: [
      {
        extends: true,
        test: {
          name: "node-fast",
          environment: "node",
          include: nodeFastFiles,
          isolate: false,
          sequence: {
            groupOrder: 0,
          },
        },
      },
      {
        extends: true,
        test: {
          name: "dom-fast",
          environment: "jsdom",
          include: domFastFiles,
          isolate: false,
          sequence: {
            groupOrder: 1,
          },
        },
      },
      {
        extends: true,
        test: {
          name: "mocked",
          environment: "jsdom", // per-file `@vitest-environment node` pragmas still win
          include: mockedFiles,
          pool: "threads", // isolated per-file workers; threads spawn cheaper than forks
          sequence: {
            groupOrder: 2,
          },
        },
      },
    ],
  },
});
