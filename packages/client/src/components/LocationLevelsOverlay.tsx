import type { AncestorChildrenScopeControls, LevelsControls, MapFilterControls } from "../lib/locationLevels";

import { Layers, MapPin, Shapes } from "lucide-react";
import { useTranslation } from "react-i18next";

import { LevelGroupGlyph, LevelPlaceTypeFilter, LevelsFooter } from "./locationLevelsShared";
import { useLocationLevels } from "../hooks/useLocationLevels";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ResponsivePopover } from "@/components/ui/responsive-popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/**
 * Map "Levels" overlay: a popover (modal on mobile) listing each named level group with a visibility
 * checkbox and a pin/area choice. Writes straight through to the **server** level groups (shared with
 * Settings → Locations), so a toggle here changes the global default everywhere and fires a toast.
 * Defining groups and assigning place types to them happens in Settings → Locations.
 */
export function LocationLevelsOverlay({
  controls,
  filter,
  ancestorChildrenScope,
}: {
  controls: LevelsControls;
  filter?: MapFilterControls;
  ancestorChildrenScope?: AncestorChildrenScopeControls;
}) {
  const {
    t,
  } = useTranslation();
  const {
    groups, setGroupDisplayMode,
  } = useLocationLevels({
    notify: false,
  });

  return (
    <ResponsivePopover
      title={t("Levels")}
      description={t("Choose which level groups appear on the map and how each renders.")}
      align="end"
      trigger={(
        <Button
          type="button"
          variant="outline"
          size="sm"
        >
          <Layers className="mr-2 size-4" />
          {t("Levels")}
        </Button>
      )}
    >
      {groups.length === 0
        ? (
          <p className="text-sm text-muted-foreground">
            {t("No level groups yet. Define them in Settings → Locations.")}
          </p>
        )
        : (
          <ul className="space-y-2">
            {groups.map(group => (
              <li key={group.id}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`level-${group.id}`}
                      checked={controls.visibleIds.has(group.id)}
                      disabled={controls.disabledIds.has(group.id)}
                      onCheckedChange={checked => controls.onToggleVisible(group.id, checked === true)}
                    />
                    <LevelGroupGlyph group={group} />
                    <Label
                      htmlFor={`level-${group.id}`}
                      className="cursor-pointer"
                    >
                      {group.name || t("Level")}
                    </Label>
                  </div>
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
                      <MapPin className="size-4" />
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="area"
                      aria-label={t("Area")}
                    >
                      <Shapes className="size-4" />
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
                <LevelPlaceTypeFilter
                  groupId={group.id}
                  groupName={group.name || t("Level")}
                  placeTypes={controls.placeTypes}
                  levelVisible={controls.visibleIds.has(group.id)}
                />
              </li>
            ))}
          </ul>
        )}

      <LevelsFooter
        controls={controls}
        ancestorChildrenScope={ancestorChildrenScope}
        filter={filter}
      />
    </ResponsivePopover>
  );
}
