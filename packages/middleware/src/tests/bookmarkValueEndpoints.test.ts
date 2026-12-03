import assert from "node:assert/strict";
import { test } from "node:test";
import type { SectionEntry } from "@eesimple/types";
import { nextUnreadSectionId, resolveChoiceValues, sectionIdsUpTo } from "@eesimple/types";
import { buildApp } from "@/app";
import {
  applySectionPatch,
  buildReadingState,
  groupSectionIdsByRow,
  resolveSectionsTarget,
  sectionsContainEntry,
} from "@/services/bookmarkValueEndpoints";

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

test("PUT progress requires current and accepts a property slug", async () => {
  assert.equal(await inject("PUT", `/api/bookmarks/${BOOKMARK}/progress/${PROPERTY}`, {
    total: 10,
  }), 400);
  assert.notEqual(await inject("PUT", `/api/bookmarks/${BOOKMARK}/progress/progress`, {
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

test("sectionIdsUpTo takes earlier tier-1 entries whole and a child's earlier siblings", () => {
  const list = [entry("ch1", [entry("ch1-a"), entry("ch1-b")]), entry("ch2", [entry("ch2-a"), entry("ch2-b")]), entry("ch3")];
  assert.deepEqual(sectionIdsUpTo(list, "ch2"), ["ch1", "ch2"]);
  assert.deepEqual(sectionIdsUpTo(list, "ch2-a"), ["ch1", "ch2-a"]);
  assert.deepEqual(sectionIdsUpTo(list, "missing"), []);
});

test("nextUnreadSectionId skips completed and excluded leaves", () => {
  const list = [
    entry("ch1", [{
      ...entry("ch1-a"),
      completed: true,
    }, {
      ...entry("ch1-b"),
      excludeFromProgress: true,
    }]),
    entry("ch2"),
  ];
  assert.equal(nextUnreadSectionId(list), "ch2");
  assert.equal(nextUnreadSectionId([{
    ...entry("x"),
    completed: true,
  }]), null);
});

test("groupSectionIdsByRow groups by owner and rejects unknown or ambiguous ids", () => {
  const a = {
    propertyId: "a",
    sections: tiered,
  };
  const b = {
    propertyId: "b",
    sections: [entry("other"), entry("ch2")],
  };
  assert.deepEqual([...groupSectionIdsByRow([a, b], ["ch1", "other"])].map(([row, ids]) => [row.propertyId, ids]), [["a", ["ch1"]], ["b", ["other"]]]);
  assert.throws(() => groupSectionIdsByRow([a], ["nope"]), /Section not found: nope/);
  assert.throws(() => groupSectionIdsByRow([a, b], ["ch2"]), /ambiguous/);
});

test("resolveSectionsTarget needs exactly one of ids / upTo", () => {
  const rows = [{
    propertyId: "a",
    sections: tiered,
  }];
  assert.throws(() => resolveSectionsTarget(rows, {}), /exactly one/);
  assert.throws(() => resolveSectionsTarget(rows, {
    ids: ["ch1"],
    upTo: "ch2",
  }), /exactly one/);
  assert.deepEqual(resolveSectionsTarget(rows, {
    upTo: "ch1-a",
  }), ["ch1-a"]);
  assert.deepEqual(resolveSectionsTarget(rows, {
    ids: ["ch2", "ch2"],
  }), ["ch2"]);
});

test("buildReadingState flattens sections, finds next unread, labels values and always lists Content Status", () => {
  const state = buildReadingState({
    id: BOOKMARK,
    title: "Genki II",
    url: null,
    sectionsValues: [{
      propertyId: "sec",
      exhaustive: true,
      sections: [entry("ch1", [{
        ...entry("ch1-a"),
        completed: true,
      }, entry("ch1-b")])],
    }],
    progressValues: [{
      propertyId: "prog",
      current: 1,
      total: 2,
    }],
    choicesValues: [],
  }, [{
    id: "sec",
    name: "Chapters",
    slug: "chapters",
    choicesItems: null,
    itemInItemsSourcePropertyId: null,
  }, {
    id: "prog",
    name: "Progress",
    slug: "progress",
    choicesItems: null,
    itemInItemsSourcePropertyId: "sec",
  }, {
    id: "status",
    name: "Content Status",
    slug: "content-status",
    choicesItems: [{
      label: "Completed",
      value: "completed",
    }],
    itemInItemsSourcePropertyId: null,
  }]);
  assert.deepEqual(state.sections.map(section => [section.id, section.parentId, section.completed]), [
    ["ch1", null, false],
    ["ch1-a", "ch1", true],
    ["ch1-b", "ch1", false],
  ]);
  assert.equal(state.nextUnread?.id, "ch1-b");
  assert.equal(state.progress[0].derived, true);
  assert.deepEqual(state.choices, [{
    propertyId: "status",
    propertySlug: "content-status",
    propertyName: "Content Status",
    values: [],
    options: [{
      value: "completed",
      label: "Completed",
    }],
  }]);
});

test("PATCH sections (bulk) rejects an empty body and accepts upTo", async () => {
  const url = `/api/bookmarks/${BOOKMARK}/sections`;
  assert.equal(await inject("PATCH", url, {}), 400);
  assert.equal(await inject("PATCH", url, {
    ids: [],
  }), 400);
  assert.notEqual(await inject("PATCH", url, {
    upTo: "ch1",
  }), 400);
});
