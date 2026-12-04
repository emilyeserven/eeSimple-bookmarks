import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { groupRoutes } from "@/routes/groups";
import { groupTypeRoutes } from "@/routes/groupTypes";

// The by-slug lookups once read `/by-slug:slug` (no slash), which Fastify parses as a param glued to
// the literal "by-slug": `/api/groups/by-slug/x` 404'd while `/api/groups/by-slugx` matched. Pin the
// slash so the documented `GET …/by-slug/{slug}` is the route that exists.
for (const [prefix, plugin] of [
  ["/api/groups", groupRoutes],
  ["/api/group-types", groupTypeRoutes],
] as const) {
  test(`${prefix}/by-slug/:slug is a real route`, async () => {
    const app = Fastify();
    await app.register(plugin);
    await app.ready();
    assert.equal(app.hasRoute({
      method: "GET",
      url: `${prefix}/by-slug/:slug`,
    }), true);
    assert.equal(app.hasRoute({
      method: "GET",
      url: `${prefix}/by-slug:slug`,
    }), false);
    await app.close();
  });
}
