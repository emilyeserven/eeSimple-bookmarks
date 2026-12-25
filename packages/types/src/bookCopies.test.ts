import assert from "node:assert/strict";
import { test } from "node:test";

import {
  bookTitleMatchKey,
  isKindleReaderUrl,
  kindleReaderUrl,
  kindleStoreForHost,
  normalizeKindleAuthors,
  parseKindleReaderUrl,
  toKindleSyncItem,
} from "./bookCopies.js";

test("parseKindleReaderUrl reads the ASIN and host from a reader link", () => {
  assert.deepEqual(parseKindleReaderUrl("https://read.amazon.co.jp/?asin=b0abc12345&ref_=x"), {
    host: "read.amazon.co.jp",
    asin: "B0ABC12345",
  });
});

test("parseKindleReaderUrl rejects the library page and other hosts", () => {
  assert.equal(parseKindleReaderUrl("https://read.amazon.com/kindle-library"), null);
  assert.equal(parseKindleReaderUrl("https://www.amazon.com/?asin=B0ABC12345"), null);
  assert.equal(parseKindleReaderUrl("https://read.amazon.fake.com/?asin=B0ABC12345"), null);
});

test("isKindleReaderUrl matches the library page too", () => {
  assert.equal(isKindleReaderUrl("https://read.amazon.com/kindle-library"), true);
  assert.equal(isKindleReaderUrl("https://www.amazon.com/dp/B0ABC12345"), false);
});

test("kindleReaderUrl round-trips through parseKindleReaderUrl", () => {
  const url = kindleReaderUrl("b0abc12345", "read.amazon.co.jp");
  assert.equal(url, "https://read.amazon.co.jp/?asin=B0ABC12345");
  assert.deepEqual(parseKindleReaderUrl(url), {
    host: "read.amazon.co.jp",
    asin: "B0ABC12345",
  });
  assert.equal(kindleStoreForHost("read.amazon.co.jp"), "amazon.co.jp");
});

test("normalizeKindleAuthors drops the trailing colon and blanks", () => {
  assert.deepEqual(normalizeKindleAuthors(["Herbert, Frank:", "", 3]), ["Herbert, Frank"]);
  assert.deepEqual(normalizeKindleAuthors(undefined), []);
});

test("toKindleSyncItem maps a raw library item and rejects unusable ones", () => {
  assert.deepEqual(toKindleSyncItem({
    asin: "b0abc12345",
    title: " Dune ",
    authors: ["Herbert, Frank:"],
    productUrl: "https://m.media-amazon.com/images/I/cover.jpg",
  }), {
    asin: "B0ABC12345",
    title: "Dune",
    authors: ["Herbert, Frank"],
    coverUrl: "https://m.media-amazon.com/images/I/cover.jpg",
  });
  assert.equal(toKindleSyncItem({
    asin: "short",
    title: "Dune",
  }), null);
  assert.equal(toKindleSyncItem({
    asin: "B0ABC12345",
    title: "",
  }), null);
  assert.equal(toKindleSyncItem(null), null);
});

test("bookTitleMatchKey strips trailing edition and series notes", () => {
  assert.equal(bookTitleMatchKey("Dune (Dune Chronicles Book 1)"), "dune");
  assert.equal(bookTitleMatchKey("ハイキュー!! 1 (ジャンプコミックスDIGITAL)"), "ハイキュー!! 1");
  assert.equal(bookTitleMatchKey("本のタイトル【電子特典付き】 (文庫)"), "本のタイトル");
  assert.equal(bookTitleMatchKey("  The   Hobbit [Illustrated] "), "the hobbit");
});
