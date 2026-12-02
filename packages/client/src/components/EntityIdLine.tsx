import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

import { copyText } from "../lib/clipboard";
import { notifyError, notifySuccess } from "../lib/notifications";

import { Button } from "@/components/ui/button";

/**
 * A small, muted debug footer showing an entity's database ID with a copy button. Rendered at the
 * bottom of every Info/Details page (`EntityInfoView` and `BookmarkDetail`) so the raw ID is always at
 * hand when debugging (API calls, DB queries, bug reports) without opening a Debug tab.
 */
export function EntityIdLine({
  id,
}: {
  id: string;
}) {
  const {
    t,
  } = useTranslation();
  async function handleCopy() {
    try {
      await copyText(id);
      notifySuccess(t("Copied to clipboard"));
    }
    catch {
      notifyError(t("Couldn't copy to clipboard"));
    }
  }
  return (
    <div
      className="
        flex items-center gap-1 border-t pt-3 text-xs text-muted-foreground
      "
      data-testid="entity-id-line"
    >
      <span className="font-medium">{t("ID")}</span>
      <code className="font-mono break-all select-all">{id}</code>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label={t("Copy ID")}
        title={t("Copy ID")}
        onClick={handleCopy}
      >
        <Copy className="size-3" />
      </Button>
    </div>
  );
}
