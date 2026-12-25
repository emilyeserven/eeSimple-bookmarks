// @vitest-environment node
import { describe, expect, it } from "vitest";

import { addSyncResult, batches, describeSyncResult, emptySyncResult, toKindleSyncItems } from "./kindleLibrary";

describe("kindleLibrary", () => {
  it("normalizes raw library items and drops unusable ones", () => {
    expect(toKindleSyncItems([
      {
        asin: "B0ABC12345",
        title: "Dune",
        authors: ["Herbert, Frank:"],
      },
      {
        asin: "",
        title: "No ASIN",
      },
    ])).toEqual([{
      asin: "B0ABC12345",
      title: "Dune",
      authors: ["Herbert, Frank"],
      coverUrl: null,
    }]);
  });

  it("splits items into batches", () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(batches([], 2)).toEqual([]);
  });

  it("sums batch results and keeps the first import id", () => {
    const total = addSyncResult(addSyncResult(emptySyncResult(), {
      importId: "imp-1",
      existing: 1,
      attached: 2,
      queued: 3,
      skipped: 0,
    }), {
      importId: "imp-1",
      existing: 0,
      attached: 1,
      queued: 4,
      skipped: 2,
    });
    expect(total).toEqual({
      importId: "imp-1",
      existing: 1,
      attached: 3,
      queued: 7,
      skipped: 2,
    });
    expect(describeSyncResult(total)).toBe(
      "Done: 7 new in your Inbox, 3 matched to saved bookmarks, 1 already synced, 2 already waiting in the Inbox.",
    );
  });
});
