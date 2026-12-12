/**
 * Chapters of a book, for quizzing one chapter at a time. Pure: no DOM,
 * so it can be unit-tested directly.
 */
import type { PageText } from "./segmenter";

export type ChapterHeading = {
  title: string;
  depth: number;
  pageIndex: number;
};
export type Chapter = {
  title: string;
  /** First and last page index, inclusive. */
  start: number;
  end: number;
};

/** A PDF this long is treated as a book: quizzed a chapter at a time. */
export const BOOK_PAGES = 40;
/** Without an outline, a book is split into parts of about this many pages. */
export const PART_PAGES = 20;

const FRONT_OR_BACK =
  /^(cover|title( page)?|half title|copyright|contents|table of contents|dedication|index|about the authors?|also by .*)$/i;

export function isBook(numPages: number): boolean {
  return numPages >= BOOK_PAGES;
}

/**
 * The book's chapters from its headings: the shallowest outline level that
 * splits the book into at least three parts of reasonable length (so "Part
 * I / Part II" gives way to the chapters inside them). Without usable
 * headings, the book is cut into parts of about PART_PAGES pages.
 */
export function chaptersFrom(
  headings: ChapterHeading[],
  numPages: number,
): Chapter[] {
  const usable = headings.filter(
    (h) =>
      h.pageIndex >= 0 &&
      h.pageIndex < numPages &&
      !FRONT_OR_BACK.test(h.title.trim()),
  );
  const depths = [...new Set(usable.map((h) => h.depth))].sort((a, b) => a - b);
  let best: Chapter[] = [];
  for (const depth of depths) {
    const chapters = spans(
      usable.filter((h) => h.depth <= depth),
      numPages,
    );
    if (chapters.length < 3) continue;
    best = chapters;
    const longest = Math.max(...chapters.map((c) => c.end - c.start + 1));
    if (longest <= 80) break;
  }
  // Chapters of a page or two are really sections found in the text: fall
  // back to parts of about PART_PAGES pages, named by what they start with.
  const lengths = best.map((c) => c.end - c.start + 1).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)] ?? 0;
  if (best.length >= 3 && median >= 6) return best;
  return partsNamed(usable, numPages);
}

/** True when chaptersFrom found real chapters, not page parts. */
export function hasChapters(chapters: Chapter[]): boolean {
  return !chapters.every((c) => /^Pages \d/.test(c.title));
}

function partsNamed(usable: ChapterHeading[], numPages: number): Chapter[] {
  return pagesInParts(numPages).map((part) => {
    const inside = usable
      .filter((h) => h.pageIndex >= part.start && h.pageIndex <= part.end)
      .sort((a, b) => a.pageIndex - b.pageIndex)[0];
    return inside
      ? {
          ...part,
          title: `${part.title} · ${inside.title.replace(/\s+/g, " ").trim()}`,
        }
      : part;
  });
}

/** Headings in page order turned into page ranges, one per new page. */
function spans(headings: ChapterHeading[], numPages: number): Chapter[] {
  const sorted = [...headings].sort((a, b) => a.pageIndex - b.pageIndex);
  const starts: ChapterHeading[] = [];
  for (const h of sorted)
    if (!starts.length || h.pageIndex > starts[starts.length - 1].pageIndex)
      starts.push(h);
  return starts.map((h, i) => ({
    title: h.title.replace(/\s+/g, " ").trim(),
    start: h.pageIndex,
    end: i + 1 < starts.length ? starts[i + 1].pageIndex - 1 : numPages - 1,
  }));
}

export function pagesInParts(numPages: number): Chapter[] {
  const parts = Math.max(1, Math.round(numPages / PART_PAGES));
  const size = Math.ceil(numPages / parts);
  return Array.from({ length: parts }, (_, i) => {
    const start = i * size;
    const end = Math.min(numPages, start + size) - 1;
    return { title: `Pages ${start + 1}–${end + 1}`, start, end };
  }).filter((c) => c.start <= c.end);
}

/** The chapter that holds a page. */
export function chapterAt(chapters: Chapter[], pageIndex: number) {
  return chapters.find((c) => pageIndex >= c.start && pageIndex <= c.end);
}

const NUMBER_WORDS =
  "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty";
/** "Chapter 3", "CHAPTER THREE", "Ch. 3", "Part II" at the start of a line. */
const CHAPTER_LINE = new RegExp(
  `^(chapter|ch\\.)\\s*(\\d{1,2}|[ivxlc]{1,6}|${NUMBER_WORDS})\\b`,
  "i",
);
const BARE_NUMBER = /^(\d{1,2}|[IVXLC]{1,6})$/;

type PageLine = { text: string; y: number; size: number };

/** A page's text grouped into lines, top first. */
function linesOf(page: PageText): PageLine[] {
  const runs = page.runs
    .filter((r) => r.str.trim())
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { runs: typeof runs; y: number; size: number }[] = [];
  for (const r of runs) {
    const line = lines.find(
      (l) => Math.abs(l.y - r.y) < Math.max(2, 0.5 * Math.min(l.size, r.h)),
    );
    if (line) {
      line.runs.push(r);
      line.size = Math.max(line.size, r.h);
    } else lines.push({ runs: [r], y: r.y, size: r.h });
  }
  return lines
    .map((l) => {
      const sorted = l.runs.sort((a, b) => a.x - b.x);
      let text = "";
      let end = -Infinity;
      for (const r of sorted) {
        const gap = r.x - end;
        text +=
          text && gap > 0.15 * r.h && !/\s$/.test(text) && !/^\s/.test(r.str)
            ? ` ${r.str}`
            : r.str;
        end = r.x + r.w;
      }
      return { text: text.replace(/\s+/g, " ").trim(), y: l.y, size: l.size };
    })
    .filter((l) => l.text)
    .sort((a, b) => b.y - a.y);
}

/** The font size most of the book's text is set in. */
function bodySize(pages: PageText[]): number {
  const counts = new Map<number, number>();
  for (const p of pages)
    for (const r of p.runs) {
      const k = Math.round(r.h * 2) / 2;
      counts.set(k, (counts.get(k) ?? 0) + r.str.length);
    }
  let best = 10;
  let most = 0;
  for (const [k, n] of counts)
    if (n > most && k > 0) {
      best = k;
      most = n;
    }
  return best;
}

/**
 * Chapter openings found by reading every page of a book without a usable
 * table of contents: a page whose top says "Chapter 3" (or a lone chapter
 * number in large type), or whose top has a title in much larger type than
 * the text. Titles printed on many pages (running heads) are ignored.
 */
export function chapterStarts(pages: PageText[]): ChapterHeading[] {
  const body = bodySize(pages);
  type Found = {
    pageIndex: number;
    title: string;
    size: number;
    named: boolean;
  };
  const found: Found[] = [];
  for (const page of pages) {
    const lines = linesOf(page);
    if (!lines.length) continue;
    // The top part of the page: the upper 45%, where chapters open.
    const top = lines.filter((l) => l.y >= page.height * 0.55).slice(0, 8);
    const named = top.findIndex(
      (l) =>
        (CHAPTER_LINE.test(l.text) && l.text.length <= 90) ||
        (BARE_NUMBER.test(l.text) && l.size >= body * 1.8),
    );
    const big = top.filter(
      (l) => l.size >= body * 1.45 && /[A-Za-z]{3}/.test(l.text),
    );
    if (named < 0 && !big.length) continue;
    // Title: the large lines next to the chapter number, else the largest.
    const largest = Math.max(...big.map((l) => l.size), 0);
    const titleLines = big.filter(
      (l) => l.size >= largest * 0.85 && !CHAPTER_LINE.test(l.text),
    );
    let title = titleLines
      .map((l) => l.text)
      .join(" ")
      .slice(0, 100);
    if (named >= 0) {
      const label = top[named].text;
      const rest = label.replace(CHAPTER_LINE, "").replace(/^[\s.:—–-]+/, "");
      const number = BARE_NUMBER.test(label)
        ? `Chapter ${label}`
        : label.slice(0, label.length - rest.length).trim();
      title = [number, rest || title].filter(Boolean).join(": ");
    }
    if (!title) continue;
    found.push({
      pageIndex: page.pageIndex,
      title,
      size: named >= 0 ? Infinity : largest,
      named: named >= 0,
    });
  }
  // Running heads repeat on many pages: drop titles seen on 3 or more.
  const key = (t: string) =>
    t
      .toLowerCase()
      .replace(/^\s*\d{2,}\b|\b\d{2,}\s*$/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const count = new Map<string, number>();
  for (const f of found)
    count.set(key(f.title), (count.get(key(f.title)) ?? 0) + 1);
  let starts = found.filter((f) => (count.get(key(f.title)) ?? 0) < 3);
  // A book that labels its chapters "Chapter N" is split only at those.
  const named = starts.filter((f) => f.named);
  if (named.length >= 3) starts = named;
  else {
    // Otherwise take title sizes from the largest down, as long as they
    // open few enough pages to be chapters (6 pages or more each, on
    // average); stop once there are enough chapters.
    const all = starts;
    const sizes = [...new Set(all.map((f) => f.size))].sort((a, b) => b - a);
    starts = [];
    for (const size of sizes) {
      const kept = all.filter((f) => f.size >= size * 0.97);
      if (kept.length > pages.length / 6) break;
      starts = kept;
      if (kept.length >= 8) break;
    }
  }
  return starts.map((f) => ({
    title: f.title,
    depth: 0,
    pageIndex: f.pageIndex,
  }));
}
