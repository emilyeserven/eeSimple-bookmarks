import assert from "node:assert/strict";
import { test } from "node:test";
import type { SectionEntry } from "@eesimple/types";
import { resolveChoiceValues } from "@eesimple/types";
import { buildApp } from "@/app";
import { applySectionPatch, sectionsContainEntry } from "@/services/bookmarkValueEndpoints";

const BOOKMARK = "11111111-1111-1111-1111-111111111111";
const PROPERTY = "22222222-2222-2222-2222-222222222222";

function entry(id: string, children?: SectionEntry[]): SectionEntry {
  return {
    id,
    name: id,
    type: "name",
    startValue: "",
    ...(children && {
      children,
    }),
  };
}

const tiered = [entry("ch1", [entry("ch1-a"), entry("ch1-b")]), entry("ch2")];

test("sectionsContainEntry finds tier-1 and child ids only", () => {
  assert.equal(sectionsContainEntry(tiered, "ch1"), true);
  assert.equal(sectionsContainEntry(tiered, "ch1-b"), true);
  assert.equal(sectionsContainEntry(tiered, "ch3"), false);
});

test("applySectionPatch completes a tier-1 entry and cascades to its children", () => {
  const next = applySectionPatch(tiered, "ch1", {
    completed: true,
  });
  assert.equal(next[0].completed, true);
  assert.deepEqual(next[0].children?.map(child => child.completed), [true, true]);
  assert.equal(next[1].completed, undefined);
});

test("applySectionPatch favorites a child without touching its siblings", () => {
  const next = applySectionPatch(tiered, "ch1-a", {
    isFavorite: true,
  });
  assert.deepEqual(next[0].children?.map(child => child.isFavorite), [true, undefined]);
  assert.equal(next[0].isFavorite, undefined);
});

test("resolveChoiceValues accepts slugs or labels case-insensitively and reports unknowns", () => {
  const items = [{
    label: "In Progress",
    value: "in-progress",
  }, {
    label: "Completed",
    value: "completed",
  }];
  assert.deepEqual(resolveChoiceValues(items, ["completed", "in progress", "COMPLETED", "Dropped"]), {
    values: ["completed", "in-progress"],
    unknown: ["Dropped"],
  });
});

async function inject(method: "PATCH" | "PUT", url: string, payload: unknown) {
  const app = await buildApp();
  const res = await app.inject({
    method,
    url,
    payload: payload as Record<string, unknown>,
  });
  await app.close();
  return res.statusCode;
}

test("PATCH section rejects an empty body and unknown fields", async () => {
  const url = `/api/bookmarks/${BOOKMARK}/sections/ch1`;
  assert.equal(await inject("PATCH", url, {}), 400);
  assert.equal(await inject("PATCH", url, {
    completed: "yes",
  }), 400);
});

test("PATCH section accepts { completed } (reaches the handler)", async () => {
  assert.notEqual(await inject("PATCH", `/api/bookmarks/${BOOKMARK}/sections/ch1`, {
    completed: true,
  }), 400);
});

test("PUT progress requires current and a uuid propertyId", async () => {
  assert.equal(await inject("PUT", `/api/bookmarks/${BOOKMARK}/progress/${PROPERTY}`, {
    total: 10,
  }), 400);
  assert.equal(await inject("PUT", `/api/bookmarks/${BOOKMARK}/progress/not-a-uuid`, {
    current: 3,
  }), 400);
  assert.notEqual(await inject("PUT", `/api/bookmarks/${BOOKMARK}/progress/${PROPERTY}`, {
    current: 3,
    total: 10,
  }), 400);
});

test("PUT choices requires values and rejects empty entries", async () => {
  assert.equal(await inject("PUT", `/api/bookmarks/${BOOKMARK}/choices/${PROPERTY}`, {}), 400);
  assert.equal(await inject("PUT", `/api/bookmarks/${BOOKMARK}/choices/${PROPERTY}`, {
    values: [""],
  }), 400);
  assert.notEqual(await inject("PUT", `/api/bookmarks/${BOOKMARK}/choices/${PROPERTY}`, {
    values: ["completed"],
  }), 400);
});
