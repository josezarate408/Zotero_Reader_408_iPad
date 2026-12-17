/**
 * Handwritten summaries: the ink, how it is drawn, and the Zotero note it
 * becomes. Pure: no DOM, so it can be unit-tested directly.
 *
 * Ink is kept in "paper units": the page is always 1000 units wide, so a
 * summary written in landscape reads the same in portrait.
 */
export const PAPER_WIDTH = 1000;

/** One point: x and y in paper units, and the Pencil's pressure (0–1). */
export type InkPoint = [x: number, y: number, pressure: number];
export type Stroke = { color: string; size: number; points: InkPoint[] };

export const INK_COLORS = [
  { id: "black", color: "#1d1d1f", label: "Black" },
  { id: "blue", color: "#1f5fbf", label: "Blue" },
  { id: "red", color: "#c62828", label: "Red" },
] as const;

/** Pen sizes, as the pen's middle width in paper units (page = 1000). */
export const PEN_SIZES = [
  { id: "fine", size: 2, label: "Fine" },
  { id: "medium", size: 3.2, label: "Medium" },
  { id: "bold", size: 5, label: "Bold" },
  { id: "marker", size: 8.5, label: "Marker" },
] as const;
export type PenSizeId = (typeof PEN_SIZES)[number]["id"];
export const penSizeOf = (id: string) =>
  (PEN_SIZES.find((p) => p.id === id) ?? PEN_SIZES[1]).size;

/** The pen's width at a point: firmer pressure writes thicker. */
export function widthAt(stroke: Stroke, pressure: number): number {
  const p = pressure > 0 ? Math.min(1, pressure) : 0.5;
  return stroke.size * (0.55 + 0.9 * p);
}

/** Something that draws like a canvas 2D context (just what ink needs). */
export type Pen = {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  fill(): void;
  stroke(): void;
  lineWidth: number;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
};

/** Sets the pen up for a stroke's color. */
function ready(pen: Pen, stroke: Stroke): void {
  pen.strokeStyle = stroke.color;
  pen.fillStyle = stroke.color;
  pen.lineCap = "round";
  pen.lineJoin = "round";
}

/**
 * Draws the piece of a stroke that point i adds: a curve through the
 * midpoints between points, so the line is smooth, with the width that
 * point's pressure gives. Called as each point arrives while writing.
 * `scale` turns paper units into canvas pixels.
 */
export function drawSegment(
  pen: Pen,
  stroke: Stroke,
  i: number,
  scale: number,
): void {
  const pts = stroke.points;
  if (i < 1 || i >= pts.length) return;
  ready(pen, stroke);
  const [px, py] = pts[i - 1];
  const [x, y, p] = pts[i];
  const mx = (px + x) / 2;
  const my = (py + y) / 2;
  pen.beginPath();
  pen.lineWidth = widthAt(stroke, p) * scale;
  if (i === 1) {
    pen.moveTo(px * scale, py * scale);
    pen.lineTo(mx * scale, my * scale);
  } else {
    const [sx, sy] = pts[i - 2];
    pen.moveTo(((sx + px) / 2) * scale, ((sy + py) / 2) * scale);
    pen.quadraticCurveTo(px * scale, py * scale, mx * scale, my * scale);
  }
  pen.stroke();
}

/** The end of a stroke: its last half-segment, or a dot for a tap. */
export function drawEnd(pen: Pen, stroke: Stroke, scale: number): void {
  const pts = stroke.points;
  if (!pts.length) return;
  ready(pen, stroke);
  const [x, y, p] = pts[pts.length - 1];
  if (pts.length === 1) {
    pen.beginPath();
    pen.arc(x * scale, y * scale, (widthAt(stroke, p) * scale) / 2, 0, 7);
    pen.fill();
    return;
  }
  const [px, py] = pts[pts.length - 2];
  pen.beginPath();
  pen.lineWidth = widthAt(stroke, p) * scale;
  pen.moveTo(((px + x) / 2) * scale, ((py + y) / 2) * scale);
  pen.lineTo(x * scale, y * scale);
  pen.stroke();
}

/** Draws a whole stroke. */
export function drawStroke(pen: Pen, stroke: Stroke, scale: number): void {
  for (let i = 1; i < stroke.points.length; i++)
    drawSegment(pen, stroke, i, scale);
  drawEnd(pen, stroke, scale);
}

/** True when the eraser at (x, y), radius r, touches the stroke. */
export function touches(
  stroke: Stroke,
  x: number,
  y: number,
  r: number,
): boolean {
  const pts = stroke.points;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[Math.min(i + 1, pts.length - 1)];
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len
      ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len))
      : 0;
    const cx = ax + t * dx - x;
    const cy = ay + t * dy - y;
    if (cx * cx + cy * cy <= (r + stroke.size / 2) ** 2) return true;
  }
  return false;
}

/** How far down the page the writing goes, in paper units. */
export function inkBottom(strokes: Stroke[]): number {
  let bottom = 0;
  for (const s of strokes)
    for (const [, y] of s.points) bottom = Math.max(bottom, y + s.size);
  return bottom;
}

/** True when there is anything written or typed. */
export function hasWriting(summary: { strokes: Stroke[]; text: string }) {
  return summary.strokes.some((s) => s.points.length) || !!summary.text.trim();
}

const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** "Summary · Chapter 3: Stepping Back (p. 57)" */
export function summaryTitle(where: {
  chapter?: string;
  pageLabel: string;
}): string {
  return where.chapter
    ? `Summary · ${where.chapter} (p. ${where.pageLabel})`
    : `Summary · p. ${where.pageLabel}`;
}

/**
 * The Zotero note for a summary: its title, what was typed, and the
 * handwriting as an image Zotero keeps with the note (by its key).
 */
/** One summary's part of the paper's note. */
export type NoteSection = {
  title: string;
  text: string;
  imageKey?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** "16 Dec 2026" */
  day: string;
};

/**
 * The ONE note a paper or book gets in Zotero: every summary you wrote for
 * it, in reading order, each with its heading, typed words and handwriting.
 */
export function paperNoteHTML(note: {
  paper: string;
  sections: NoteSection[];
}): string {
  const parts = [`<h1>My summaries · ${escape(note.paper)}</h1>`];
  for (const section of note.sections) {
    parts.push(`<h2>${escape(section.title)}</h2>`);
    for (const para of section.text.split(/\n{2,}/))
      if (para.trim())
        parts.push(`<p>${escape(para.trim()).replace(/\n/g, "<br>")}</p>`);
    if (section.imageKey)
      parts.push(
        `<p><img data-attachment-key="${escape(section.imageKey)}"${section.imageWidth ? ` width="${Math.round(section.imageWidth)}"` : ""}${section.imageHeight ? ` height="${Math.round(section.imageHeight)}"` : ""}></p>`,
      );
    parts.push(`<p><em>Written on the iPad, ${escape(section.day)}.</em></p>`);
  }
  return `<div data-schema-version="9">${parts.join("\n")}</div>`;
}

/** Reading order: by chapter, then page, then when it was started. */
export function inReadingOrder<
  T extends { chapterStart?: number; pageIndex: number; created: number },
>(list: T[]): T[] {
  return [...list].sort(
    (a, b) =>
      (a.chapterStart ?? a.pageIndex) - (b.chapterStart ?? b.pageIndex) ||
      a.pageIndex - b.pageIndex ||
      a.created - b.created,
  );
}

/**
 * MD5 of some bytes, as hex: Zotero asks for it when a file is uploaded.
 * (Browsers' built-in crypto has no MD5.)
 */
export function md5(bytes: Uint8Array): string {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5,
    9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
    16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10,
    15, 21,
  ];
  const k = Array.from(
    { length: 64 },
    (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0,
  );
  const length = bytes.length;
  const padded = new Uint8Array(((length + 8) >> 6) * 64 + 64);
  padded.set(bytes);
  padded[length] = 0x80;
  const bits = length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bits >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Uint32Array(16);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(off + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + k[i] + m[g]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << s[i]) | (sum >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  return [a0, b0, c0, d0]
    .map((w) =>
      [0, 8, 16, 24]
        .map((sh) => ((w >>> sh) & 0xff).toString(16).padStart(2, "0"))
        .join(""),
    )
    .join("");
}

/** A stroke's box in paper units (with its line width), kept per stroke. */
const boxes = new WeakMap<Stroke, [number, number, number, number]>();
export function strokeBox(stroke: Stroke): [number, number, number, number] {
  let box = boxes.get(stroke);
  if (!box) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of stroke.points) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const pad = stroke.size * 1.5;
    box = [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
    boxes.set(stroke, box);
  }
  return box;
}

/**
 * The eraser rubbing at (x, y) with radius r: only the part of the stroke
 * under it goes, and what is left either side stays as separate strokes.
 * Undefined when the eraser doesn't touch the stroke.
 */
export function eraseFrom(
  stroke: Stroke,
  x: number,
  y: number,
  r: number,
): Stroke[] | undefined {
  const reach = r + stroke.size / 2;
  const [bx0, by0, bx1, by1] = strokeBox(stroke);
  if (x < bx0 - reach || x > bx1 + reach || y < by0 - reach || y > by1 + reach)
    return undefined;
  const inside = ([px, py]: InkPoint) =>
    (px - x) ** 2 + (py - y) ** 2 <= reach * reach;
  /** True when the line from a to b passes under the eraser. */
  const crosses = (a: InkPoint, b: InkPoint) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    const t = len
      ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len))
      : 0;
    return (a[0] + t * dx - x) ** 2 + (a[1] + t * dy - y) ** 2 <= reach * reach;
  };
  const pieces: InkPoint[][] = [];
  let piece: InkPoint[] = [];
  let touched = false;
  stroke.points.forEach((p, i) => {
    if (inside(p)) {
      touched = true;
      if (piece.length) pieces.push(piece);
      piece = [];
      return;
    }
    const prev = stroke.points[i - 1];
    if (piece.length && prev && crosses(prev, p)) {
      // A long jump between two points passes under the eraser: cut it.
      touched = true;
      pieces.push(piece);
      piece = [];
    }
    piece.push(p);
  });
  if (piece.length) pieces.push(piece);
  if (!touched) return undefined;
  // Crumbs of one point would show as specks: drop them.
  return pieces
    .filter((pts) => pts.length > 1)
    .map((points) => ({ color: stroke.color, size: stroke.size, points }));
}
