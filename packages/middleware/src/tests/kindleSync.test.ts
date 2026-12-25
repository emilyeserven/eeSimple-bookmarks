import assert from "node:assert/strict";
import { mock, test } from "node:test";
import * as schema from "@/db/schema";
import { createFakeDb } from "./testUtils/fakeDb";

// The sync builds its lookups once per batch (select-then-branch), so the fixture-per-table fake db
// exercises the classification directly: fixtures are the lookups, recorded inserts the assertions.

const fakeDb = createFakeDb();

mock.module("@/db", {
  namedExports: {
    db: fakeDb.db,
  },
});
mock.module("@/services/bookmarkEnrichment", {
  namedExports: {
    bookMediaTypeId: async () => "book-type",
  },
});
mock.module("@/services/bookmarkImages", {
  namedExports: {
    addBookmarkImage: async () => "not_found",
  },
});
mock.module("@/services/metadata", {
  namedExports: {
    downloadImage: async () => null,
  },
});

const {
  syncKindleLibrary,
} = await import("@/services/kindleSync");

const HOST = "read.amazon.co.jp";

function insertsInto(table: unknown): unknown[] {
  return fakeDb.inserted.filter(call => call.table === table).flatMap(call => call.rows);
}

test("a book that already has a Kindle copy is counted as existing", async () => {
  fakeDb.reset();
  fakeDb.setRows(schema.bookmarkCopies, [{
    asin: "B0EXIST000",
  }]);
  const result = await syncKindleLibrary({
    host: HOST,
    items: [{
      asin: "B0EXIST000",
      title: "Dune",
      authors: [],
    }],
  });
  assert.equal(result.existing, 1);
  assert.equal(result.queued, 0);
  assert.equal(insertsInto(schema.bookmarkCopies).length, 0);
});

test("a Book bookmark with the same title gets a Kindle copy attached", async () => {
  fakeDb.reset();
  fakeDb.setRows(schema.bookmarks, [{
    id: "bm-dune",
    title: "Dune",
    url: null,
  }]);
  const result = await syncKindleLibrary({
    host: HOST,
    items: [{
      asin: "B0DUNE0000",
      title: "Dune (Dune Chronicles Book 1)",
      authors: ["Herbert, Frank"],
    }],
  });
  assert.equal(result.attached, 1);
  assert.deepEqual(insertsInto(schema.bookmarkCopies), [{
    bookmarkId: "bm-dune",
    format: "kindle",
    store: "amazon.co.jp",
    asin: "B0DUNE0000",
    url: "https://read.amazon.co.jp/?asin=B0DUNE0000",
  }]);
});

test("new books are staged in the Inbox under the sync's import, once per ASIN", async () => {
  fakeDb.reset();
  fakeDb.setRows(schema.imports, [{
    id: "imp-1",
    totalCount: 3,
  }]);
  const result = await syncKindleLibrary({
    host: HOST,
    importId: "imp-1",
    items: [{
      asin: "B0NEW00001",
      title: "New Book",
      authors: ["A, B", "C, D"],
      coverUrl: "https://m.media-amazon.com/images/I/x.jpg",
    }, {
      asin: "B0NEW00001",
      title: "New Book",
      authors: [],
    }],
  });
  assert.equal(result.queued, 1);
  assert.equal(result.importId, "imp-1");
  assert.deepEqual(insertsInto(schema.importItems), [{
    importId: "imp-1",
    url: "https://read.amazon.co.jp/?asin=B0NEW00001",
    rawUrl: "https://read.amazon.co.jp/?asin=B0NEW00001",
    title: "New Book",
    anchorText: "New Book",
    description: "A, B, C, D",
    imageUrl: "https://m.media-amazon.com/images/I/x.jpg",
    status: "pending",
  }]);
  const importUpdate = fakeDb.updated.find(call => call.table === schema.imports);
  assert.deepEqual(importUpdate?.values, {
    totalCount: 4,
    processedCount: 4,
  });
});

test("a reader link already pending in the Inbox is skipped", async () => {
  fakeDb.reset();
  fakeDb.setRows(schema.importItems, [{
    url: "https://read.amazon.co.jp/?asin=B0PEND0000",
  }]);
  const result = await syncKindleLibrary({
    host: HOST,
    items: [{
      asin: "B0PEND0000",
      title: "Pending",
      authors: [],
    }],
  });
  assert.equal(result.skipped, 1);
  assert.equal(insertsInto(schema.importItems).length, 0);
});

test("a host that isn't a Kindle web reader is rejected", async () => {
  fakeDb.reset();
  await assert.rejects(syncKindleLibrary({
    host: "evil.example.com",
    items: [],
  }), /Kindle web-reader host/);
});
