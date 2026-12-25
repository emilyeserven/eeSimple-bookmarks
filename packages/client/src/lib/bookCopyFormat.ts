import type { BookCopyFormat } from "@eesimple/types";
import type { TFunction } from "i18next";

/** The translated label for a copy format (the `BOOK_COPY_FORMAT_LABELS` phrases, run through `t()`). */
export function bookCopyFormatLabel(format: BookCopyFormat, t: TFunction): string {
  switch (format) {
    case "kindle": return t("Kindle");
    case "audible": return t("Audible");
    case "print": return t("Print");
    case "ebook": return t("Ebook (other store)");
    case "audiobook": return t("Audiobook (other store)");
    case "other": return t("Other");
  }
}
