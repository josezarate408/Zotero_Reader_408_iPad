/** A handwritten summary as a card: a preview of the writing, tap to open. */
import { button, h } from "../dom";
import { PAPER_WIDTH, drawStroke, inkBottom } from "../shared/ink";
import { isWaiting, type Summary } from "../summaries";

/** A small picture of the handwriting (its first lines). */
export function inkPreview(s: Summary, width = 320, maxHeight = 170) {
  const canvas = h("canvas", { class: "ink-preview", "aria-hidden": "true" });
  const scale = width / PAPER_WIDTH;
  const height = Math.min(
    maxHeight,
    Math.max(40, (inkBottom(s.strokes) + 20) * scale),
  );
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const pen = canvas.getContext("2d");
  if (pen) {
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const stroke of s.strokes) drawStroke(pen, stroke, scale);
  }
  return canvas;
}

export function summaryCard(s: Summary, open: (s: Summary) => void) {
  const state = s.problem
    ? `Not in Zotero: ${s.problem}`
    : isWaiting(s)
      ? "Waiting to go to Zotero"
      : "In Zotero";
  const card = button("", () => open(s), {
    class: `summary-card${s.problem ? " problem" : ""}`,
  });
  card.append(
    h(
      "span",
      { class: "summary-card-head" },
      h("b", {}, s.chapter ?? `Page ${s.pageLabel}`),
      h("small", {}, `p. ${s.pageLabel} · ${state}`),
    ),
  );
  if (s.strokes.length) card.append(inkPreview(s));
  if (s.text.trim())
    card.append(
      h(
        "span",
        { class: "summary-card-text" },
        s.text.length > 220 ? `${s.text.slice(0, 217)}…` : s.text,
      ),
    );
  return card;
}
