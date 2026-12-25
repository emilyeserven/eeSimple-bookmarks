import type { BookCopy } from "@eesimple/types";

import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BookmarkCopiesEditor, BookmarkCopiesView } from "./BookmarkCopiesSection";
import { makeBookCopy } from "../test-utils/factories";
import { renderWithRouter } from "../test-utils/router";
import { notifySuccess, resetToastSpies } from "../test-utils/toastSpies";

let copies: BookCopy[] = [];
const updateMutate = vi.fn<(vars: { id: string;
  input: Record<string, unknown>; }) => void>();
const createMutate = vi.fn<(input: Record<string, unknown>) => void>();
const deleteMutate = vi.fn<(id: string) => void>();

type Opts<T = unknown> = { onSuccess?: (data: T) => void;
  onError?: (error: Error) => void; } | undefined;

vi.mock("../hooks/useBookCopies", () => ({
  useBookCopies: () => ({
    data: copies,
  }),
  useUpdateBookCopy: () => ({
    mutate: (vars: { id: string;
      input: Record<string, unknown>; }, opts: Opts<BookCopy>) => {
      updateMutate(vars);
      opts?.onSuccess?.({
        ...copies[0],
        ...vars.input,
      } as BookCopy);
    },
  }),
  useCreateBookCopy: () => ({
    isPending: false,
    mutate: (input: Record<string, unknown>, opts: Opts) => {
      createMutate(input);
      opts?.onSuccess?.(undefined);
    },
  }),
  useDeleteBookCopy: () => ({
    isPending: false,
    mutate: (id: string, opts: Opts) => {
      deleteMutate(id);
      opts?.onSuccess?.(undefined);
    },
  }),
}));

vi.mock("../lib/notifications", async () => await import("../test-utils/toastSpies"));

describe("BookmarkCopiesSection", () => {
  beforeEach(() => {
    copies = [];
    updateMutate.mockReset();
    createMutate.mockReset();
    deleteMutate.mockReset();
    resetToastSpies();
  });

  it("view hides itself when there are no copies", async () => {
    await renderWithRouter(<BookmarkCopiesView bookmarkId="b1" />);
    expect(screen.queryByText("Owned copies")).toBeNull();
  });

  it("view lists each copy, linked to its URL", async () => {
    copies = [makeBookCopy(), makeBookCopy({
      id: "c2",
      format: "print",
      store: null,
      url: null,
    })];
    await renderWithRouter(<BookmarkCopiesView bookmarkId="b1" />);
    expect(screen.getByRole("link", {
      name: /Kindle · amazon\.co\.jp/,
    })).toHaveAttribute("href", "https://read.amazon.co.jp/?asin=B0ABC12345");
    expect(screen.getByText("Print")).toBeInTheDocument();
  });

  it("editor saves a text field on blur and removes a copy", async () => {
    copies = [makeBookCopy({
      id: "c1",
      store: null,
    })];
    await renderWithRouter(<BookmarkCopiesEditor bookmarkId="b1" />);
    const store = screen.getByRole("textbox", {
      name: "Store",
    });
    fireEvent.change(store, {
      target: {
        value: "Kinokuniya",
      },
    });
    fireEvent.blur(store);
    expect(updateMutate).toHaveBeenCalledWith({
      id: "c1",
      input: {
        store: "Kinokuniya",
      },
    });

    fireEvent.click(screen.getByRole("button", {
      name: "Remove copy",
    }));
    expect(deleteMutate).toHaveBeenCalledWith("c1");
    expect(notifySuccess).toHaveBeenCalledWith("Removed copy");
  });

  it("editor adds a copy in the chosen format (print by default)", async () => {
    await renderWithRouter(<BookmarkCopiesEditor bookmarkId="b1" />);
    fireEvent.click(screen.getByRole("button", {
      name: "Add copy",
    }));
    expect(createMutate).toHaveBeenCalledWith({
      format: "print",
    });
    expect(notifySuccess).toHaveBeenCalledWith("Added Print copy");
  });
});
