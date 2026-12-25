import type { KindleSyncResult } from "@eesimple/types";

import { browser } from "wxt/browser";

import { jsonOrEmpty, sendJson } from "./api";
import { cancelCountdown } from "./countdown";
import { els, show } from "./dom";
import { openInbox } from "./screens";
import { session } from "./session";
import {
  addSyncResult,
  batches,
  describeSyncResult,
  emptySyncResult,
  readKindleLibraryInPage,
  syncBody,
  toKindleSyncItems,
} from "../lib/kindle/kindleLibrary";

/*
 * The "Kindle library" screen, shown instead of the auto-save when the popup opens on a Kindle web
 * reader page (read.amazon.<tld>). "Sync Kindle library" reads the library in the tab and posts it to
 * the server; "Save this page instead" falls back to the normal routing.
 */

function setStatus(message: string): void {
  els.kindleSyncStatus.textContent = message;
}

async function readLibrary(tabId: number): Promise<unknown[]> {
  const injected = await browser.scripting.executeScript({
    target: {
      tabId,
    },
    func: readKindleLibraryInPage,
  });
  return (injected[0]?.result as unknown[] | undefined) ?? [];
}

async function postBatches(host: string, raw: unknown[]): Promise<KindleSyncResult> {
  const items = toKindleSyncItems(raw);
  let total = emptySyncResult();
  const parts = batches(items);
  for (const [index, part] of parts.entries()) {
    setStatus(`Sending ${items.length} books… (${index + 1}/${parts.length})`);
    const res = await sendJson("POST", "/api/kindle/sync", syncBody(host, part, total.importId));
    if (!res.ok) {
      const body = await jsonOrEmpty<{ message: string }>(res);
      throw new Error(body.message ?? `The server answered ${res.status}.`);
    }
    total = addSyncResult(total, await res.json() as KindleSyncResult);
  }
  return total;
}

async function runSync(): Promise<void> {
  const tab = session.currentTab;
  if (!tab?.id || !tab.url) {
    setStatus("Can't read this tab.");
    return;
  }
  const host = new URL(tab.url).hostname;
  els.kindleSyncBtn.disabled = true;
  els.kindleSavePageBtn.disabled = true;
  setStatus("Reading your Kindle library…");
  try {
    const raw = await readLibrary(tab.id);
    if (raw.length === 0) {
      setStatus("No books found. Open your Kindle library and try again.");
      return;
    }
    const result = await postBatches(host, raw);
    setStatus(describeSyncResult(result));
    els.kindleViewInboxBtn.classList.toggle("hidden", result.queued === 0);
  }
  catch (err) {
    setStatus(err instanceof Error ? err.message : "The sync failed.");
  }
  finally {
    els.kindleSyncBtn.disabled = false;
    els.kindleSavePageBtn.disabled = false;
  }
}

/** Show the Kindle library screen; `savePage` runs the normal routing for this page instead. */
export function showKindleSync(savePage: () => void): void {
  cancelCountdown();
  setStatus("");
  els.kindleViewInboxBtn.classList.add("hidden");
  els.kindleSyncBtn.onclick = () => void runSync();
  els.kindleViewInboxBtn.onclick = openInbox;
  els.kindleSavePageBtn.onclick = savePage;
  show("kindleSync");
}
