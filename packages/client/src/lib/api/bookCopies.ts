import type { BookCopy, CreateBookCopyInput, UpdateBookCopyInput } from "@eesimple/types";

import { request } from "./client";

/** Owned copies (Kindle, Audible, print…) of a bookmark's work. */
export const bookCopiesApi = {
  list: (bookmarkId: string) => request<BookCopy[]>(`/bookmarks/${bookmarkId}/copies`),
  create: (bookmarkId: string, input: CreateBookCopyInput) =>
    request<BookCopy>(`/bookmarks/${bookmarkId}/copies`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  update: (id: string, input: UpdateBookCopyInput) =>
    request<BookCopy>(`/book-copies/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  delete: (id: string) =>
    request<undefined>(`/book-copies/${id}`, {
      method: "DELETE",
    }),
};
