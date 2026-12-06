/**
 * The sub-path the app is served under, e.g. `/bookmarks/` behind `tailscale serve --set-path`.
 *
 * It's Vite's `base` (always with a trailing slash), set at build time from the `BASE_URL`
 * environment variable in `vite.config.ts`, and `/` when the app owns the whole origin. The router's
 * `basepath`, every hand-built `/api/…` URL, and the server-issued `/api/…` image URLs all derive
 * from this one value.
 */
export const BASE_PATH: string = import.meta.env.BASE_URL;

/** The base path without its trailing slash (`""` at the root), for the router and display. */
export const BASE_PATH_NO_SLASH = BASE_PATH.replace(/\/+$/, "");

/** Prefix a root-relative app path (`/api/healthz`, `/quick-add`) with the base path. */
export function withBase(path: string, base: string = BASE_PATH): string {
  return `${base.replace(/\/+$/, "")}${path}`;
}

/**
 * The middleware hands back root-relative `/api/…` URLs for the images and files it serves
 * (favicons, avatars, screenshots, gallery objects). They're right when the app owns the origin, but
 * under a sub-path the browser would request them from the origin root, outside the app. This
 * `JSON.parse` reviver rewrites them once, at the API boundary, so every `<img src>` downstream
 * stays untouched. Returns `undefined` at the root so the parse skips the walk entirely.
 */
export function apiUrlReviver(base: string = BASE_PATH): ((key: string, value: unknown) => unknown) | undefined {
  if (base === "/") return undefined;
  return (_key, value) =>
    typeof value === "string" && value.startsWith("/api/") ? withBase(value, base) : value;
}
