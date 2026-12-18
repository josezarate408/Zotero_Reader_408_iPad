import assert from "node:assert/strict";
import { test } from "node:test";
import { sortOut } from "../src/shared/driveList.ts";

const FOLDER = "application/vnd.google-apps.folder";
const SHORTCUT = "application/vnd.google-apps.shortcut";
const PDF = "application/pdf";

test("folders, PDFs and shortcuts are sorted out", () => {
  const { folders, pdfs } = sortOut([
    { id: "p1", name: "Sample Book.pdf", mimeType: PDF, size: "1048576" },
    { id: "f1", name: "Papers", mimeType: FOLDER },
    {
      id: "s1",
      name: "Zotero",
      mimeType: SHORTCUT,
      shortcutDetails: { targetId: "f2", targetMimeType: FOLDER },
    },
    {
      id: "s2",
      name: "Linked Article.pdf",
      mimeType: SHORTCUT,
      shortcutDetails: { targetId: "p2", targetMimeType: PDF },
    },
  ]);
  assert.deepEqual(
    folders.map((f) => [f.id, f.name, f.shared]),
    [
      ["f1", "Papers", false],
      ["f2", "Zotero", true],
    ],
  );
  assert.deepEqual(
    pdfs.map((f) => f.id),
    ["p2", "p1"],
  );
});

test("a shared folder counts as shared; the same target twice is listed once", () => {
  const { folders } = sortOut([
    { id: "f3", name: "Zotero", mimeType: FOLDER, shared: true },
    {
      id: "s3",
      name: "Zotero",
      mimeType: SHORTCUT,
      shortcutDetails: { targetId: "f3", targetMimeType: FOLDER },
    },
  ]);
  assert.equal(folders.length, 1);
  assert.equal(folders[0].shared, true);
});
