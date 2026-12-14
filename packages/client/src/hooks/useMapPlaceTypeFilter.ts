import type { PlaceTypeFilterControls } from "../lib/locationLevels";
import type { PlaceTypeLevelGroup } from "@eesimple/types";

import { useEffect, useMemo, useState } from "react";

import { computeGroupPlaceTypeKeys } from "../lib/locationLevels";

const EMPTY_HIDDEN = new Set<string>();

/**
 * Per-map place-type filter for the "Levels" overlays: which plotted place types each level owns, and
 * which of them the user has hidden on this map (e.g. only temples within "Place"). Session-only, like
 * the level checkboxes: it resets when `resetKey` (the map's scope key) changes and never writes the
 * shared level-group config. Split out of {@link useLocationMapLevelControls} to keep that hook under
 * the complexity cap.
 */
export function useMapPlaceTypeFilter(
  groups: PlaceTypeLevelGroup[],
  plottedLocations: { placeType: string | null }[],
  resetKey: string,
): PlaceTypeFilterControls {
  const [hidden, setHidden] = useState<Set<string>>(EMPTY_HIDDEN);
  useEffect(() => {
    setHidden(EMPTY_HIDDEN);
  }, [resetKey]);

  const byGroup = useMemo(
    () => computeGroupPlaceTypeKeys(groups, plottedLocations),
    [groups, plottedLocations],
  );

  return {
    byGroup,
    hidden,
    onToggle: (key, visible) => setHidden((prev) => {
      const next = new Set(prev);
      if (visible) next.delete(key);
      else next.add(key);
      return next;
    }),
  };
}
