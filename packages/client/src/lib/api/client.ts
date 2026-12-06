import type { BulkDeleteResult } from "@eesimple/types";

import { ApiError } from "../apiError";
import { apiUrlReviver, withBase } from "../basePath";

const BASE = withBase("/api");
const reviver = apiUrlReviver();

/** Parse a JSON body, rewriting server-issued `/api/…` URLs under a sub-path (see `apiUrlReviver`). */
async function readJson<T>(res: Response): Promise<T> {
  if (!reviver) return (await res.json()) as T;
  return JSON.parse(await res.text(), reviver) as T;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      ...(init?.body != null && {
        "Content-Type": "application/json",
      }),
    },
    ...init,
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      message?: string;
      code?: string;
      detail?: string;
      params?: Record<string, string | number>;
    };
    throw new ApiError(
      body.message ?? `Request failed with ${res.status}`,
      body.code,
      body.detail,
      body.params,
    );
  }

  if (res.status === 204) return undefined as T;
  return readJson<T>(res);
}

// Image uploads go through FormData, not the JSON `request` helper, so the browser sets the
// multipart boundary itself. Shared by the bookmark, website-favicon, and channel-avatar uploads.
export async function uploadImageFile<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(body.message ?? `Upload failed with ${res.status}`);
  }
  return readJson<T>(res);
}

export function createCrudApi<T, C, U>(endpoint: string) {
  return {
    list: () => request<T[]>(`/${endpoint}`),
    create: (input: C) =>
      request<T>(`/${endpoint}`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    update: (id: string, input: U) =>
      request<T>(`/${endpoint}/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    remove: (id: string) =>
      request<undefined>(`/${endpoint}/${id}`, {
        method: "DELETE",
      }),
    bulkDelete: (ids: string[]) =>
      request<BulkDeleteResult[]>(`/${endpoint}/bulk-delete`, {
        method: "POST",
        body: JSON.stringify({
          ids,
        }),
      }),
  };
}
