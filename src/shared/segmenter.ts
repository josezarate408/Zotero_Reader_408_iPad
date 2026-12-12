/** Pure PDF text → paragraph segmentation. Coordinates are PDF user space
 * (origin bottom-left, y up), the same space Zotero uses for annotation rects,
 * so a block's rects can be passed straight to reader navigation. */

export type TextRun = {
  str: string;
  x: number; // left edge
  y: number; // baseline
  w: number;
  h: number; // font size
};
export type PageText = {
  pageIndex: number;
  width: number;
  height: number;
  runs: TextRun[];
};
export type Line = {
  pageIndex: number;
  text: string;
  x0: number;
  x1: number;
  y: number;
  h: number;
};
export type Block = {
  id: string;
  pageIndex: number;
  text: string;
  rects: number[][];
  /** Font size relative to the document's body text. */
  size: number;
  heading: boolean;
  /** Lines of the same paragraph continued on later pages. */
  more?: { pageIndex: number; rects: number[][] }[];
  /** "table": collapsed table cells; "reference": bibliography entries. */
  kind?: "table" | "reference" | "caption" | "formula";
};

/** Every page region of a block, for navigation and highlighting. */
export function blockParts(
  block: Block,
): { pageIndex: number; rects: number[][] }[] {
  return [
    { pageIndex: block.pageIndex, rects: block.rects },
    ...(block.more ?? []),
  ];
}

const median = (values: number[]): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Join runs in content-stream order into visual lines. A large leftward jump,
 * a baseline change or a column-sized gap starts a new line. */
export function buildLines(page: PageText): Line[] {
  const lines: Line[] = [];
  let line: Line | undefined;
  for (const run of page.runs) {
    const text = run.str.replace(/\s+/g, " ");
    if (!text.trim() || !(run.h > 0) || !Number.isFinite(run.x + run.y))
      continue;
    const h = run.h;
    // Superscripts and subscripts ("5th", footnote markers, "a,*") are
    // smaller and shifted off the baseline but belong to the same line.
    const big = line ? Math.max(h, line.h) : h;
    const smallIsRun = line ? h < line.h : false;
    const dy = line ? (smallIsRun ? run.y - line.y : line.y - run.y) : 0;
    // A drop cap (one large initial letter) is not a superscript base.
    const dropCap = !!line && line.text.trim().length === 1 && line.h > 1.8 * h;
    const script =
      !!line &&
      !dropCap &&
      Math.min(h, line.h) < 0.85 * big &&
      dy >= -0.35 * big &&
      dy <= 0.75 * big;
    if (
      line &&
      (Math.abs(run.y - line.y) <= 0.4 * big || script) &&
      run.x >= line.x1 - 1.5 * big &&
      run.x - line.x1 <= 2.5 * big
    ) {
      if (script && !smallIsRun) {
        // The line so far was the small text: adopt the full-size baseline.
        line.y = run.y;
      }
      const gap = run.x - line.x1;
      const space =
        gap > 0.12 * h && !line.text.endsWith(" ") && !text.startsWith(" ");
      line.text += (space ? " " : "") + text;
      line.x1 = Math.max(line.x1, run.x + run.w);
      line.h = Math.max(line.h, h);
      continue;
    }
    line = {
      pageIndex: page.pageIndex,
      text,
      x0: run.x,
      x1: run.x + run.w,
      y: run.y,
      h,
    };
    lines.push(line);
  }
  for (const l of lines) l.text = l.text.trim();
  return lines.filter((l) => l.text);
}

/** Running headers, footers and page numbers in the outer page margins. */
export function isMarginLine(line: Line, page: PageText): boolean {
  const words = line.text.split(/\s+/).length;
  const inMargin = line.y > page.height * 0.93 || line.y < page.height * 0.055;
  return (inMargin && words <= 14) || /^(page\s*)?\d{1,4}$/i.test(line.text);
}

const HEADING_NUMBER = /^((\d+(\.\d+)*\.?)|([IVX]+\.)|([A-Z]\.))\s+\S/;
const ENDS_SENTENCE = /[.:?!"”’)\]]$/;

function joinText(previous: string, next: string): string {
  // Rejoin words hyphenated across lines ("imple-" + "mentation").
  if (/[a-z]-$/.test(previous) && /^[a-z]/.test(next))
    return previous.slice(0, -1) + next;
  return `${previous} ${next}`;
}

export function segmentPages(pages: PageText[]): Block[] {
  const all: { line: Line; page: PageText }[] = [];
  for (const page of pages)
    for (const line of buildLines(page))
      if (!isMarginLine(line, page)) all.push({ line, page });
  const body =
    median(
      all.flatMap(({ line }) =>
        Array(Math.min(20, Math.ceil(line.text.length / 20))).fill(line.h),
      ),
    ) || 10;
  const blocks: Block[] = [];
  const counters = new Map<number, number>();
  type Building = Block & { lines: Line[]; right: number };
  let current: Building | undefined;
  const boundary = new Set<string>(); // blocks that start a page or column
  const finish = () => {
    if (!current) return;
    const { lines, right: _right, ...block } = current;
    void _right;
    const words = block.text.split(/\s+/).length;
    block.heading =
      block.size >= 0.97 &&
      lines.length <= 3 &&
      words <= 18 &&
      !ENDS_SENTENCE.test(block.text.replace(/\s*\d+$/, "")) &&
      (block.size >= 1.12 || HEADING_NUMBER.test(block.text));
    blocks.push(block);
    current = undefined;
  };
  for (let i = 0; i < all.length; i++) {
    const { line } = all[i];
    const prev = current?.lines[current.lines.length - 1];
    const pageChange = !!prev && prev.pageIndex !== line.pageIndex;
    let start = !current || !prev || pageChange;
    let columnStart = pageChange;
    if (!start && prev && current) {
      const sizeChange = Math.abs(line.h - prev.h) > 0.15 * body;
      const drop = prev.y - line.y; // positive when moving down the page
      const normalGap = 1.25 * Math.max(line.h, prev.h);
      const columnJump =
        drop < -0.5 * line.h || Math.abs(line.x0 - prev.x0) > 8 * body;
      const bigGap = drop > normalGap * 1.45;
      const indent =
        line.x0 - prev.x0 > 0.8 * line.h && line.x0 - prev.x0 < 5 * line.h;
      const shortEnding =
        current.lines.length > 1 &&
        prev.x1 < current.right - 2.5 * prev.h &&
        ENDS_SENTENCE.test(prev.text);
      const headingLike =
        current.heading || current.size >= 1.12 || line.h / body >= 1.12;
      columnStart = columnJump;
      start =
        sizeChange ||
        columnJump ||
        bigGap ||
        indent ||
        shortEnding ||
        (headingLike && Math.abs(line.h - prev.h) > 0.05 * body);
    }
    if (start) {
      finish();
      const n = (counters.get(line.pageIndex) ?? 0) + 1;
      counters.set(line.pageIndex, n);
      current = {
        id: `p${line.pageIndex + 1}.${n}`,
        pageIndex: line.pageIndex,
        text: line.text,
        rects: [],
        size: Math.round((line.h / body) * 100) / 100,
        heading: HEADING_NUMBER.test(line.text) && line.text.length < 120,
        lines: [],
        right: line.x1,
      };
      if (columnStart) boundary.add(current.id);
    } else if (current) {
      current.text = joinText(current.text, line.text);
    }
    if (!current) continue;
    current.lines.push(line);
    current.right = Math.max(current.right, line.x1);
    current.rects.push([
      round(line.x0),
      round(line.y - 0.22 * line.h),
      round(line.x1),
      round(line.y + 0.85 * line.h),
    ]);
  }
  finish();
  return markReferences(
    markFigures(
      joinContinuations(collapseTables(joinDropCaps(blocks)), boundary, body),
    ),
  );
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

function appendBlock(target: Block, source: Block, glue?: string): void {
  target.text =
    glue === undefined
      ? joinText(target.text, source.text)
      : target.text + glue + source.text;
  for (const part of blockParts(source)) {
    if (part.pageIndex === target.pageIndex) target.rects.push(...part.rects);
    else {
      const more = (target.more ??= []);
      const same = more.find((m) => m.pageIndex === part.pageIndex);
      if (same) same.rects.push(...part.rects);
      else more.push({ pageIndex: part.pageIndex, rects: [...part.rects] });
    }
  }
}

/** A large initial letter ("I" + "t was now…") joins the paragraph it opens. */
function joinDropCaps(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const cap = blocks[i];
    if (/^[A-Z]$/.test(cap.text) && cap.size >= 1.8) {
      const next = blocks
        .slice(i + 1, i + 4)
        .find((b) => b.pageIndex === cap.pageIndex && /^[a-z]/.test(b.text));
      if (next) {
        next.text = cap.text + next.text;
        next.rects.unshift(...cap.rects);
        continue;
      }
    }
    out.push(cap);
  }
  return out;
}

const isBodyText = (b: Block) =>
  !b.heading && b.size >= 0.94 && b.size <= 1.08 && !b.kind;

/** Rejoin paragraphs broken by a column or page break. Footnotes, running
 * heads and headings printed between the two halves are stepped over. */
function joinContinuations(
  blocks: Block[],
  boundary: Set<string>,
  _body: number,
): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    // Paragraphs never start in lowercase, so such a block continues an
    // earlier one even without a column break (e.g. after a figure).
    const lower = /^[a-z]/.test(block.text);
    if ((boundary.has(block.id) || lower) && isBodyText(block)) {
      let target: Block | undefined;
      let headingBetween = false;
      for (let j = out.length - 1, seen = 0; j >= 0 && seen < 30; j--, seen++) {
        const candidate = out[j];
        if (candidate.heading) headingBetween = true;
        if (isBodyText(candidate) && words(candidate.text) > 8) {
          target = candidate;
          break;
        }
      }
      // A lowercase start is unambiguous, even across a title block printed
      // between the halves; an unfinished sentence only joins when no
      // heading intervenes.
      const startsLower = /^[a-z([,;]/.test(block.text);
      const openEnded =
        !!target && !headingBetween && !ENDS_SENTENCE.test(target.text);
      if (
        target &&
        (startsLower || (openEnded && !HEADING_NUMBER.test(block.text)))
      ) {
        appendBlock(target, block);
        continue;
      }
    }
    out.push(block);
  }
  return out;
}

/** Runs of short, small-type fragments on one page are table cells (or
 * figure labels): keep them as one block instead of dozens. */
function collapseTables(blocks: Block[]): Block[] {
  const out: Block[] = [];
  const fragment = (b: Block) =>
    !b.heading && b.size < 0.95 && words(b.text) <= 7 && !b.kind;
  for (let i = 0; i < blocks.length; ) {
    let j = i;
    while (
      j < blocks.length &&
      fragment(blocks[j]) &&
      blocks[j].pageIndex === blocks[i].pageIndex
    )
      j++;
    if (j - i >= 4) {
      const table: Block = {
        ...blocks[i],
        rects: [...blocks[i].rects],
        kind: "table",
      };
      for (let k = i + 1; k < j; k++) appendBlock(table, blocks[k], " | ");
      out.push(table);
      i = j;
    } else out.push(blocks[i++]);
  }
  return out;
}

const CAPTION =
  /^(?:fig(?:ure)?s?\.?|table|chart|graph|diagram|exhibit|scheme|plate|box)\s*[A-Z]?\d+[a-z]?\s*[.:|—–-]/i;
const MATH = /[=±×÷√∑∏∫≤≥≈∝∞]|\b(?:log|ln|exp|lim)\b|[α-ωΑ-Ω]|\^/g;

/** Figure and table captions, and displayed formulas, so they can be
 * explained as figures, tables and equations rather than as prose. */
function markFigures(blocks: Block[]): Block[] {
  for (const block of blocks) {
    if (block.heading || block.kind) continue;
    const text = block.text;
    // "Table 1 presents…" in body type is prose; "Table 1. Demographics…" or
    // small-type "Fig. 1 TCCs…" is a caption.
    if (
      words(text) <= 120 &&
      (CAPTION.test(text) ||
        (block.size < 0.97 && /^(?:fig(?:ure)?\.?|table)\s*\d+\b/i.test(text)))
    )
      block.kind = "caption";
    else if (words(text) <= 40) {
      const symbols = (text.match(MATH) ?? []).length;
      const letters = (text.match(/[a-z]{3,}/gi) ?? []).length;
      if (symbols >= 2 && symbols >= letters / 3) block.kind = "formula";
    }
  }
  return blocks;
}

const REFERENCES_HEADING =
  /^(\d+\.?\s*)?(references?|bibliography|works cited|literature cited|reference list|sources)$/i;

/** Everything after a "References" heading is a bibliography entry, up to a
 * new large heading (an appendix, or the next chapter in a book). */
function markReferences(blocks: Block[]): Block[] {
  let inReferences = false;
  for (const block of blocks) {
    const label = block.text.replace(/\s+/g, " ").trim();
    if (REFERENCES_HEADING.test(label) && words(label) <= 4) {
      inReferences = true;
      block.heading = true;
      continue;
    }
    if (inReferences && block.heading && block.size >= 1.12)
      inReferences = false;
    if (inReferences) {
      block.kind = "reference";
      block.heading = false;
    }
  }
  return blocks;
}

const round = (n: number) => Math.round(n * 100) / 100;
