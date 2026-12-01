// @vitest-environment node
import type { PlaceTypeLevelGroup } from "@eesimple/types";

import { describe, expect, it } from "vitest";

import {
  applyHiddenPlaceTypes,
  computeGroupPlaceTypeKeys,
  computePopulatedLevelGroupIds,
  computeVisibleLevelGroupIds,
  findAnchorGroup,
  placeTypeChoices,
  resolveVisibleLevelGroupIds,
} from "./locationLevels";

function group(overrides: Partial<PlaceTypeLevelGroup> & Pick<PlaceTypeLevelGroup, "id">): PlaceTypeLevelGroup {
  return {
    name: overrides.id,
    placeTypes: [],
    displayMode: "area",
    visible: true,
    sortOrder: 0,
    ...overrides,
  };
}

// Country (0) → Region (1) → City (2), most-general first. `levelMode` is absent (→ "current") on
// every group unless a test overrides it via `withLevelMode`.
const groups: PlaceTypeLevelGroup[] = [
  group({
    id: "country",
    placeTypes: ["country"],
    sortOrder: 0,
    showOnMainMap: true,
  }),
  group({
    id: "region",
    placeTypes: ["state", "region"],
    sortOrder: 1,
    showOnMainMap: false,
  }),
  group({
    id: "city",
    placeTypes: ["city", "town"],
    sortOrder: 2,
    showOnMainMap: true,
  }),
];

/** `groups` with one group's persisted `levelMode` overridden — the expansion direction it reads as an anchor. */
function withLevelMode(id: string, levelMode: PlaceTypeLevelGroup["levelMode"]): PlaceTypeLevelGroup[] {
  return groups.map(g => (g.id === id
    ? {
      ...g,
      levelMode,
    }
    : g));
}

describe("computeVisibleLevelGroupIds", () => {
  it("main scope shows only the groups flagged for the main map", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "main",
    });
    expect([...ids].sort()).toEqual(["city", "country"]);
  });

  it("main scope treats a missing showOnMainMap as shown (legacy default)", () => {
    const legacy = groups.map(g => ({
      ...g,
      showOnMainMap: undefined,
    }));
    const ids = computeVisibleLevelGroupIds(legacy, {
      kind: "main",
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("bookmark 'current' shows only the groups containing a tagged location's type", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "bookmark",
      placeTypes: ["region"],
    });
    expect([...ids]).toEqual(["region"]);
  });

  it("bookmark scope anchors on every tagged location's place type", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "bookmark",
      placeTypes: ["country", "city"],
    });
    expect([...ids].sort()).toEqual(["city", "country"]);
  });

  it("bookmark 'above' adds levels broader than the anchor, per its own persisted levelMode", () => {
    const ids = computeVisibleLevelGroupIds(withLevelMode("city", "above"), {
      kind: "bookmark",
      placeTypes: ["city"],
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("bookmark 'below' adds levels narrower than the anchor, per its own persisted levelMode", () => {
    const ids = computeVisibleLevelGroupIds(withLevelMode("country", "below"), {
      kind: "bookmark",
      placeTypes: ["country"],
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("bookmark scope falls back to all groups when no tagged location's type belongs to a group", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "bookmark",
      placeTypes: ["continent"],
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("bookmark scope falls back to all groups when there are no tagged locations", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "bookmark",
      placeTypes: [],
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("bookmark scope expands each anchor independently, per its own levelMode", () => {
    // 5 levels so the middle ("region") is reachable by neither anchor's own direction — proving
    // the anchors expand independently rather than uniformly across the whole tagged set.
    const wide: PlaceTypeLevelGroup[] = [
      group({
        id: "continent",
        placeTypes: ["continent"],
        sortOrder: 0,
      }),
      group({
        id: "country",
        placeTypes: ["country"],
        sortOrder: 1,
        levelMode: "above",
      }),
      group({
        id: "region",
        placeTypes: ["region"],
        sortOrder: 2,
      }),
      group({
        id: "city",
        placeTypes: ["city"],
        sortOrder: 3,
        levelMode: "below",
      }),
      group({
        id: "district",
        placeTypes: ["district"],
        sortOrder: 4,
      }),
    ];
    const ids = computeVisibleLevelGroupIds(wide, {
      kind: "bookmark",
      placeTypes: ["country", "city"],
    });
    expect([...ids].sort()).toEqual(["city", "continent", "country", "district"]);
  });

  it("location 'current' shows only the viewed place's own level", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "location",
      currentPlaceType: "region",
    });
    expect([...ids]).toEqual(["region"]);
  });

  it("location 'above' adds broader levels and always keeps the current", () => {
    const ids = computeVisibleLevelGroupIds(withLevelMode("city", "above"), {
      kind: "location",
      currentPlaceType: "city",
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("location 'below' adds narrower levels and always keeps the current", () => {
    const ids = computeVisibleLevelGroupIds(withLevelMode("country", "below"), {
      kind: "location",
      currentPlaceType: "country",
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("matches the current group by normalized place type", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "location",
      currentPlaceType: "CITY",
    });
    expect([...ids]).toEqual(["city"]);
  });

  it("falls back to all groups when the place type belongs to no group", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "location",
      currentPlaceType: "continent",
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("falls back to all groups when the place type is null", () => {
    const ids = computeVisibleLevelGroupIds(groups, {
      kind: "location",
      currentPlaceType: null,
    });
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  describe("defaultHiddenGroupIds (per-anchor checklist)", () => {
    /** `groups` with one group patched — the anchor whose checklist / levelMode a test exercises. */
    function withGroup(id: string, patch: Partial<PlaceTypeLevelGroup>): PlaceTypeLevelGroup[] {
      return groups.map(g => (g.id === id
        ? {
          ...g,
          ...patch,
        }
        : g));
    }

    it("subtracts a hidden broader level from an 'above' expansion", () => {
      const ids = computeVisibleLevelGroupIds(
        withGroup("city", {
          levelMode: "above",
          defaultHiddenGroupIds: ["country"],
        }),
        {
          kind: "location",
          currentPlaceType: "city",
        },
      );
      expect([...ids].sort()).toEqual(["city", "region"]);
    });

    it("subtracts a hidden narrower level from a 'below' expansion", () => {
      const ids = computeVisibleLevelGroupIds(
        withGroup("country", {
          levelMode: "below",
          defaultHiddenGroupIds: ["city"],
        }),
        {
          kind: "location",
          currentPlaceType: "country",
        },
      );
      expect([...ids].sort()).toEqual(["country", "region"]);
    });

    it("hides the anchor's own current level when it lists itself", () => {
      const ids = computeVisibleLevelGroupIds(
        withGroup("city", {
          defaultHiddenGroupIds: ["city"],
        }),
        {
          kind: "location",
          currentPlaceType: "city",
        },
      );
      expect([...ids]).toEqual([]);
    });

    it("absent defaultHiddenGroupIds hides nothing", () => {
      const ids = computeVisibleLevelGroupIds(
        withLevelMode("city", "above"),
        {
          kind: "location",
          currentPlaceType: "city",
        },
      );
      expect([...ids].sort()).toEqual(["city", "country", "region"]);
    });

    it("unions across bookmark anchors, so a level one anchor hides still shows via another", () => {
      // city anchor (above) hides region; country anchor (below) still pulls region in → union keeps it.
      const patched = groups.map(g =>
        g.id === "city"
          ? {
            ...g,
            levelMode: "above" as const,
            defaultHiddenGroupIds: ["region"],
          }
          : g.id === "country"
            ? {
              ...g,
              levelMode: "below" as const,
            }
            : g);
      const ids = computeVisibleLevelGroupIds(patched, {
        kind: "bookmark",
        placeTypes: ["city", "country"],
      });
      expect([...ids].sort()).toEqual(["city", "country", "region"]);
    });

    it("does not apply a checklist to the main scope (only showOnMainMap governs it)", () => {
      const ids = computeVisibleLevelGroupIds(
        withGroup("country", {
          defaultHiddenGroupIds: ["country", "city"],
        }),
        {
          kind: "main",
        },
      );
      expect([...ids].sort()).toEqual(["city", "country"]);
    });
  });
});

describe("findAnchorGroup", () => {
  it("returns the group containing the viewed place's normalized type", () => {
    expect(findAnchorGroup(groups, " City ")?.id).toBe("city");
    expect(findAnchorGroup(groups, "state")?.id).toBe("region");
  });

  it("returns undefined for a blank type or a type in no group", () => {
    expect(findAnchorGroup(groups, null)).toBeUndefined();
    expect(findAnchorGroup(groups, "  ")).toBeUndefined();
    expect(findAnchorGroup(groups, "hamlet")).toBeUndefined();
  });
});

describe("computePopulatedLevelGroupIds", () => {
  it("includes groups whose place type is present among the plotted locations", () => {
    const ids = computePopulatedLevelGroupIds(groups, [
      {
        placeType: "country",
      },
      {
        placeType: "city",
      },
    ]);
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("excludes a group narrower than every directly-populated level", () => {
    const ids = computePopulatedLevelGroupIds(groups, [
      {
        placeType: "country",
      },
    ]);
    expect([...ids].sort()).toEqual(["country"]);
  });

  it("includes broader ancestor groups even when only a narrower level is plotted", () => {
    const ids = computePopulatedLevelGroupIds(groups, [
      {
        placeType: "city",
      },
    ]);
    expect([...ids].sort()).toEqual(["city", "country", "region"]);
  });

  it("re-includes a group once a location of its place type appears", () => {
    const before = computePopulatedLevelGroupIds(groups, [{
      placeType: "country",
    }]);
    expect(before.has("region")).toBe(false);
    const after = computePopulatedLevelGroupIds(groups, [
      {
        placeType: "country",
      },
      {
        placeType: "state",
      },
    ]);
    expect(after.has("region")).toBe(true);
  });

  it("returns no ids when there are no plotted locations", () => {
    const ids = computePopulatedLevelGroupIds(groups, []);
    expect(ids.size).toBe(0);
  });
});

describe("resolveVisibleLevelGroupIds", () => {
  it("uses the default set when there is no override, intersected with populated", () => {
    const ids = resolveVisibleLevelGroupIds(
      new Set(["country", "region", "city"]),
      null,
      new Set(["country", "region"]),
    );
    expect([...ids].sort()).toEqual(["country", "region"]);
  });

  it("uses the override set over the default when present, still intersected with populated", () => {
    const ids = resolveVisibleLevelGroupIds(
      new Set(["country"]),
      new Set(["region", "city"]),
      new Set(["country", "region", "city"]),
    );
    expect([...ids].sort()).toEqual(["city", "region"]);
  });

  it("drops ids that are not populated, even when the override includes them", () => {
    const ids = resolveVisibleLevelGroupIds(
      new Set(["country"]),
      new Set(["country", "region", "city"]),
      new Set(["country"]),
    );
    expect([...ids]).toEqual(["country"]);
  });

  it("treats an empty override set as an explicit 'nothing visible' (not a fall-back to default)", () => {
    const ids = resolveVisibleLevelGroupIds(
      new Set(["country", "region"]),
      new Set(),
      new Set(["country", "region"]),
    );
    expect(ids.size).toBe(0);
  });
});

describe("placeTypeChoices", () => {
  it("returns distinct place types as label-sorted choices", () => {
    const choices = placeTypeChoices([
      {
        placeType: "city",
      },
      {
        placeType: "administrative",
      },
      {
        placeType: "city",
      },
    ]);
    expect(choices).toEqual([
      {
        value: "administrative",
        label: "Administrative",
      },
      {
        value: "city",
        label: "City",
      },
    ]);
  });

  it("ignores null and blank place types", () => {
    const choices = placeTypeChoices([
      {
        placeType: null,
      },
      {
        placeType: "   ",
      },
      {
        placeType: "town",
      },
    ]);
    expect(choices).toEqual([{
      value: "town",
      label: "Town",
    }]);
  });

  it("dedupes case-insensitively, keeping the first-seen casing", () => {
    const choices = placeTypeChoices([{
      placeType: "City",
    }, {
      placeType: "city",
    }]);
    expect(choices).toEqual([{
      value: "City",
      label: "City",
    }]);
  });

  it("keeps the current value selectable even when no location carries it", () => {
    const choices = placeTypeChoices([{
      placeType: "city",
    }], "hamlet");
    expect(choices).toEqual([
      {
        value: "city",
        label: "City",
      },
      {
        value: "hamlet",
        label: "Hamlet",
      },
    ]);
  });

  it("preserves the current value's casing over a location's differing casing", () => {
    const choices = placeTypeChoices([{
      placeType: "city",
    }], "City");
    expect(choices).toEqual([{
      value: "City",
      label: "City",
    }]);
  });

  it("humanizes underscored keys for the label", () => {
    const choices = placeTypeChoices([{
      placeType: "state_district",
    }]);
    expect(choices).toEqual([{
      value: "state_district",
      label: "State District",
    }]);
  });
});

describe("computeGroupPlaceTypeKeys", () => {
  const placeGroups = [
    group({
      id: "locality",
      placeTypes: ["city", "town"],
      sortOrder: 1,
    }),
    group({
      id: "place",
      placeTypes: ["temple", "shrine", "hotel", "city"],
      sortOrder: 2,
    }),
  ];

  it("groups the plotted place types under their level, label-sorted", () => {
    const byGroup = computeGroupPlaceTypeKeys(placeGroups, [
      {
        placeType: "Temple",
      },
      {
        placeType: "shrine",
      },
      {
        placeType: "temple",
      },
      {
        placeType: "town",
      },
    ]);
    expect(byGroup.get("place")).toEqual(["shrine", "temple"]);
    expect(byGroup.get("locality")).toEqual(["town"]);
  });

  it("assigns a key in several groups to the lowest sortOrder and skips unplotted/unassigned types", () => {
    const byGroup = computeGroupPlaceTypeKeys(placeGroups, [
      {
        placeType: "city",
      },
      {
        placeType: "museum",
      },
      {
        placeType: null,
      },
    ]);
    expect(byGroup.get("locality")).toEqual(["city"]);
    expect(byGroup.has("place")).toBe(false);
  });
});

describe("applyHiddenPlaceTypes", () => {
  const config = {
    temple: {
      displayMode: "pin" as const,
      visible: true,
      sortOrder: 2,
      color: "#ff0000",
    },
    shrine: {
      displayMode: "pin" as const,
      visible: true,
      sortOrder: 2,
    },
  };

  it("returns the config unchanged when nothing is hidden", () => {
    expect(applyHiddenPlaceTypes(config, new Set())).toBe(config);
  });

  it("marks hidden keys invisible and keeps their other settings", () => {
    const next = applyHiddenPlaceTypes(config, new Set(["shrine", "hotel"]));
    expect(next.temple).toEqual(config.temple);
    expect(next.shrine).toEqual({
      displayMode: "pin",
      visible: false,
      sortOrder: 2,
    });
    expect(next.hotel.visible).toBe(false);
    expect(config.shrine.visible).toBe(true);
  });
});
