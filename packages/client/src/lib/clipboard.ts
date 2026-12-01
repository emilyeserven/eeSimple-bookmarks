/**
 * Copy text with a hidden `<textarea>` + `execCommand("copy")`. The textarea is mounted inside the
 * open modal dialog (if any) rather than on `document.body`: a Radix dialog's focus trap pulls focus
 * straight back out of anything outside it, so a body-level textarea never stays selected and the copy
 * silently grabs nothing.
 */
function execCommandCopy(text: string): void {
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.top = "0";
  el.style.left = "0";
  el.style.opacity = "0";
  const host = document.activeElement?.closest("[role=\"dialog\"]") ?? document.body;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  host.appendChild(el);
  el.focus();
  el.select();
  try {
    if (!document.execCommand("copy")) throw new Error("execCommand returned false");
  }
  finally {
    host.removeChild(el);
    previousFocus?.focus();
  }
}

/**
 * Copy text to the clipboard. Prefers the async Clipboard API; falls back to `execCommand` when it is
 * unavailable (plain-HTTP, non-localhost origins) or rejects (permission denied, document not focused).
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    }
    catch {
      // Fall through to the execCommand path.
    }
  }
  execCommandCopy(text);
}
