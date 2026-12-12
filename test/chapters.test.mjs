import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chapterAt,
  chaptersFrom,
  chapterStarts,
  isBook,
  pagesInParts,
} from "../src/shared/chapters.ts";

test("a paper is not a book; 40 pages is", () => {
  assert.equal(isBook(14), false);
  assert.equal(isBook(218), true);
});

test("chapters come from the top outline level, as page ranges", () => {
  const ch = chaptersFrom(
    [
      { title: "Contents", depth: 0, pageIndex: 2 },
      { title: "1 What Is ACT?", depth: 0, pageIndex: 10 },
      { title: "1.1 Origins", depth: 1, pageIndex: 12 },
      { title: "2 Body Image", depth: 0, pageIndex: 40 },
      { title: "3 Commitment", depth: 0, pageIndex: 80 },
    ],
    120,
  );
  assert.deepEqual(
    ch.map((c) => [c.title, c.start, c.end]),
    [
      ["1 What Is ACT?", 10, 39],
      ["2 Body Image", 40, 79],
      ["3 Commitment", 80, 119],
    ],
  );
  assert.equal(chapterAt(ch, 50)?.title, "2 Body Image");
});

test("parts give way to the chapters inside them", () => {
  const ch = chaptersFrom(
    [
      { title: "Part I", depth: 0, pageIndex: 0 },
      { title: "Chapter 1", depth: 1, pageIndex: 1 },
      { title: "Chapter 2", depth: 1, pageIndex: 60 },
      { title: "Part II", depth: 0, pageIndex: 120 },
      { title: "Chapter 3", depth: 1, pageIndex: 121 },
      { title: "Chapter 4", depth: 1, pageIndex: 180 },
      { title: "Part III", depth: 0, pageIndex: 240 },
      { title: "Chapter 5", depth: 1, pageIndex: 241 },
    ],
    300,
  );
  assert.ok(ch.some((c) => c.title === "Chapter 3"));
  assert.ok(Math.max(...ch.map((c) => c.end - c.start + 1)) <= 80);
});

test("without headings a book is cut into parts of about 20 pages", () => {
  const ch = chaptersFrom([], 218);
  assert.equal(ch[0].title, "Pages 1–20");
  assert.equal(ch.at(-1).end, 217);
  assert.deepEqual(
    pagesInParts(45).map((c) => c.title),
    ["Pages 1–23", "Pages 24–45"],
  );
});

test("one-page 'chapters' found in the text become parts named by their first heading", () => {
  const heads = Array.from({ length: 60 }, (_, i) => ({
    title: `Section ${i + 1}`,
    depth: 0,
    pageIndex: i * 2,
  }));
  const ch = chaptersFrom(heads, 120);
  assert.equal(ch.length, 6);
  assert.equal(ch[1].title, "Pages 21–40 · Section 11");
});

/** A made-up book page: lines of [text, size, y from the top]. */
const page = (pageIndex, lines) => ({
  pageIndex,
  width: 612,
  height: 792,
  runs: lines.map(([str, h, top]) => ({
    str,
    x: 72,
    y: 792 - top,
    w: str.length * h * 0.5,
    h,
  })),
});
const bodyPage = (i, head) =>
  page(i, [
    [head, 8, 40],
    ...Array.from({ length: 40 }, (_, k) => [
      "the client noticed how thoughts shaped the day",
      10,
      80 + k * 14,
    ]),
  ]);

test("chapter openings are found on every page of a book without contents", () => {
  const pages = [];
  for (let n = 1; n <= 6; n++) {
    pages.push(
      page(pages.length, [
        ["Chapter " + n, 16, 150],
        ["Title number " + n, 24, 185],
        ["body text here", 10, 240],
      ]),
    );
    for (let k = 0; k < 12; k++)
      pages.push(bodyPage(pages.length, "Title number " + n));
  }
  const ch = chaptersFrom(chapterStarts(pages), pages.length);
  assert.equal(ch.length, 6);
  assert.equal(ch[0].title, "Chapter 1: Title number 1");
  assert.deepEqual([ch[2].start, ch[2].end], [26, 38]);
});

test("without 'Chapter N' labels, the largest titles open chapters, not running heads", () => {
  const pages = [];
  for (let n = 1; n <= 5; n++) {
    pages.push(
      page(pages.length, [
        ["Big title " + n, 24, 185],
        ["body text here", 10, 240],
      ]),
    );
    for (let k = 0; k < 12; k++)
      pages.push(
        k % 4 === 1
          ? page(pages.length, [
              ["Section heading " + n + "." + k, 13, 80],
              ["body", 10, 110],
            ])
          : bodyPage(pages.length, "Running head"),
      );
  }
  const ch = chaptersFrom(chapterStarts(pages), pages.length);
  assert.deepEqual(
    ch.map((c) => c.title),
    [1, 2, 3, 4, 5].map((n) => "Big title " + n),
  );
});
