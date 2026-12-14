import type { EntityDescriptor, EntityTreeListingConfig } from "./types";
import type { EntityPaletteConfig } from "../lib/entityPaletteRegistry";
import type { EntityRoute } from "../lib/entityRoutes";
import type { LocationNode, UpdateLocationInput } from "@eesimple/types";

import { LocationSortToggle } from "../components/LocationSortToggle";
import { LocationTableView } from "../components/LocationTableView";
import { LocationTreeList } from "../components/LocationTreeList";
import { locationWorkbench } from "../components/workbench/location";
import { usePlaceTypeDisplayConfig } from "../hooks/useAppSettings";
import { useBulkDeleteLocations, useLocationTree } from "../hooks/useLocations";
import { useInterfaceTitleSort } from "../hooks/useTitleSortContext";
import i18n from "../i18n";
import { locationsApi } from "../lib/api/taxonomies";
import { sortLocationTree } from "../lib/locationSort";
import { starredPaletteField } from "../lib/starredPaletteField";
import { flattenTree } from "../lib/tagTree";
import { useUiStore } from "../stores/uiStore";

const BOOKMARKS_KEY = ["bookmarks"] as const;

/** Referenced by this entity's descriptor below, which `entities/registry.ts` aggregates into `ENTITY_DESCRIPTORS` (the source `ENTITY_ROUTES` derives from). */
const LOCATION_ROUTE: EntityRoute = {
  kind: "location",
  prefix: "/taxonomies/locations",
  slugIndex: 2,
  listLabel: i18n.t("Locations"),
  singular: i18n.t("Location"),
  flatCrumbs: false,
};

/** Referenced by this entity's descriptor below, which `entities/registry.ts` aggregates into `ENTITY_DESCRIPTORS` (the source `ENTITY_PALETTE_CONFIGS` derives from). */
const LOCATION_PALETTE: EntityPaletteConfig = {
  queryKey: ["locations"],
  listFn: () => locationsApi.list(),
  updateFn: (id, patch) => locationsApi.update(id, patch as UpdateLocationInput),
  extraInvalidateKeys: [BOOKMARKS_KEY],
  fields: [starredPaletteField],
};

/**
 * The scaffold's `useSortedTree` slot: re-sorts the (already search-filtered) tree per the
 * per-device `locationSortMode` uiStore pref — `"default"` keeps the server order, `"place-type"`
 * groups every level by place-type rank via the Settings-configured display config. The
 * `LocationSortToggle` toolbar control writes the same pref.
 */
export function useLocationSortedTree(tree: LocationNode[]): LocationNode[] {
  const sortMode = useUiStore(state => state.locationSortMode);
  const displayConfig = usePlaceTypeDisplayConfig();
  const titleSort = useInterfaceTitleSort();
  return sortLocationTree(tree, sortMode, displayConfig, titleSort);
}

/**
 * Built as a factory (not a static module-level config) because `renderTree` must close over
 * Manager-local state (`filterIds`/`onToggleFilter` for map focus, `hiddenOverrides`/`onToggleVisibility`
 * for the per-row eye toggle) — the per-row "Focus on Map" buttons share the id set the
 * `LocationMapSection` above the tree is focused on. `LocationManager.tsx` builds a fresh, memoized config each render;
 * `locationDescriptor` below references a no-op instance since `EntityDescriptor.treeListing`
 * isn't consumed by anything yet.
 */
export function buildLocationTreeListingConfig(opts: {
  /** Location ids currently focusing the map (empty = all). */
  filterIds: string[];
  /** Toggle a location into/out of the map focus from a per-row button. */
  onToggleFilter: (id: string) => void;
  /** Session map-visibility overrides per location id (absent = the persisted `hiddenOnMainMap` default). */
  hiddenOverrides: Record<string, boolean>;
  /** Show/hide a location on the map from its per-row eye button (passes the current hidden state). */
  onToggleVisibility: (id: string, currentlyHidden: boolean) => void;
}): EntityTreeListingConfig<LocationNode> {
  return {
    pageKey: "locations-listing",
    useTree: useLocationTree,
    matches: (node, query) =>
      node.name.toLowerCase().includes(query)
      || node.slug.toLowerCase().includes(query)
      || (node.placeType?.toLowerCase().includes(query) ?? false)
      || (node.locationRelations ?? []).some(relation => relation.name.toLowerCase().includes(query)),
    deletableIds: tree => flattenTree(tree).map(f => f.node.id),
    useBulkDelete: useBulkDeleteLocations,
    noun: [i18n.t("location"), i18n.t("locations")],
    deleteNote: i18n.t("Sub-locations are kept and move up to the deleted location's parent."),
    loadingLabel: i18n.t("Loading locations…"),
    entityPlural: i18n.t("locations"),
    emptyMessage: (
      <p className="text-muted-foreground">
        {i18n.t("No locations yet.")}
      </p>
    ),
    useSortedTree: useLocationSortedTree,
    renderSearchSort: () => <LocationSortToggle />,
    renderTree: ({
      sortedTree, expanded, onToggle, onExpandMany, columns,
    }) => (
      <LocationTreeList
        tree={sortedTree}
        expanded={expanded}
        onToggle={onToggle}
        onExpandMany={onExpandMany}
        columns={columns}
        filterIds={opts.filterIds}
        onToggleFilter={opts.onToggleFilter}
        hiddenOverrides={opts.hiddenOverrides}
        onToggleVisibility={opts.onToggleVisibility}
      />
    ),
    renderTable: ({
      sortedTree, selection,
    }) => (
      <LocationTableView
        sortedTree={sortedTree}
        selection={selection}
      />
    ),
  };
}

/** Final batch-3 `EntityDescriptor` migration and the third tree taxonomy on the tree scaffold — issue #860. */
export const locationDescriptor: EntityDescriptor<LocationNode, LocationNode> = {
  kind: "location",
  route: LOCATION_ROUTE,
  palette: LOCATION_PALETTE,
  workbench: locationWorkbench,
  treeListing: buildLocationTreeListingConfig({
    filterIds: [],
    onToggleFilter: () => undefined,
    hiddenOverrides: {},
    onToggleVisibility: () => undefined,
  }),
};
