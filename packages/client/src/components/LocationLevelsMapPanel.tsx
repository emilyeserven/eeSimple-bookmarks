import type { AncestorChildrenScopeControls, LevelsControls, MapFilterControls } from "../lib/locationLevels";

import { ChevronDown, MapPin, Settings, Shapes } from "lucide-react";
import { useTranslation } from "react-i18next";

import { LevelGroupGlyph, LevelPlaceTypeFilter, LevelsFooter } from "./locationLevelsShared";
import { useLocationLevels } from "../hooks/useLocationLevels";
import { useUiStore } from "../stores/uiStore";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/**
 * Pin-vs-area selector for each level group, shown in a small popover
 * from the "View Options" button in the map overlay header.
 */
function ViewOptionsPopover({
  groups,
  setGroupDisplayMode,
}: {
  groups: ReturnType<typeof useLocationLevels>["groups"];
  setGroupDisplayMode: ReturnType<typeof useLocationLevels>["setGroupDisplayMode"];
}) {
  const {
    t,
  } = useTranslation();
  if (groups.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="
            h-5 w-auto gap-1 px-1 py-0 text-xs font-normal text-muted-foreground
          "
        >
          <Settings className="size-3" />
          {t("View Options")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-52 p-3"
      >
        <p className="mb-2 text-xs font-semibold">{t("Display Mode")}</p>
        <ul className="space-y-2">
          {groups.map(group => (
            <li
              key={group.id}
              className="flex items-center justify-between gap-2"
            >
              <span className="truncate text-sm">{group.name || t("Level")}</span>
              <ToggleGroup
                type="single"
                size="sm"
                variant="outline"
                value={group.displayMode}
                onValueChange={(value) => {
                  if (value === "pin" || value === "area") {
                    setGroupDisplayMode(group.id, value);
                  }
                }}
                aria-label={t("{{name}} display mode", {
                  name: group.name || t("Level"),
                })}
              >
                <ToggleGroupItem
                  value="pin"
                  aria-label={t("Pin")}
                >
                  <MapPin className="size-3" />
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="area"
                  aria-label={t("Area")}
                >
                  <Shapes className="size-3" />
                </ToggleGroupItem>
              </ToggleGroup>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Persistent map overlay panel for desktop: lists each level group with a visibility checkbox and
 * a color swatch. The pin/area mode controls are tucked behind "View Options" to keep the panel
 * compact. Shown inside the map container (absolutely positioned); hidden on mobile where the
 * dropdown trigger in the map header is used instead.
 */
export function LocationLevelsMapPanel({
  controls,
  filter,
  ancestorChildrenScope,
  collapseKey,
}: {
  controls: LevelsControls;
  filter?: MapFilterControls;
  ancestorChildrenScope?: AncestorChildrenScopeControls;
  /** Stable per-map key (the map's `mapKey`) for the per-device collapsed-overlay state. */
  collapseKey: string;
}) {
  const {
    t,
  } = useTranslation();
  const {
    groups,
    setGroupDisplayMode,
  } = useLocationLevels({
    notify: false,
  });
  const collapsedKeys = useUiStore(state => state.collapsedLocationMapOverlayKeys);
  const toggleCollapsed = useUiStore(state => state.toggleLocationMapOverlayCollapsed);
  const isCollapsed = collapsedKeys.includes(collapseKey);

  return (
    <div
      className="
        min-w-40 rounded-lg border bg-background/90 p-2 shadow-sm
        backdrop-blur-sm
      "
    >
      <div
        className={cn("flex items-center justify-between gap-2", !isCollapsed && `
          mb-2
        `)}
      >
        <button
          type="button"
          aria-expanded={!isCollapsed}
          aria-label={isCollapsed ? t("Expand Levels") : t("Collapse Levels")}
          onClick={() => toggleCollapsed(collapseKey)}
          className="
            flex flex-1 items-center gap-1 text-xs font-semibold
            hover:text-accent-foreground
          "
        >
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              isCollapsed && "-rotate-90",
            )}
          />
          <span>{t("Levels")}</span>
        </button>
        {!isCollapsed
          ? (
            <ViewOptionsPopover
              groups={groups}
              setGroupDisplayMode={setGroupDisplayMode}
            />
          )
          : null}
      </div>

      {isCollapsed
        ? null
        : (
          <>
            {groups.length === 0
              ? (
                <p className="text-xs text-muted-foreground">
                  {t("No levels yet.")}
                </p>
              )
              : (
                <ul className="space-y-1.5">
                  {groups.map(group => (
                    <li key={group.id}>
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id={`map-level-${group.id}`}
                          checked={controls.visibleIds.has(group.id)}
                          disabled={controls.disabledIds.has(group.id)}
                          onCheckedChange={checked => controls.onToggleVisible(group.id, checked === true)}
                        />
                        <LevelGroupGlyph group={group} />
                        <Label
                          htmlFor={`map-level-${group.id}`}
                          className="cursor-pointer text-xs"
                        >
                          {group.name || t("Level")}
                        </Label>
                      </div>
                      <LevelPlaceTypeFilter
                        groupId={group.id}
                        groupName={group.name || t("Level")}
                        placeTypes={controls.placeTypes}
                        levelVisible={controls.visibleIds.has(group.id)}
                        compact
                      />
                    </li>
                  ))}
                </ul>
              )}

            <LevelsFooter
              controls={controls}
              ancestorChildrenScope={ancestorChildrenScope}
              filter={filter}
              compact
            />
          </>
        )}
    </div>
  );
}
