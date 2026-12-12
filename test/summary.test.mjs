import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSummary, summaryPrompt } from "../src/shared/summary.ts";

test("a summary keeps its overview, points and defined terms", () => {
  const s = parseSummary({
    overview: " The chapter  argues X. ",
    points: ["One.", "", "Two."],
    terms: [
      { term: "Defusion", meaning: "Stepping back from thoughts." },
      { term: "x" },
    ],
  });
  assert.deepEqual(s, {
    overview: "The chapter argues X.",
    points: ["One.", "Two."],
    terms: [{ term: "Defusion", meaning: "Stepping back from thoughts." }],
  });
});

test("an empty answer is no summary", () => {
  assert.equal(parseSummary({ overview: "", points: [] }), undefined);
  assert.equal(parseSummary(null), undefined);
});

test("the prompt names the chapter and lists the highlights", () => {
  const p = summaryPrompt("Book, chapter “2”", "Text here", [
    "- [Key point] A",
  ]);
  assert.match(p, /chapter “2”/);
  assert.match(p, /\[Key point\] A/);
});
