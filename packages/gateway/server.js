// eeSimple Bookmarks production gateway.
//
// A single Fastify entrypoint that:
//   1. applies the database schema on boot (runtime-migrations hook + drizzle-kit push),
//   2. spawns the middleware API as a child process and respawns it with backoff,
//   3. proxies `/api/*` to the middleware,
//   4. serves the client's static build (with SPA fallback),
//   5. serves the Storybook static build at `/storybook` when DOCS_ENABLED is on,
//   6. exposes `/healthz` for orchestrators,
//   7. sets browser security headers (CSP, X-Frame-Options, …) via @fastify/helmet.
//
// The only configuration it needs in production is `DATABASE_URL`.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import fastifyHelmet from "@fastify/helmet";
import fastifyHttpProxy from "@fastify/http-proxy";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, "..", "..");
const middlewareDir = join(appRoot, "packages", "middleware");
const clientDist = join(appRoot, "packages", "client", "dist");
const storybookDist = join(appRoot, "packages", "client", "storybook-static");

const GATEWAY_PORT = Number(process.env.PORT ?? 3000);

// The sub-path the client was built for (`BASE_URL`, e.g. `/bookmarks`), without a trailing slash;
// "" when the app owns the whole origin. Some proxies strip the mount path before forwarding
// (`tailscale serve --set-path`, Caddy's `handle_path`) and some keep it (Caddy's `handle`, nginx
// `location` without a trailing-slash `proxy_pass`). Stripping it here when present makes the
// gateway work behind either: every route below is matched against the root-relative path.
const BASE_PATH = (process.env.BASE_URL ?? "").trim().replace(/^\/+|\/+$/g, "");
const BASE_PREFIX = BASE_PATH ? `/${BASE_PATH}` : "";

/** Drop the base path from a request URL (`/bookmarks/api/x` → `/api/x`, `/bookmarks` → `/`). */
function stripBasePath(url) {
  if (!BASE_PREFIX || !url.startsWith(BASE_PREFIX)) return url;
  const rest = url.slice(BASE_PREFIX.length);
  if (rest === "") return "/";
  if (rest.startsWith("/")) return rest;
  if (rest.startsWith("?")) return `/${rest}`;
  // `/bookmarksfoo` is a different path, not this app's prefix.
  return url;
}
const MIDDLEWARE_PORT = Number(process.env.MIDDLEWARE_PORT ?? 3001);
const MIDDLEWARE_URL = `http://127.0.0.1:${MIDDLEWARE_PORT}`;

// How long to wait for the database to accept connections before giving up the
// boot, and how many times to retry the schema push once it is reachable.
const DB_WAIT_TIMEOUT_MS = Number(process.env.DB_WAIT_TIMEOUT_MS ?? 60_000);
const SCHEMA_PUSH_ATTEMPTS = Number(process.env.SCHEMA_PUSH_ATTEMPTS ?? 5);

// How long to wait for the middleware's /healthz to come up before starting the gateway anyway.
// Generous by default so modest hardware (e.g. a Raspberry Pi) has time to boot the API.
const MIDDLEWARE_WAIT_TIMEOUT_MS = Number(process.env.MIDDLEWARE_WAIT_TIMEOUT_MS ?? 60_000);

// Whether to proxy the Swagger/OpenAPI docs (`/docs`) through to the middleware, and serve the
// Storybook static build (`/storybook`) from this gateway. `DOCS_ENABLED` overrides explicitly
// (`true`/`1` on, `false`/`0` off); when unset it defaults to on outside production and off in
// production. The middleware parses this same flag the same way to decide whether to register the
// docs at all — keep the two in sync (see packages/middleware/src/app.ts).
function docsEnabled() {
  const flag = process.env.DOCS_ENABLED;
  if (flag === undefined || flag === "") return (process.env.NODE_ENV ?? "production") !== "production";
  return flag === "true" || flag === "1";
}
const DOCS_ENABLED = docsEnabled();

// Content-Security-Policy for the client app. The SPA's own scripts/styles/API calls are all
// same-origin; the only third-party origins it needs are:
//   - map tiles (Leaflet loads them as plain <img>s): OpenStreetMap and CARTO — see
//     packages/client/src/lib/basemapTiles.ts,
//   - remote images (favicons, avatars, og:image previews, YouTube thumbnails) from arbitrary
//     hosts, so `img-src` allows any http(s) origin rather than a list that would rot,
//   - the YouTube player iframe (BookmarkDetailMedia), on youtube.com or youtube-nocookie.com.
// `style-src 'unsafe-inline'` is required: React `style={…}` props and Leaflet's positioning both
// write inline style attributes.
//
// `upgrade-insecure-requests` is deliberately turned off: the app is commonly reached over plain
// http (a LAN IP or Tailscale address with no TLS), and that directive would make the browser
// rewrite every same-origin asset request to https, which then fails and blanks the page.
const CONTENT_SECURITY_POLICY_DIRECTIVES = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "object-src": ["'none'"],
  "frame-ancestors": ["'self'"],
  "form-action": ["'self'"],
  "script-src": ["'self'"],
  "script-src-attr": ["'none'"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "font-src": ["'self'", "data:"],
  "img-src": ["'self'", "data:", "blob:", "https:", "http:"],
  "media-src": ["'self'", "blob:"],
  "connect-src": ["'self'"],
  "worker-src": ["'self'"],
  "manifest-src": ["'self'"],
  "frame-src": ["https://www.youtube.com", "https://www.youtube-nocookie.com"],
  "upgrade-insecure-requests": null,
};

// Storybook's static build (`/storybook`, only served when DOCS_ENABLED) relies on inline
// bootstrap scripts, so it can't run under the app's CSP. It's a dev/docs surface, so it simply
// gets no CSP header; every other helmet header still applies.
const CSP_EXEMPT_PREFIXES = ["/storybook"];

let middlewareChild = null;
let shuttingDown = false;
let restartDelay = 500;
const MAX_RESTART_DELAY = 16_000;

function binPath() {
  return [
    join(middlewareDir, "node_modules", ".bin"),
    join(appRoot, "node_modules", ".bin"),
    process.env.PATH ?? "",
  ].join(":");
}

/** Run a one-shot command and resolve with its exit code (never rejects). */
function runOnce(command, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        PATH: binPath(),
      },
    });
    child.on("error", (err) => {
      console.error(`[gateway] "${command}" failed to start: ${err.message}`);
      resolve(1);
    });
    child.on("exit", code => resolve(code ?? 0));
  });
}

/** Parse DATABASE_URL into the host/port the schema push will connect to. */
function databaseEndpoint() {
  // Treat an empty string as "unset": drizzle.config.ts only falls back to
  // localhost when DATABASE_URL is null/undefined, so a blank value would
  // otherwise sail through and fail later with no explanation.
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname,
      port: Number(parsed.port) || 5432,
    };
  }
  catch {
    return null;
  }
}

/** Resolve true once a TCP connection to host:port succeeds, false otherwise. */
function probe(host, port) {
  return new Promise((resolve) => {
    const socket = connect({
      host,
      port,
    });
    const settle = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(3_000);
    socket.once("connect", () => settle(true));
    socket.once("error", () => settle(false));
    socket.once("timeout", () => settle(false));
  });
}

/** Poll until the database accepts a connection, or return false on timeout. */
async function waitForDatabase(host, port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let delay = 500;
  for (;;) {
    if (await probe(host, port)) return true;
    if (Date.now() >= deadline) return false;
    console.log(`[gateway] database at ${host}:${port} not ready; retrying in ${delay}ms…`);
    await new Promise(resolve => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 8_000);
  }
}

async function applySchema() {
  // The database is frequently not reachable the instant the gateway starts (a
  // managed Postgres still warming up, internal DNS not resolved yet). Without
  // this wait, drizzle-kit would exit non-zero, abort the boot, and crashloop
  // the deploy with no useful log — drizzle-kit swallows the connection error.
  const endpoint = databaseEndpoint();
  if (!endpoint) {
    console.error("[gateway] DATABASE_URL is unset or not a valid URL; cannot apply the schema. Set DATABASE_URL and redeploy.");
    process.exit(1);
  }

  console.log(`[gateway] waiting for database at ${endpoint.host}:${endpoint.port}…`);
  if (!(await waitForDatabase(endpoint.host, endpoint.port, DB_WAIT_TIMEOUT_MS))) {
    console.error(`[gateway] database at ${endpoint.host}:${endpoint.port} not reachable within ${DB_WAIT_TIMEOUT_MS}ms; aborting boot.`);
    process.exit(1);
  }

  // Apply the schema in two phases, mirroring the middleware's `push:prod` script (and course-tracker):
  //   1. Run the runtime-migrations hook (`dist/db/migrate.js`) — idempotent, imperative steps for
  //      the destructive / push-incompatible changes (DROP COLUMN, ALTER TYPE … ADD VALUE, data
  //      transforms). They run first so they remove anything destructive from the diff push computes
  //      next. (There are none yet, so this is a no-op until one is added.)
  //   2. `drizzle-kit push` reconciles the schema for every additive change (new tables/columns/
  //      constraints) by diffing schema.ts against the live database. Because step 1 keeps the diff
  //      additive, push never hits a data-loss change — so it needs no `--force` and won't block on
  //      an interactive prompt in this non-TTY deploy. (We deliberately do NOT pass `--force`: it
  //      does not suppress drizzle-kit's `pgSuggestions` truncation prompts anyway, and it would
  //      apply genuinely destructive diffs silently. Any NOT NULL column or unique constraint on a
  //      populated table MUST be pre-applied in step 1 so push's diff stays additive.)
  const migrateJs = join(middlewareDir, "dist", "db", "migrate.js");
  let delay = 1_000;
  for (let attempt = 1; ; attempt++) {
    console.log("[gateway] running database migrations…");
    let code = await runOnce(process.execPath, [migrateJs], middlewareDir);
    if (code === 0) {
      console.log("[gateway] applying schema (drizzle-kit push)…");
      code = await runOnce("drizzle-kit", ["push"], middlewareDir);
    }
    if (code === 0) return;
    // A broken schema apply only surfaces later as confusing per-query failures, so fail fast
    // and let the orchestrator restart the container — but retry a few times first to ride out
    // a database that accepted the TCP connection just before it was ready to serve queries.
    if (attempt >= SCHEMA_PUSH_ATTEMPTS) {
      console.error(`[gateway] schema apply failed (exit ${code}) after ${attempt} attempts; aborting boot.`);
      process.exit(1);
    }
    console.error(`[gateway] schema apply exited with ${code}; retrying (attempt ${attempt + 1}/${SCHEMA_PUSH_ATTEMPTS}) in ${delay}ms…`);
    await new Promise(resolve => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 8_000);
  }
}

function startMiddleware() {
  middlewareChild = spawn(process.execPath, [join(middlewareDir, "dist", "index.js")], {
    cwd: middlewareDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV ?? "production",
      PORT: String(MIDDLEWARE_PORT),
      HOST: "127.0.0.1",
    },
  });

  middlewareChild.on("exit", (code, signal) => {
    middlewareChild = null;
    if (shuttingDown) return;
    console.error(
      `[gateway] middleware exited (code=${code}, signal=${signal}); restarting in ${restartDelay}ms`,
    );
    setTimeout(startMiddleware, restartDelay);
    restartDelay = Math.min(restartDelay * 2, MAX_RESTART_DELAY);
  });

  // Reset the backoff once the process has stayed up for a while.
  setTimeout(() => {
    restartDelay = 500;
  }, 30_000);
}

async function waitForMiddleware(timeoutMs = MIDDLEWARE_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${MIDDLEWARE_URL}/healthz`);
      if (res.ok) return true;
    }
    catch {
      // not up yet
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return false;
}

async function startGateway() {
  const app = Fastify({
    logger: false,
    rewriteUrl: req => stripBasePath(req.url),
  });

  // Security headers on every response (app shell, static assets, proxied /api). Registered first
  // so its onRequest hook runs before any route. See CONTENT_SECURITY_POLICY_DIRECTIVES above.
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: CONTENT_SECURITY_POLICY_DIRECTIVES,
    },
    // TLS (if any) is terminated in front of the gateway (Coolify's proxy / Tailscale), and the app
    // is often served over plain http on the LAN. HSTS belongs to whatever terminates TLS, and on
    // the gateway it could pin a hostname to https that has no certificate.
    strictTransportSecurity: false,
    // Helmet's default (`no-referrer`) breaks two things: OpenStreetMap's tile servers reject
    // tile requests without a Referer (https://operations.osmfoundation.org/policies/tiles/), and
    // the YouTube embed player refuses to play without one. This is the browser's own default.
    referrerPolicy: {
      policy: "strict-origin-when-cross-origin",
    },
  });

  app.addHook("onSend", async (req, reply, payload) => {
    if (CSP_EXEMPT_PREFIXES.some(prefix => req.url.startsWith(prefix))) {
      reply.removeHeader("content-security-policy");
    }
    return payload;
  });

  await app.register(fastifyHttpProxy, {
    upstream: MIDDLEWARE_URL,
    prefix: "/api",
    rewritePrefix: "/api",
    // @fastify/reply-from defaults to 10 s, which is too short for screenshot
    // requests that include a waitFor delay (up to 30 s + 30 s = 60 s).
    undici: {
      headersTimeout: 70_000,
      bodyTimeout: 70_000,
    },
  });

  // Swagger UI lives on the middleware at `/docs` (HTML, `/docs/json`, `/docs/yaml`, `/docs/static/*`
  // all sit under that one prefix). It's only reachable through the gateway when we proxy it, and
  // only worth proxying when the middleware actually registered it — both are gated on DOCS_ENABLED.
  // Registering this proxy also means `/docs` no longer falls through to the SPA index.html below.
  if (DOCS_ENABLED) {
    await app.register(fastifyHttpProxy, {
      upstream: MIDDLEWARE_URL,
      prefix: "/docs",
      rewritePrefix: "/docs",
    });
  }

  app.get("/healthz", async () => ({
    status: "ok",
  }));

  if (existsSync(clientDist)) {
    await app.register(fastifyStatic, {
      root: clientDist,
      wildcard: false,
    });

    // Storybook's static build, served under `/storybook` and gated on DOCS_ENABLED like the docs.
    // `decorateReply: false` because the client registration above already owns `reply.sendFile`
    // (used by the SPA fallback). `redirect: true` sends `/storybook` → `/storybook/` so Storybook's
    // relative asset URLs resolve. Built into the image unconditionally; only the serving is gated.
    if (DOCS_ENABLED && existsSync(storybookDist)) {
      await app.register(fastifyStatic, {
        root: storybookDist,
        prefix: "/storybook/",
        decorateReply: false,
        redirect: true,
        wildcard: false,
      });
    }

    // SPA fallback: serve index.html for client-side navigation routes.
    // Only respond with the app shell when the request explicitly accepts text/html (i.e. a
    // browser navigation). Asset requests — JS, CSS, fonts, images — and the browser's service
    // worker update fetch all send `Accept: */*` without text/html, so missing assets (e.g. sw.js
    // or share-target-sw.js absent from the build) get a proper 404 rather than the HTML shell.
    // Serving HTML for a service worker script causes Chrome to report "An unknown error occurred
    // when fetching the script" because the MIME type is wrong for a SW registration/update.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api")) {
        const accept = req.headers.accept ?? "";
        if (accept.includes("text/html")) {
          return reply.sendFile("index.html");
        }
      }
      return reply.code(404).send({
        message: "Not found",
      });
    });
  }
  else {
    console.warn(`[gateway] client build not found at ${clientDist} — serving API only.`);
  }

  await app.listen({
    port: GATEWAY_PORT,
    host: "0.0.0.0",
  });
  console.log(`[gateway] listening on http://0.0.0.0:${GATEWAY_PORT}`);
}

function shutdown(signal) {
  shuttingDown = true;
  if (middlewareChild) middlewareChild.kill(signal);
  process.exit(0);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => shutdown(signal));
}

await applySchema();
startMiddleware();
if (await waitForMiddleware()) {
  console.log(`[gateway] middleware healthy at ${MIDDLEWARE_URL}`);
}
else {
  // Don't fail the boot — the gateway still serves the client and will proxy successfully once the
  // middleware recovers — but say so plainly. Until then, every `/api` request returns
  // `ECONNREFUSED ${MIDDLEWARE_PORT}`; the usual causes are the middleware crash-looping (look for
  // "[gateway] middleware exited" above — a SIGKILL there means it was out-of-memory killed) or a
  // boot step that never finished.
  console.error(
    `[gateway] middleware did not become healthy at ${MIDDLEWARE_URL} within ${MIDDLEWARE_WAIT_TIMEOUT_MS}ms; `
    + "/api requests will fail with ECONNREFUSED until it does. Check the middleware logs above.",
  );
}
await startGateway();
