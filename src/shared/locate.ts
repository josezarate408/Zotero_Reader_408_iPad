import type { Block, PageText } from "./segmenter";

/** Overlap area of two PDF rects [x1, y1, x2, y2]. */
function overlap(a: number[], b: number[]): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The paragraph a PDF selection falls in (rects in PDF user space). */
export function blockAt(
  blocks: Block[],
  pageIndex: number,
  rects: number[][],
): Block | undefined {
  let best: Block | undefined;
  let bestArea = 0;
  for (const block of blocks) {
    if (block.heading || block.kind === "reference") continue;
    const parts = [
      { pageIndex: block.pageIndex, rects: block.rects },
      ...(block.more ?? []),
    ];
    for (const part of parts) {
      if (part.pageIndex !== pageIndex) continue;
      let area = 0;
      for (const r of rects)
        for (const line of part.rects) area += overlap(r, line);
      if (area > bestArea) {
        best = block;
        bestArea = area;
      }
    }
  }
  return best;
}

/** Text of the runs whose centre falls inside the rects, in reading order. */
export function textInside(page: PageText, rects: number[][]): string {
  const inside = page.runs.filter((run) => {
    const cx = run.x + run.w / 2,
      cy = run.y + run.h / 3;
    return rects.some(
      (r) =>
        cx >= Math.min(r[0], r[2]) &&
        cx <= Math.max(r[0], r[2]) &&
        cy >= Math.min(r[1], r[3]) &&
        cy <= Math.max(r[1], r[3]),
    );
  });
  // Top to bottom (PDF y grows upward), then left to right within a line.
  inside.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: string[] = [];
  let lastY = Infinity;
  for (const run of inside) {
    if (!run.str.trim()) continue;
    if (Math.abs(run.y - lastY) > run.h * 0.5) lines.push(run.str.trim());
    else lines[lines.length - 1] += ` ${run.str.trim()}`;
    lastY = run.y;
  }
  return lines.join("\n").slice(0, 4000);
}
