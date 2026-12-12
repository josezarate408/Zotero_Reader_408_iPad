import assert from "node:assert/strict";
import { test } from "node:test";
import { recolor } from "../src/shared/pageColor.ts";

const px = (...colors) =>
  new Uint8ClampedArray(colors.flatMap((c) => [...c, 255]));

test("sepia turns white into cream and black into dark brown", () => {
  const d = px([255, 255, 255], [0, 0, 0]);
  recolor(d, "sepia");
  assert.deepEqual([...d], [0xf4, 0xec, 0xd8, 255, 0x43, 0x34, 0x22, 255]);
});

test("dark turns white into dark gray, black into light text, and keeps red red", () => {
  const d = px([255, 255, 255], [0, 0, 0], [255, 0, 0]);
  recolor(d, "dark");
  assert.deepEqual([...d.slice(0, 3)], [0x1e, 0x1e, 0x1e]);
  assert.deepEqual([...d.slice(4, 7)], [0xd9, 0xd3, 0xc7]);
  assert.ok(
    d[8] > 150 && d[9] < 60 && d[10] < 60,
    `red stays red: ${[...d.slice(8, 11)]}`,
  );
});

test("original leaves the page alone", () => {
  const d = px([12, 34, 56]);
  recolor(d, "original");
  assert.deepEqual([...d], [12, 34, 56, 255]);
});
