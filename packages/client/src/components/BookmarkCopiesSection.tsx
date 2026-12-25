import type { BookCopy, BookCopyFormat, UpdateBookCopyInput } from "@eesimple/types";
import type { TFunction } from "i18next";

import { useState } from "react";

import { BOOK_COPY_FORMATS } from "@eesimple/types";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useBookCopies, useCreateBookCopy, useDeleteBookCopy, useUpdateBookCopy } from "../hooks/useBookCopies";
import { useFieldAutoSave } from "../hooks/useFieldAutoSave";
import { describeError } from "../lib/apiError";
import { bookCopyFormatLabel } from "../lib/bookCopyFormat";
import { notifyError, notifySuccess } from "../lib/notifications";

import { DetailField } from "@/components/DetailField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

function copySummary(copy: BookCopy, t: TFunction): string {
  const format = bookCopyFormatLabel(copy.format, t);
  return copy.store ? `${format} · ${copy.store}` : format;
}

/**
 * The detail view's "Owned copies" row: each Kindle/Audible/print/… copy, linked out when it has a
 * URL. Self-hiding when the bookmark has no copies.
 */
export function BookmarkCopiesView({
  bookmarkId,
}: { bookmarkId: string }) {
  const {
    t,
  } = useTranslation();
  const {
    data: copies,
  } = useBookCopies(bookmarkId);
  if (!copies || copies.length === 0) return null;
  return (
    <DetailField label={t("Owned copies")}>
      <ul className="space-y-1">
        {copies.map(copy => (
          <li
            key={copy.id}
            className="flex items-center gap-2"
          >
            {copy.url
              ? (
                <a
                  href={copy.url}
                  target="_blank"
                  rel="noreferrer"
                  className="
                    inline-flex items-center gap-1
                    hover:underline
                  "
                >
                  {copySummary(copy, t)}
                  <ExternalLink className="size-3" />
                </a>
              )
              : <span>{copySummary(copy, t)}</span>}
            {copy.note ? <span className="text-xs text-muted-foreground">{copy.note}</span> : null}
          </li>
        ))}
      </ul>
    </DetailField>
  );
}

function FormatSelect({
  value, onChange, label,
}: {
  value: BookCopyFormat;
  onChange: (format: BookCopyFormat) => void;
  label: string;
}) {
  const {
    t,
  } = useTranslation();
  return (
    <Select
      value={value}
      onValueChange={next => onChange(next as BookCopyFormat)}
    >
      <SelectTrigger
        aria-label={label}
        className="w-48"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {BOOK_COPY_FORMATS.map(format => (
          <SelectItem
            key={format}
            value={format}
          >
            {bookCopyFormatLabel(format, t)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** One editable copy: format saves on change, the text fields on blur (edit-tab auto-save standard). */
function BookCopyEditRow({
  copy,
}: { copy: BookCopy }) {
  const {
    t,
  } = useTranslation();
  const update = useUpdateBookCopy(copy.bookmarkId);
  const remove = useDeleteBookCopy(copy.bookmarkId);
  const [store, setStore] = useState(copy.store ?? "");
  const [url, setUrl] = useState(copy.url ?? "");
  const [note, setNote] = useState(copy.note ?? "");
  const {
    saveField,
  } = useFieldAutoSave<UpdateBookCopyInput, BookCopy>({
    id: copy.id,
    update,
    labels: {
      format: t("Format"),
      store: t("Store"),
      url: t("Link"),
      note: t("Note"),
    },
    initial: {
      format: copy.format,
      store: copy.store ?? "",
      url: copy.url ?? "",
      note: copy.note ?? "",
    },
  });

  const handleDelete = () => {
    remove.mutate(copy.id, {
      onSuccess: () => notifySuccess(t("Removed copy")),
      onError: error => notifyError(describeError(error)),
    });
  };

  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex items-center gap-2">
        <FormatSelect
          value={copy.format}
          onChange={format => saveField("format", format)}
          label={t("Format")}
        />
        {copy.asin ? <span className="text-xs text-muted-foreground">ASIN {copy.asin}</span> : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto"
          aria-label={t("Remove copy")}
          disabled={remove.isPending}
          onClick={handleDelete}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
      <div
        className="
          grid gap-2
          sm:grid-cols-2
        "
      >
        <Input
          aria-label={t("Store")}
          placeholder={t("Store, e.g. amazon.co.jp")}
          value={store}
          onChange={event => setStore(event.target.value)}
          onBlur={() => saveField("store", store.trim())}
        />
        <Input
          aria-label={t("Link")}
          type="url"
          placeholder="https://"
          value={url}
          onChange={event => setUrl(event.target.value)}
          onBlur={() => saveField("url", url.trim())}
        />
      </div>
      <Input
        aria-label={t("Note")}
        placeholder={t("Note")}
        value={note}
        onChange={event => setNote(event.target.value)}
        onBlur={() => saveField("note", note.trim())}
      />
    </li>
  );
}

/**
 * The edit view's "Owned copies" editor: one row per copy plus an add control. A Kindle copy is added
 * automatically by the extension's Kindle library sync; this is where you add the paperback or the
 * Audible copy you also own.
 */
export function BookmarkCopiesEditor({
  bookmarkId,
}: { bookmarkId: string }) {
  const {
    t,
  } = useTranslation();
  const {
    data: copies,
  } = useBookCopies(bookmarkId);
  const create = useCreateBookCopy(bookmarkId);
  const [format, setFormat] = useState<BookCopyFormat>("print");

  const handleAdd = () => {
    create.mutate({
      format,
    }, {
      onSuccess: () => notifySuccess(t("Added {{format}} copy", {
        format: bookCopyFormatLabel(format, t),
      })),
      onError: error => notifyError(describeError(error)),
    });
  };

  return (
    <div className="space-y-2">
      <Label>{t("Owned copies")}</Label>
      <p className="text-xs text-muted-foreground">
        {t("Every format you own of this work. The extension's Kindle library sync adds Kindle copies for you.")}
      </p>
      {copies && copies.length > 0
        ? (
          <ul className="space-y-2">
            {copies.map(copy => (
              <BookCopyEditRow
                key={copy.id}
                copy={copy}
              />
            ))}
          </ul>
        )
        : null}
      <div className="flex items-center gap-2">
        <FormatSelect
          value={format}
          onChange={setFormat}
          label={t("Format of the new copy")}
        />
        <Button
          type="button"
          variant="outline"
          disabled={create.isPending}
          onClick={handleAdd}
        >
          <Plus className="size-4" />
          {t("Add copy")}
        </Button>
      </div>
    </div>
  );
}
