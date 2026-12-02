import type { AncestorDraft } from "./locationFormSchema";

import { useState } from "react";

import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { LocationAncestorChainEditor } from "./LocationAncestorChainEditor";
import { emptyAncestorDraft } from "./locationFormSchema";

import { renderWithRouter } from "@/test-utils/router";

function Host() {
  const [value, setValue] = useState<AncestorDraft[]>([emptyAncestorDraft()]);
  return (
    <LocationAncestorChainEditor
      value={value}
      onChange={setValue}
      existingOptions={[]}
    />
  );
}

function lookupInput() {
  return screen.getByPlaceholderText("Search for a place…") as HTMLInputElement;
}

describe("LocationAncestorChainEditor", () => {
  it("prefills a new ancestor's lookup from its name until the lookup is edited", async () => {
    await renderWithRouter(<Host />);

    fireEvent.change(screen.getByLabelText("Ancestor 1 name"), {
      target: {
        value: "Yamaguchi Prefecture",
      },
    });
    expect(lookupInput().value).toBe("Yamaguchi Prefecture");

    fireEvent.change(lookupInput(), {
      target: {
        value: "Yamaguchi",
      },
    });
    fireEvent.change(screen.getByLabelText("Ancestor 1 name"), {
      target: {
        value: "Yamaguchi-ken",
      },
    });
    expect(lookupInput().value).toBe("Yamaguchi");
  });

  it("turns an unmatched existing-location search into the new ancestor's name and lookup", async () => {
    await renderWithRouter(<Host />);

    fireEvent.click(screen.getByRole("combobox", {
      name: "Ancestor 1 existing location",
    }));
    fireEvent.change(screen.getByPlaceholderText("Search locations…"), {
      target: {
        value: "Hagi",
      },
    });
    fireEvent.click(screen.getByText("Create as a new location"));

    expect((screen.getByLabelText("Ancestor 1 name") as HTMLInputElement).value).toBe("Hagi");
    expect(lookupInput().value).toBe("Hagi");
  });
});
