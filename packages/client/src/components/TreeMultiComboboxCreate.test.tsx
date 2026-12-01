import type { TreeComboboxOption } from "./TreeMultiCombobox";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TreeMultiCombobox } from "./TreeMultiCombobox";

const tree: TreeComboboxOption[] = [
  {
    value: "japan",
    label: "Japan",
  },
];

describe("TreeMultiCombobox create option", () => {
  it("hands the typed search text to the create action", () => {
    const onSelect = vi.fn();
    render(
      <TreeMultiCombobox
        options={tree}
        values={[]}
        onValuesChange={vi.fn()}
        aria-label="Locations"
        searchPlaceholder="Search locations…"
        createOption={{
          label: "Create location",
          onSelect,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", {
      name: "Locations",
    }));
    fireEvent.change(screen.getByPlaceholderText("Search locations…"), {
      target: {
        value: "Fukuoka",
      },
    });
    fireEvent.click(screen.getByText("Create location"));

    expect(onSelect).toHaveBeenCalledWith("Fukuoka");
  });
});
