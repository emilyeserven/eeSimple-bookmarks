import type {
  AncestorChildrenScopeControls,
  LevelsControls,
  MapFilterControls,
  PlaceTypeFilterControls,
} from "../lib/locationLevels";
import type { PlaceTypeLevelGroup } from "@eesimple/types";

import { useState } from "react";

import { DEFAULT_LOCATION_MAP_COLOR, normalizeHexColor } from "@eesimple/types";
import { ChevronRight, MapPin, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

import { LocationLevelModeToggle } from "./LocationLevelModeToggle";
import { LocationMapFilterSection } from "./LocationMapFilterSection";
import { placeTypeLabel } from "../lib/locationLevels";

import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * Shared building blocks for the two map "Levels" overlays — {@link LocationLevelsOverlay} (the mobile
 * popover) and {@link LocationLevelsMapPanel} (the desktop floating panel). They render the same
 * checkbox list + "Show" / hide-borders / ancestors / filter footer; keeping the shared pieces here
 * means a level-row/footer change lands in one place instead of being patched in both overlays (the
 * "fix two files per symptom" churn issue #834 targets). The overlays keep only their own container
 * chrome and their differing pin/area affordance (inline per-row on mobile; behind "View Options" on
 * desktop).
 */

/** The small pin/area glyph tinted with a level group's color, shown beside its visibility checkbox. */
export function LevelGroupGlyph({
  group,
}: { group: PlaceTypeLevelGroup }) {
  const color = normalizeHexColor(group.color) ?? DEFAULT_LOCATION_MAP_COLOR;
  return group.displayMode === "pin"
    ? (
      <MapPin
        className="size-3 shrink-0"
        style={{
          color,
        }}
        aria-hidden="true"
      />
    )
    : (
      <Square
        className="size-3 shrink-0"
        style={{
          color,
          fill: color,
        }}
        aria-hidden="true"
      />
    );
}

/**
 * The per-level place-type filter under a level row: a collapsed "Place types (shown/total)" disclosure
 * that expands to one checkbox per place type of that level currently plotted on the map, so a level
 * like "Place" can show only its temples. Rendered only when the level has two or more plotted place
 * types (one type is already covered by the level checkbox); disabled while the level itself is
 * hidden. Per-map and session-only, like the level checkboxes. `compact` matches the desktop panel.
 */
export function LevelPlaceTypeFilter({
  groupId,
  groupName,
  placeTypes,
  levelVisible,
  compact = false,
}: {
  groupId: string;
  groupName: string;
  placeTypes: PlaceTypeFilterControls | undefined;
  levelVisible: boolean;
  compact?: boolean;
}) {
  const {
    t,
  } = useTranslation();
  const [open, setOpen] = useState(false);
  const keys = placeTypes?.byGroup.get(groupId) ?? [];
  if (!placeTypes || keys.length < 2) return null;
  const shown = keys.filter(key => !placeTypes.hidden.has(key)).length;
  const idPrefix = compact ? "map-pt" : "levels-pt";
  const textClass = compact ? "text-xs" : "text-sm";

  return (
    <div className={compact ? "pl-5" : "pl-6"}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={t("{{name}} place types", {
          name: groupName,
        })}
        onClick={() => setOpen(prev => !prev)}
        className="
          flex items-center gap-0.5 text-xs text-muted-foreground
          hover:text-foreground
        "
      >
        <ChevronRight
          className={cn("size-3 shrink-0 transition-transform", open && `
            rotate-90
          `)}
          aria-hidden="true"
        />
        {t("Place types ({{shown}}/{{total}})", {
          shown,
          total: keys.length,
        })}
      </button>
      {open
        ? (
          <ul className="mt-1 space-y-1 pl-3.5">
            {keys.map(key => (
              <li
                key={key}
                className="flex items-center gap-2"
              >
                <Checkbox
                  id={`${idPrefix}-${groupId}-${key}`}
                  checked={levelVisible && !placeTypes.hidden.has(key)}
                  disabled={!levelVisible}
                  onCheckedChange={checked => placeTypes.onToggle(key, checked === true)}
                />
                <Label
                  htmlFor={`${idPrefix}-${groupId}-${key}`}
                  className={cn("cursor-pointer font-normal", textClass)}
                >
                  {placeTypeLabel(key)}
                </Label>
              </li>
            ))}
          </ul>
        )
        : null}
    </div>
  );
}

/**
 * The footer shared by both overlays: the above/current/below "Show" toggle (only where the map has a
 * "current" level), the "Hide map borders" checkbox, the optional "Only direct ancestors/children"
 * checkbox, and the optional map filter section. `compact` renders the desktop panel's tighter spacing
 * and smaller label text; the mobile popover uses the roomier default. Checkbox ids are prefixed per
 * variant so both overlays can coexist in the DOM (one is CSS-hidden per breakpoint) without clashing.
 */
export function LevelsFooter({
  controls,
  ancestorChildrenScope,
  filter,
  compact = false,
}: {
  controls: LevelsControls;
  ancestorChildrenScope?: AncestorChildrenScopeControls;
  filter?: MapFilterControls;
  compact?: boolean;
}) {
  const {
    t,
  } = useTranslation();
  const idPrefix = compact ? "map" : "levels";
  const section = compact ? "mt-2 border-t pt-2" : "mt-3 border-t pt-3";
  const labelClass = cn("cursor-pointer", compact && "text-xs");

  return (
    <>
      {controls.levelMode && controls.onLevelModeChange
        ? (
          <div className={section}>
            <LocationLevelModeToggle
              value={controls.levelMode}
              onChange={controls.onLevelModeChange}
            />
          </div>
        )
        : null}

      <div className={cn(section, "flex items-center gap-2")}>
        <Checkbox
          id={`${idPrefix}-hide-admin-borders`}
          checked={controls.hideAdminBorders}
          onCheckedChange={checked => controls.onHideAdminBordersChange(checked === true)}
        />
        <Label
          htmlFor={`${idPrefix}-hide-admin-borders`}
          className={labelClass}
        >
          {t("Hide map borders")}
        </Label>
      </div>

      {ancestorChildrenScope
        ? (
          <div className={cn(section, "flex items-start gap-2")}>
            <Checkbox
              id={`${idPrefix}-only-direct-relatives`}
              checked={ancestorChildrenScope.onlyDirect}
              onCheckedChange={checked => ancestorChildrenScope.onToggle(checked === true)}
            />
            <Label
              htmlFor={`${idPrefix}-only-direct-relatives`}
              className={labelClass}
            >
              {t("Only show direct ancestors/children of current location")}
            </Label>
          </div>
        )
        : null}

      {filter ? <LocationMapFilterSection filter={filter} /> : null}
    </>
  );
}
