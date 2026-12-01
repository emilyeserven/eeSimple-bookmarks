import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LevelPlaceTypeFilter } from "./locationLevelsShared";

function controls(hidden: string[] = []) {
  return {
    byGroup: new Map([
      ["place", ["shrine", "temple"]],
      ["country", ["country"]],
    ]),
    hidden: new Set(hidden),
    onToggle: vi.fn(),
  };
}

describe("LevelPlaceTypeFilter", () => {
  it("expands to one checkbox per plotted place type and toggles one off", () => {
    const placeTypes = controls(["shrine"]);
    render(
      <LevelPlaceTypeFilter
        groupId="place"
        groupName="Place"
        placeTypes={placeTypes}
        levelVisible
      />,
    );
    fireEvent.click(screen.getByRole("button", {
      name: "Place place types",
    }));
    expect(screen.getByRole("checkbox", {
      name: "Shrine",
    })).not.toBeChecked();
    const temple = screen.getByRole("checkbox", {
      name: "Temple",
    });
    expect(temple).toBeChecked();
    fireEvent.click(temple);
    expect(placeTypes.onToggle).toHaveBeenCalledWith("temple", false);
  });

  it("renders nothing for a level with a single plotted place type", () => {
    const {
      container,
    } = render(
      <LevelPlaceTypeFilter
        groupId="country"
        groupName="Country"
        placeTypes={controls()}
        levelVisible
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("disables the place-type checkboxes while the level is hidden", () => {
    render(
      <LevelPlaceTypeFilter
        groupId="place"
        groupName="Place"
        placeTypes={controls()}
        levelVisible={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", {
      name: "Place place types",
    }));
    expect(screen.getByRole("checkbox", {
      name: "Temple",
    })).toBeDisabled();
  });
});
