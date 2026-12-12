/**
 * Finding a word or phrase in a PDF page's positioned text. Pure: tested
 * directly. Coordinates are PDF user space, like highlight rects.
 */
import type { TextRun } from "./segmenter";

export type Hit = {
  pageIndex: number;
  /** One rect per piece of text the match covers: [x1, y1, x2, y2]. */
  rects: number[][];
  /** The words around the match, for the results list. */
  context: string;
};

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑‒–—]/g, "-");

/** Every place a query appears on a page, case and accents ignored. */
export function findInPage(
  pageIndex: number,
  runs: TextRun[],
  query: string,
  limit = 200,
  /** Width of a piece of text in any font; letters' widths are proportional. */
  measure: (text: string) => number = (t) => t.length,
): Hit[] {
  const needle = fold(query).replace(/\s+/g, " ").trim();
  if (needle.length < 2) return [];
  // The page as one string, with each character's run and position, and
  // a single space between runs (words split over lines still match).
  let text = "";
  const where: { run: number; at: number }[] = [];
  runs.forEach((r, ri) => {
    const s = fold(r.str);
    if (text && !text.endsWith(" ") && !s.startsWith(" ")) {
      text += " ";
      where.push({ run: -1, at: 0 });
    }
    for (let i = 0; i < s.length; i++) {
      const c = /\s/.test(s[i]) ? " " : s[i];
      if (c === " " && text.endsWith(" ")) continue;
      text += c;
      where.push({ run: ri, at: Math.min(i, r.str.length - 1) });
    }
  });
  const hits: Hit[] = [];
  let from = 0;
  for (;;) {
    const i = text.indexOf(needle, from);
    if (i < 0 || hits.length >= limit) break;
    from = i + needle.length;
    const spans = new Map<number, [number, number]>();
    for (let k = i; k < i + needle.length; k++) {
      const w = where[k];
      if (w.run < 0) continue;
      const span = spans.get(w.run);
      if (span) span[1] = Math.max(span[1], w.at + 1);
      else spans.set(w.run, [w.at, w.at + 1]);
    }
    const rects = [...spans].map(([ri, [a, b]]) => {
      const r = runs[ri];
      const whole = measure(r.str) || 1;
      const at = (n: number) =>
        r.x + (r.w * measure(r.str.slice(0, n))) / whole;
      return [at(a), r.y - r.h * 0.22, at(b), r.y + r.h * 0.85];
    });
    const context = text
      .slice(Math.max(0, i - 40), i + needle.length + 40)
      .trim();
    hits.push({
      pageIndex,
      rects,
      context: `${i > 40 ? "…" : ""}${context}${i + needle.length + 40 < text.length ? "…" : ""}`,
    });
  }
  return hits;
}
