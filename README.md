# eeSimple Bookmarks

Self-deploy app for saving and organizing bookmarks.

eeSimple Bookmarks is a full-stack TypeScript pnpm monorepo: a React client, a Fastify API, a shared types
package, and a production gateway that ties them together behind a single port. It mirrors the
tooling and architecture of [course-tracker](https://github.com/emilyeserven/course-tracker).

## Architecture

| Package | Scope | Description |
|---|---|---|
| `packages/types` | `@eesimple/types` | Shared TypeScript types (the API ↔ client contract). |
| `packages/middleware` | `@eesimple/middleware` | Fastify 5 API with Drizzle ORM + PostgreSQL, Swagger UI at `/docs`. |
| `packages/client` | `@eesimple/client` | React 19 + Vite + TanStack Router/Query/Form + Tailwind 4. |
| `packages/gateway` | `@eesimple/gateway` | Fastify reverse proxy and production entrypoint. |

**Build order:** types → middleware → client (the gateway has no build step).

**Tech stack:** Node 22, pnpm 10, TypeScript 5.9 (strict, ES2022). Quality gates via ESLint
(`@emilyeserven/eslint-config`), Husky + commitlint (Conventional Commits), and
[Fallow](https://github.com/fallow-rs/fallow) for dead-code / duplication / complexity audits.

## Local development

Prerequisites: Node 22, pnpm 10 (`corepack enable`), and Docker.

```bash
pnpm install                              # install all workspace dependencies
cp packages/middleware/.env.example packages/middleware/.env
pnpm dev                                  # starts Postgres, pushes the schema, runs all packages
```

`pnpm dev` brings up the database via Docker Compose, applies the schema (`drizzle-kit push`, after
the runtime-migrations hook), then runs the types watcher, the API (http://localhost:3001, docs
at `/docs`), and the client (http://localhost:5173) concurrently. The API auto-seeds a sample
bookmark on first run.

The schema is managed with **`drizzle-kit push`**, like
[course-tracker](https://github.com/emilyeserven/course-tracker): for additive changes (new tables,
columns, constraints) just edit `packages/middleware/src/db/schema.ts` — `push` diffs it against the
database and applies the delta on `pnpm dev` and on every deploy. There are no generated migration
files to write or commit.

Destructive or push-incompatible changes (dropping a column, `ALTER TYPE … ADD VALUE`, data
transforms) go in the idempotent runtime-migrations hook at
`packages/middleware/src/db/migrate.ts`, which runs before `push`.

> **Single-deployment upgrade caveat.** This app targets **one deployment**. Once a runtime migration
> or one-time boot backfill has applied to that database, it is pruned from the source (issue #862) —
> `migrate.ts` is kept but its list of steps is emptied, since a fresh database gets the complete
> schema from `push`. Because of this, **an old install cannot upgrade by jumping straight to the
> latest version**: it would skip the pruned steps. If you are ever self-hosting an older copy, upgrade
> **through the last release that still carried the full migration set** (the `0.1.10` release — the
> one immediately before this pruning) before moving to a newer version.

### Object storage (Garage) for bookmark images

Bookmark images are compressed to an 800px WebP and stored in **Garage**, an S3-compatible object
store that runs as its own container (defined in `docker-compose.yml`). The `docker compose` commands
below are for **local development** — on Coolify you don't run them by hand (see
[Deploy to Coolify](#deploy-to-coolify)). `pnpm dev` only starts Postgres, so set Garage up once:

**1. Start Garage:**

```bash
docker compose up -d garage
```

**2. Initialize it (one time only).** Run each command and copy what it prints where noted:

```bash
# a) Find the node ID:
docker compose exec garage /garage status
#    → copy the node ID listed under "HEALTHY NODES" (the long id before the first space).

# b) Give the node a storage layout (1G is plenty for images) and apply it:
docker compose exec garage /garage layout assign -z dc1 -c 1G <node-id>
docker compose exec garage /garage layout apply --version 1

# c) Create an access key — COPY the "Key ID" and "Secret key" it prints (the secret is shown once):
docker compose exec garage /garage key create bookmarks-key

# d) Create the bucket and let the key read/write it:
docker compose exec garage /garage bucket create bookmarks
docker compose exec garage /garage bucket allow bookmarks --read --write --key bookmarks-key
```

**3. Put the key into your env.** In `packages/middleware/.env`:

```
S3_ENDPOINT=http://localhost:3900
S3_REGION=garage
S3_BUCKET=bookmarks
S3_ACCESS_KEY_ID=<the Key ID from step 2c>
S3_SECRET_ACCESS_KEY=<the Secret key from step 2c>
```

**4. Run the app** (`pnpm dev`) and add an image to a bookmark. To confirm it landed in storage:

```bash
docker compose exec garage /garage bucket info bookmarks
```

> Without the `S3_*` values the app still runs — only image upload / auto-capture returns a 503.

### Useful commands

```bash
pnpm build            # build types → middleware → client
pnpm test             # run all package tests
pnpm typecheck        # strict type checking across packages
pnpm lint / lint:fix  # ESLint (run from the repo root)
pnpm verify:changed   # lint + typecheck + test only the changed packages
pnpm fallow           # dead-code / duplication / complexity audit
pnpm studio           # Drizzle Studio (database GUI)
pnpm push:dev         # run the migrations hook, then push the schema to the local database
```

To reset the database: `docker compose down -v && docker compose up --wait db && pnpm push:dev`.

## Optional integrations: self-hosted services & accounts

The base stack (client, middleware, gateway, Postgres, Garage) is everything you need to run
eeSimple Bookmarks. Everything below is **opt-in** — each integration is off until you set its
env vars (or fill them in on **Settings → Connectors**), and the app behaves identically without
it. Full details for each are in `packages/middleware/.env.example`.

| Integration | Kind | What it needs | Unlocks |
|---|---|---|---|
| Garage (or any S3-compatible store) | Self-hosted, **required for images** | `S3_ENDPOINT`/`S3_REGION`/`S3_BUCKET`/`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` | Bookmark image upload/auto-capture. See [Object storage (Garage)](#object-storage-garage-for-bookmark-images) above. |
| [Browserless](https://www.browserless.io/) (or any Microlink-compatible endpoint) | Self-hosted (`docker run -p 3000:3000 ghcr.io/browserless/chromium`) or hosted account | `HOSTED_METADATA_ENDPOINT` (+ optional `HOSTED_METADATA_API_KEY`) | Metadata scraping for JS-rendered / bot-protected pages that the keyless scraper can't read. |
| YouTube Data API v3 | Google account | `YOUTUBE_API_KEY` — create one for free in the [Google Cloud Console](https://console.cloud.google.com/apis/credentials) (enable "YouTube Data API v3", create an API key) | Reliable video duration/publish-date/description and channel avatars, replacing the scrape YouTube increasingly blocks. |
| Instagram profile API | Third-party hosted account | `INSTAGRAM_API_KEY` + `INSTAGRAM_API_ENDPOINT` (a `{handle}`-templated URL to your provider) | Author avatar/profile pulled from Instagram instead of the keyless embed scrape. |
| [ArchiveBox](https://archivebox.io/) | Self-hosted | `ARCHIVEBOX_ENDPOINT` | An "Archive now" link-out per bookmark, opened in your browser against your own instance (no token, no server-side calls). |
| [Kavita](https://www.kavitareader.com/) | Self-hosted | `KAVITA_ENDPOINT` + `KAVITA_API_KEY` (from Kavita → User Settings → API Key) | Link a bookmark to a Kavita series, a "View on Kavita" link-out, series cover import, and table-of-contents import. |
| [Plex](https://www.plex.tv/) | Self-hosted | `PLEX_ENDPOINT` + `PLEX_TOKEN` ([finding your token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/)) | Link a bookmark to a Plex movie/show/music item, a "View on Plex" link-out, and poster import. |
| Nominatim / Wikidata / Wikimedia Maps | Keyless, on by default; optionally self-hosted | `NOMINATIM_ENDPOINT` / `WIKIDATA_ENDPOINT` / `WIKIMEDIA_MAPS_ENDPOINT` | Locations geocoding. Works out of the box against the public instances; point these at self-hosted mirrors to keep lookups on-box. |
| `APP_SECRET` | Self-generated, not a third-party account | A long random string, e.g. `openssl rand -hex 32` | Encrypts API keys entered on **Settings → Connectors** at rest. Without it, keys set via the UI are stored as plaintext (still never returned by the API). |

None of these require a paid plan — Browserless, Kavita, Plex, and ArchiveBox are self-hosted
open-source projects you run yourself, and the YouTube/Instagram integrations use free API tiers.
Set the corresponding env vars (locally in `packages/middleware/.env`, or in Coolify's environment
for production) or fill them in from **Settings → Connectors** in the running app — either path
works, and a value set in the UI takes priority over the env var.

### Reaching a self-hosted service on a private network (LAN / VPN / Tailscale)

Most of the connectors above (Kavita, Plex, ArchiveBox, Browserless, self-hosted geocoders) point at
a service on **your own** network. The **Check connection** button and every server-side fetch run
from **inside the gateway container**, not from your browser — so the container has to be able to
both *resolve* and *route to* the address you enter. Give it an address it can reach:

- **Public domain / reverse-proxied** (`https://kavita.example.com`) — just works.
- **Same host or LAN** — use the host's or the service's **LAN IP** (e.g. `http://192.168.1.20:5000`).
  Don't use `localhost`/`127.0.0.1`: inside the container that's the container itself, not your
  machine. Containers route to the LAN through the host by default, so a LAN IP is reachable as-is.
- **Over a VPN / mesh (Tailscale, WireGuard, …)** — use the peer's **VPN IP**
  (e.g. Tailscale's `100.x.y.z`), **not** its VPN-DNS name. A default-bridge container can *route* to
  the VPN (its traffic is masqueraded through the host), but it does **not** inherit the host's VPN
  DNS resolver — so a MagicDNS name like `http://myserver:5000` fails to resolve even though the IP
  behind it is perfectly reachable. Using the IP sidesteps that entirely.

If you genuinely need the *name* to resolve, or your Docker host can't route to the network at all,
that's an environment-specific networking choice — keep it **out** of the shipped `docker-compose.yml`
so the app still deploys for everyone without your VPN. Add an untracked `docker-compose.override.yml`
(Docker Compose auto-merges it) on just your deployment, for example:

```yaml
# docker-compose.override.yml — local only, do not commit
services:
  gateway:
    # Pin a VPN/MagicDNS hostname to its IP so the container can resolve it…
    extra_hosts:
      - "myserver:100.68.29.108"
    # …or, if the container can't route to the network at all, share the host's network:
    # network_mode: host   # (then repoint DATABASE_URL/S3_ENDPOINT off the `db`/`garage`
    #                       #  service names — host networking drops Docker's internal DNS)
```

> **On Coolify:** `network_mode: host` and VPN-sidecar setups also change how Coolify's proxy reaches
> the app, so prefer handing the connector a directly reachable address (a LAN or VPN IP) whenever you
> can — it needs no infrastructure change at all.

### Serving the app under a sub-path (e.g. `tailscale serve --set-path`)

To share one hostname between several apps, serve this one under a path such as `/bookmarks`. Set
`BASE_URL` to that path for **both** the image build and the running container. With Docker Compose
one `.env` entry covers both:

```sh
# .env
BASE_URL=/bookmarks
GATEWAY_HOST_PORT=3001
```

```sh
docker compose up -d --build
tailscale serve --bg --set-path=/bookmarks http://127.0.0.1:3001
```

`BASE_URL` becomes Vite's `base`, so every asset in `index.html` loads from `/bookmarks/…`. It's also
the TanStack Router `basepath`, the prefix for every `/api` request (including the `/api/…` image
URLs the server returns), and the PWA scope / share target. It's baked into the client bundle, so
changing it needs a rebuild. Leave it unset (or `/`) to serve the app at the root.

The gateway takes the same `BASE_URL` at runtime and strips the prefix from any request that still
carries it, so it works whether the proxy in front strips the mount path or not. `tailscale serve`
strips it when the target has no path of its own (`http://127.0.0.1:3001`, not
`http://127.0.0.1:3001/bookmarks`); Caddy's `handle_path` strips it too, and `handle` doesn't.

If you use the browser extension, enter the full app URL including the path
(`https://<host>.ts.net/bookmarks`) as its server URL. **Settings → Extension** shows the exact value.

## Deploy to Coolify

eeSimple Bookmarks is built to self-deploy. In production a single Docker image (the repo-root `Dockerfile`)
runs the **gateway** on port **3000**: it serves the client's static build, proxies `/api/*` to the
middleware (spawned as a child process), and on boot brings the database schema up to date — it runs
the runtime-migrations hook (`dist/db/migrate.js`) and then `drizzle-kit push` — against
`DATABASE_URL`. The only configuration it needs is `DATABASE_URL`.

1. **Provision PostgreSQL.** In your Coolify project, add a PostgreSQL database (or use any external
   Postgres) and copy its connection string.
2. **Create the application.** New Resource → Application → connect this Git repository and branch →
   set the **Build Pack** to **Dockerfile** (Coolify uses the repo-root `Dockerfile`; no extra build
   configuration is required).
3. **Networking.** Expose container port **3000** and set the health check path to **`/healthz`**.
4. **Environment.** Add a single variable:

   ```
   DATABASE_URL=postgresql://<user>:<password>@<host>:5432/<database>
   ```

   (Coolify can inject the URL of a managed database for you.) The `POSTGRES_*` variables in
   `docker-compose.yml` are only for the local database and are **not** needed in Coolify.

   To browse the API docs on the deployed app, also set `DOCS_ENABLED=true` — the gateway then
   proxies the Swagger UI at `/docs` (it's off in production by default). The API is
   unauthenticated, so this makes the full surface publicly explorable; enable it deliberately.

   For a **faster image build**, the `BUILD_STORYBOOK` **build argument** (default `1`) can be set
   to `0` to skip the Storybook static build — the heaviest step of the image build (~1.5 GB of
   memory; it re-runs on every client change). An image built with `0` serves the app normally but
   404s `/storybook` until the next default build. With the Dockerfile build pack, set it in the
   application's **build arguments**; with the Docker Compose build pack (or a local
   `docker compose build`), set `BUILD_STORYBOOK=0` as an environment variable — the compose file
   threads it through as a build arg (`${BUILD_STORYBOOK:-1}`).

   URL metadata auto-fill works out of the box with keyless sources (oEmbed, Open Library / Google
   Books, DuckDuckGo icons). Two **optional, default-off** providers can be enabled for harder cases
   by setting their env vars (see `packages/middleware/.env.example`): a Microlink-compatible
   `HOSTED_METADATA_ENDPOINT` for JS-rendered / bot-protected pages, and a `YOUTUBE_API_KEY` for the
   YouTube Data API. Both fall back to the keyless path when unset; their status is shown on
   **Settings → Connectors**. A self-hosted [Kavita](https://www.kavitareader.com/) server can also
   be connected there (`KAVITA_ENDPOINT` + `KAVITA_API_KEY`, or via the Connectors page) to link
   bookmarks to a Kavita series, with a "View on Kavita" link-out and series cover import.
5. **Deploy.** Coolify builds the multi-stage image and starts the gateway. The schema is applied
   automatically on first boot. Visit the app URL and check `GET /healthz` returns `{"status":"ok"}`.

> **If the schema didn't apply automatically.** The gateway runs the runtime-migrations hook and
> then `drizzle-kit push` on boot. If a deploy logged a schema error and the app is failing against
> a stale schema, you can apply it by hand from the container terminal (Coolify → the app →
> **Terminal**). Run it from the middleware package, not the gateway working directory:
>
> ```bash
> cd /app/packages/middleware && node dist/db/migrate.js && pnpm exec drizzle-kit push
> ```
>
> Running these from `/app/packages/gateway` (the default directory) fails — the gateway package
> has no `drizzle-kit` dependency, no `drizzle.config.*`, and no migrations folder there.

### Object storage (Garage) for bookmark images

Bookmark images need an S3-compatible store. How Garage runs depends on your build pack:

**Docker Compose build pack (Coolify deploys `docker-compose.yml`).** Garage is already part of the
stack — Coolify starts `garage` next to `db` and `gateway`, and the `garage-data` / `garage-meta`
volumes from the compose file are managed by Coolify and **persist across redeploys**. There is
nothing to add and no volume to attach by hand. You only:

1. **Deploy the stack.** Coolify brings up `db`, `garage`, and `gateway` together — there is **no
   manual `docker compose up`** (that command is local-development only).
2. **Bootstrap Garage once.** Open the **`garage` container's Terminal** in Coolify (your stack → the
   `garage` service → **Terminal**). You're *inside* the container, so call the binary directly —
   **no `docker compose exec` prefix**:

   ```bash
   /garage status                                              # copy the node ID it prints
   /garage layout assign -z dc1 -c 1G <node-id>
   /garage layout apply --version 1
   /garage key create bookmarks-key                            # COPY the Key ID + Secret (shown once)
   /garage bucket create bookmarks
   /garage bucket allow bookmarks --read --write --key bookmarks-key
   ```

3. **Set the keys.** Add `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` (from step 2) to your Coolify
   environment, then redeploy. `S3_ENDPOINT` (`http://garage:3900`), `S3_REGION`, and `S3_BUCKET`
   already default correctly from `docker-compose.yml`.

**Using the Dockerfile build pack instead?** Then `docker-compose.yml` isn't used in production, so
add Garage as its **own** Coolify resource: New Resource → Docker Image `dxflrs/garage:v1.0.1`; mount
this repo's `garage.toml` at `/etc/garage.toml`; and **attach a persistent volume to both
`/var/lib/garage/data` and `/var/lib/garage/meta`** — without it, every redeploy wipes your images.
Run the same bootstrap (above) in that resource's Terminal, then add all five `S3_*` vars to the
**app** resource (`S3_ENDPOINT=http://<garage-service-name>:3900`) and redeploy.

> **Troubleshooting images.**
> - **Upload returns 503 / "storage not configured"** → `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`
>   is missing or wrong (set them *after* the bootstrap, then redeploy).
> - **`AccessDenied` in the logs** → the key wasn't granted on the bucket (re-run `bucket allow`).
> - **App can't reach storage** → `S3_ENDPOINT` must be Garage's **internal** hostname
>   (`http://garage:3900`), not `localhost`.
> - **Images vanish after a redeploy** → the Garage data volume isn't persisting (compose volumes
>   persist by default; on the Dockerfile path, make sure you attached one).

### How it works in production

The gateway (`packages/gateway/server.js`) spawns the middleware, restarts it with exponential
backoff if it crashes, waits for its `/healthz` probe, and serves `packages/client/dist` with an
SPA fallback. Everything runs in one container.

**Smoke-test the production image locally:**

```bash
docker compose up --build      # gateway on http://localhost:3000, Postgres alongside
```

#### Deploying with the Docker Compose build pack

If you deploy this `docker-compose.yml` directly (instead of the Dockerfile build pack above),
the `db` service publishes Postgres on the host. On a shared Coolify host where another stack
already binds host port `5432` (e.g. [course-tracker](https://github.com/emilyeserven/course-tracker)),
this fails with `Bind for 0.0.0.0:5432 failed: port is already allocated`. Set a free host port
for this stack — the gateway still reaches Postgres internally at `db:5432`, so only the host-side
mapping changes:

```
POSTGRES_HOST_PORT=5433
GATEWAY_HOST_PORT=3000
```

## Releases

Versioning and `CHANGELOG.md` are automated by
[release-please](https://github.com/googleapis/release-please) from Conventional Commit messages.
Use `type(scope): description` (e.g. `feat: add bookmark tag filtering`).
