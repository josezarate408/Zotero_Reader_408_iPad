import assert from "node:assert/strict";
import { test } from "node:test";
import {
  drawStroke,
  hasWriting,
  inkBottom,
  md5,
  inReadingOrder,
  paperNoteHTML,
  summaryTitle,
  touches,
  widthAt,
} from "../src/shared/ink.ts";

const bytes = (s) => new TextEncoder().encode(s);

test("md5 matches the standard test values", () => {
  assert.equal(md5(bytes("")), "d41d8cd98f00b204e9800998ecf8427e");
  assert.equal(md5(bytes("abc")), "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(
    md5(bytes("The quick brown fox jumps over the lazy dog")),
    "9e107d9d372bb6826bd81d3542a419d6",
  );
  // Longer than one 64-byte block, and exactly at the padding edge.
  assert.equal(
    md5(bytes("1234567890".repeat(8))),
    "57edf4a22be3c955ac49da2e2107b67a",
  );
  assert.equal(md5(bytes("a".repeat(56))).length, 32);
});

test("firmer pressure writes a thicker line", () => {
  const s = { color: "#000", size: 4, points: [] };
  assert.ok(widthAt(s, 1) > widthAt(s, 0.2));
  // No pressure (a mouse or finger) gets a middle width.
  assert.equal(widthAt(s, 0), widthAt(s, 0.5));
});

test("the eraser finds strokes it touches, not ones far away", () => {
  const s = {
    color: "#000",
    size: 4,
    points: [
      [0, 0, 0.5],
      [100, 0, 0.5],
    ],
  };
  assert.equal(touches(s, 50, 5, 6), true);
  assert.equal(touches(s, 50, 40, 6), false);
  assert.equal(touches(s, 120, 0, 6), false);
});

test("the writing's bottom and whether anything is written", () => {
  const strokes = [{ color: "#000", size: 4, points: [[0, 300, 1]] }];
  assert.equal(inkBottom(strokes), 304);
  assert.equal(hasWriting({ strokes: [], text: "  " }), false);
  assert.equal(hasWriting({ strokes, text: "" }), true);
  assert.equal(hasWriting({ strokes: [], text: "Typed" }), true);
});

test("a stroke is drawn as one curve piece per point", () => {
  const calls = [];
  const pen = new Proxy(
    {},
    {
      get: (_, name) =>
        name in pen2 ? pen2[name] : (...a) => calls.push([name, ...a]),
      set: () => true,
    },
  );
  const pen2 = {};
  drawStroke(
    pen,
    {
      color: "#000",
      size: 4,
      points: [
        [0, 0, 0.5],
        [10, 0, 0.5],
        [20, 5, 0.5],
        [30, 5, 0.5],
      ],
    },
    2,
  );
  assert.equal(calls.filter((c) => c[0] === "quadraticCurveTo").length, 2);
  assert.ok(
    calls.every((c) =>
      c.slice(1).every((n) => typeof n !== "number" || n <= 60),
    ),
  );
  calls.length = 0;
  drawStroke(pen, { color: "#000", size: 4, points: [[5, 5, 1]] }, 1);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["beginPath", "arc", "fill"],
  );
});

test("the note has the title, typed text and the handwriting image", () => {
  const title = summaryTitle({ chapter: "Chapter 3: Values", pageLabel: "57" });
  assert.equal(title, "Summary · Chapter 3: Values (p. 57)");
  assert.equal(summaryTitle({ pageLabel: "4" }), "Summary · p. 4");
  const html = paperNoteHTML({
    paper: "Morgan 2021",
    sections: [
      {
        title,
        text: "First idea <b>\nsame para\n\nSecond",
        imageKey: "ABCD1234",
        imageWidth: 700,
        imageHeight: 420.4,
        day: "16 Dec 2026",
      },
      {
        title: "Summary · p. 80",
        text: "",
        imageKey: "EFGH5678",
        day: "17 Dec 2026",
      },
    ],
  });
  assert.match(
    html,
    /^<div data-schema-version="9"><h1>My summaries · Morgan 2021<\/h1>/,
  );
  assert.match(html, /<h2>Summary · Chapter 3: Values \(p\. 57\)<\/h2>/);
  assert.match(
    html,
    /<p>First idea &lt;b&gt;<br>same para<\/p>\n<p>Second<\/p>/,
  );
  assert.match(
    html,
    /<img data-attachment-key="ABCD1234" width="700" height="420">/,
  );
  // Both summaries in the one note, in order.
  assert.ok(html.indexOf("ABCD1234") < html.indexOf("EFGH5678"));
  assert.equal(html.match(/<h2>/g).length, 2);
  const order = inReadingOrder([
    { id: "c", chapterStart: 40, pageIndex: 45, created: 1 },
    { id: "a", chapterStart: 0, pageIndex: 9, created: 3 },
    { id: "b", chapterStart: 0, pageIndex: 9, created: 5 },
    { id: "d", pageIndex: 12, created: 2 },
  ]).map((x) => x.id);
  assert.deepEqual(order, ["a", "b", "d", "c"]);
});

test("the eraser takes out only the part it rubs, leaving both ends", async () => {
  const { eraseFrom, strokeBox } = await import("../src/shared/ink.ts");
  const line = {
    color: "#000",
    size: 4,
    points: Array.from({ length: 21 }, (_, i) => [i * 10, 0, 0.5]),
  };
  const pieces = eraseFrom(line, 100, 0, 8);
  assert.equal(pieces.length, 2);
  assert.ok(pieces[0].points.every(([x]) => x < 100));
  assert.ok(pieces[1].points.every(([x]) => x > 100));
  assert.equal(pieces[0].color, "#000");
  // Far away: the stroke is left as it is.
  assert.equal(eraseFrom(line, 100, 80, 8), undefined);
  // Rubbing the very end leaves one piece.
  assert.equal(eraseFrom(line, 200, 0, 8).length, 1);
  // A long jump between two points is cut where the eraser crosses it.
  const jump = {
    color: "#000",
    size: 2,
    points: [
      [0, 0, 0.5],
      [5, 0, 0.5],
      [100, 0, 0.5],
      [105, 0, 0.5],
    ],
  };
  assert.equal(eraseFrom(jump, 50, 0, 6).length, 2);
  assert.deepEqual([...strokeBox(line)], [-6, -6, 206, 6]);
});
