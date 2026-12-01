import { NO_LEVEL_MAP_COLOR, NO_PLACE_TYPE_MAP_COLOR } from "@eesimple/types";
import { useTranslation } from "react-i18next";

/** A muted one-line note under the map, optionally led by a color-legend dot. */
function CountNote({
  count,
  dotColor,
  singular,
  plural,
  names,
}: {
  count: number;
  dotColor?: string;
  /** Optional names of the counted locations, listed after the sentence so the note says *which*. */
  names?: string[];
  /** Sentence tail after the count when count === 1 (e.g. " location has no place type."). */
  singular: string;
  /** Sentence tail after the count otherwise. */
  plural: string;
}) {
  if (count === 0) return null;
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {dotColor
        ? (
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{
              backgroundColor: dotColor,
            }}
            aria-hidden="true"
          />
        )
        : null}
      {count}
      {count === 1 ? singular : plural}
      {names && names.length > 0 ? ` (${names.join(", ")})` : null}
    </p>
  );
}

/**
 * The muted counts under a location map: omitted / level-hidden / unstyled locations. Level-hidden
 * locations are named, since on a location page they're usually its own ancestors (e.g. the country
 * and island above a prefecture in "below" mode) and a bare count reads like something went missing.
 */
export function LocationMapFootnotes({
  omitted,
  hiddenByLevelNames,
  noPlaceTypeCount,
  noLevelCount,
}: {
  omitted: number;
  hiddenByLevelNames: string[];
  noPlaceTypeCount: number;
  noLevelCount: number;
}) {
  const {
    t,
  } = useTranslation();
  return (
    <>
      <CountNote
        count={omitted}
        singular={t(" location has no coordinates and isn’t shown.")}
        plural={t(" locations have no coordinates and aren’t shown.")}
      />
      <CountNote
        count={hiddenByLevelNames.length}
        names={hiddenByLevelNames}
        singular={t(" location is hidden by the current level filter.")}
        plural={t(" locations are hidden by the current level filter.")}
      />
      <CountNote
        count={noPlaceTypeCount}
        dotColor={NO_PLACE_TYPE_MAP_COLOR}
        singular={t(" location has no place type.")}
        plural={t(" locations have no place type.")}
      />
      <CountNote
        count={noLevelCount}
        dotColor={NO_LEVEL_MAP_COLOR}
        singular={t(" location has a place type with no level.")}
        plural={t(" locations have a place type with no level.")}
      />
    </>
  );
}
