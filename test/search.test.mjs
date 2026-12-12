import assert from "node:assert/strict";
import { test } from "node:test";
import { findInPage } from "../src/shared/search.ts";

const run = (str, x, y = 700, h = 10) => ({ str, x, y, w: str.length * 5, h });

test("finds a word ignoring case, with its place on the page", () => {
  const hits = findInPage(
    3,
    [run("Sleep before the exam helped.", 100)],
    "EXAM",
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].pageIndex, 3);
  const [x1, , x2] = hits[0].rects[0];
  assert.equal(x1, 100 + 17 * 5);
  assert.equal(x2, 100 + 21 * 5);
});

test("finds a phrase split over two lines", () => {
  const hits = findInPage(
    0,
    [
      run("students who slept at", 100, 700),
      run("least seven hours", 100, 686),
    ],
    "at least seven",
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rects.length, 2);
});

test("curly quotes and accents match plain typing; every match is found", () => {
  const hits = findInPage(
    0,
    [run("The client’s café. The client’s goal.", 72)],
    "client's",
  );
  assert.equal(hits.length, 2);
  assert.equal(findInPage(0, [run("Café", 72)], "cafe").length, 1);
  assert.equal(
    findInPage(0, [run("x", 72)], "x").length,
    0,
    "one letter is too short",
  );
});
