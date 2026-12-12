/**
 * Chapters of a book, for quizzing one chapter at a time. Pure: no DOM,
 * no imports, so it can be unit-tested directly.
 */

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
