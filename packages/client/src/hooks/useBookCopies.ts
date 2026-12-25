import type { BookCopy, CreateBookCopyInput, UpdateBookCopyInput } from "@eesimple/types";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { bookCopiesApi } from "../lib/api/bookCopies";

const copiesKey = (bookmarkId: string) => ["book-copies", bookmarkId] as const;

/**
 * A bookmark's owned copies. Copies are display-only and live on their own endpoint, so no other
 * query (bookmark lists, search) depends on them: every mutation refreshes just this key.
 */
export function useBookCopies(bookmarkId: string) {
  return useQuery({
    queryKey: copiesKey(bookmarkId),
    queryFn: () => bookCopiesApi.list(bookmarkId),
  });
}

function useRefreshCopies(bookmarkId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({
    queryKey: copiesKey(bookmarkId),
  });
}

/** Add a copy to the bookmark. */
export function useCreateBookCopy(bookmarkId: string) {
  const refresh = useRefreshCopies(bookmarkId);
  return useMutation({
    mutationFn: (input: CreateBookCopyInput) => bookCopiesApi.create(bookmarkId, input),
    onSuccess: refresh,
  });
}

/** Patch one copy (the `useFieldAutoSave` mutation shape: `{ id, input }`). */
export function useUpdateBookCopy(bookmarkId: string) {
  const refresh = useRefreshCopies(bookmarkId);
  return useMutation<BookCopy, Error, { id: string;
    input: Partial<UpdateBookCopyInput>; }>({
    mutationFn: ({
      id, input,
    }) => bookCopiesApi.update(id, input),
    onSuccess: refresh,
  });
}

/** Delete one copy. */
export function useDeleteBookCopy(bookmarkId: string) {
  const refresh = useRefreshCopies(bookmarkId);
  return useMutation({
    mutationFn: (id: string) => bookCopiesApi.delete(id),
    onSuccess: refresh,
  });
}
