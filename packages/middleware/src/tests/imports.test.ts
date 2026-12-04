import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "@/app";

test("POST /api/imports/ingest/url rejects a private (SSRF) URL", async () => {
  const app = await buildApp();
  const res = await app.inject({
    method: "POST",
    url: "/api/imports/ingest/url",
    payload: {
      url: "http://localhost/post",
    },
  });
  assert.equal(res.statusCode, 400);
  await app.close();
});

test("POST /api/imports/items/:itemId/approve keeps preFill.groupIds through validation", async () => {
  const app = await buildApp();
  let seen: unknown;
  // Capture the body after AJV has validated (and `removeAdditional` has stripped) it; the handler
  // itself needs a database, so its outcome isn't asserted.
  app.addHook("preHandler", async (req) => {
    if (req.url.endsWith("/approve")) seen = req.body;
  });
  await app.inject({
    method: "POST",
    url: "/api/imports/items/00000000-0000-4000-8000-000000000000/approve",
    payload: {
      preFill: {
        groupIds: ["g1"],
        personIds: ["p1"],
      },
    },
  });
  assert.deepEqual(seen, {
    preFill: {
      groupIds: ["g1"],
      personIds: ["p1"],
    },
  });
  await app.close();
});
