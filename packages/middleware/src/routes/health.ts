import type { FastifyInstance } from "fastify";
import { obj, str } from "@/routes/docResponses";

/** Liveness probe used by the gateway and container orchestrators. */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  const handler = async () => ({
    status: "ok",
  });
  const schema = {
    tags: ["health"],
    summary: "Liveness check",
    description: "Returns `{ \"status\": \"ok\" }` while the API is up. Touches nothing else.",
  };
  const config = {
    docResponses: {
      200: obj("The API is up.", {
        status: str("Always `ok`."),
      }),
    },
  };

  // /healthz — probed directly by the gateway's waitForMiddleware() at the middleware's port.
  app.get("/healthz", {
    schema,
    config,
  }, handler);
  // /api/healthz — probed by the client (via the Vite dev proxy or the gateway's /api proxy).
  // The client can't reach /healthz directly (neither the Vite proxy nor the gateway proxy exposes
  // it to the browser), so this route makes the client probe resolve to a 200 instead of 404.
  app.get("/api/healthz", {
    schema,
    config,
  }, handler);
}
