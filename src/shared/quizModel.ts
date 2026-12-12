/**
 * "Quiz me": the pure part. The questions, the prompts sent to DeepSeek, the
 * check that a quoted passage really is in the paper, review spacing, and the
 * summary note. No imports, so unit tests can load it directly.
 */

/** At most this many questions: one for each main section. */
export const MAX_SECTIONS = 12;

export type PageText = { pageIndex: number; label: string; text: string };

export type QuizQuestion = {
  /** The section of the paper or chapter the question covers. */
  part: string;
  question: string;
  /** Answer options, in the order they are shown. */
  options: string[];
  /** Index of the right option. */
  correct: number;
  /** Why the right option is right, in the paper's terms. */
  explanation: string;
  /** For each option, one sentence on why it is right or wrong. */
  why: string[];
  quote: string;
  /** Where the quote was found in the paper; undefined when it was not. */
  pageIndex?: number;
  pageLabel?: string;
};

export type Rating = "forgot" | "hard" | "good";

export type QuizResult = QuizQuestion & {
  /** The option the user picked. */
  chosen: number;
  rating: Rating;
};

const MAX_PAPER_CHARS = 150000;

/**
 * The text, page by page, cut to a size the model can take. A long chapter
 * is trimmed evenly across its pages, not cut off at the end, so every
 * section still reaches the model.
 */
export function paperText(pages: PageText[]): string {
  const chunks = pages
    .map((page) => ({
      label: page.label,
      text: page.text.replace(/\s+/g, " ").trim(),
    }))
    .filter((page) => page.text);
  const total = chunks.reduce((sum, c) => sum + c.text.length + 12, 0);
  if (total > MAX_PAPER_CHARS) {
    // The share each page gets: short pages keep all their text, and what
    // they leave over goes to the longer ones.
    let budget = MAX_PAPER_CHARS - chunks.length * 12;
    const byLength = [...chunks].sort((a, b) => a.text.length - b.text.length);
    byLength.forEach((chunk, i) => {
      const share = Math.max(0, Math.floor(budget / (byLength.length - i)));
      if (chunk.text.length > share)
        chunk.text = `${chunk.text.slice(0, share)}…`;
      budget -= chunk.text.length;
    });
  }
  return chunks
    .map((c) => `[p. ${c.label}]\n${c.text}`)
    .join("\n\n")
    .slice(0, MAX_PAPER_CHARS);
}

export const QUESTION_SYSTEM = [
  "You write multiple-choice quizzes that help a graduate student remember a research paper or a book chapter, section by section.",
  "Use only the text you are given. Never invent numbers, names or results for the right answer.",
  "Write plainly and directly, in the document's own terms. No preamble.",
  'Answer with JSON only: {"sections":[{"section":"…","question":"…","options":["…","…","…","…"],"correct":0,"explanation":"…","why":["…","…","…","…"],"quote":"…"}]}.',
  `Write one question for each main section of the document, in reading order, so the quiz covers all of it. At most ${MAX_SECTIONS} questions.`,
  "section: the section's heading as printed (without its number), for example Introduction, Literature Review, Method, Results, Discussion, Conclusion, or a book chapter's own headings. When a list of headings found in the PDF is given, use those. When the text has no headings, split it into its main parts by topic and give each a short name.",
  "Use the top-level sections. If there are more than the limit, merge neighbouring short ones (name it like 'Results and Discussion'). If a section is very long and there is room, it may get a second question about its own subsection (name it 'Section: Subsection').",
  "Skip the title page, author notes, acknowledgments, funding, conflicts of interest, references, appendices and back matter. Include the Abstract only if the document has fewer than four other sections.",
  "question: one specific question about what that section says (name its topic; do not say 'this paper', 'this chapter' or 'this section').",
  "options: exactly 4 answer options, each under 30 words and of similar length and style. Exactly one is correct according to the text. The other three must be plausible to someone who skimmed it but clearly wrong according to the text: a wrong number, a wrong group, a wrong method, a result it did not find, or a claim it rejects. Never use 'all of the above' or 'none of the above'.",
  "correct: the index (0 to 3) of the correct option.",
  "explanation: why the correct option is right, 1 to 3 sentences, with the key numbers the text gives.",
  "why: for each option in order, one short sentence saying what the text actually says about it (for the correct one, why it is right).",
  "quote: one passage copied word for word from that section that supports the correct option, 10 to 50 words, without the [p. …] markers.",
  "When a list of sections to cover is given, write exactly one question for each of those sections, in that order, using those names, and none for any other section.",
].join("\n");

/** First step: the document's main sections, so questions can be written in
 * two smaller batches (one long reply can be cut off). */
export const SECTIONS_SYSTEM = [
  "You list the main sections of a research paper or book chapter, so a quiz can cover each one.",
  'Answer with JSON only: {"sections":["…","…"]}.',
  `Give the top-level sections in reading order, at most ${MAX_SECTIONS}, each named by its heading as printed (without its number). When a list of headings found in the PDF is given, use those names.`,
  "If there are more than the limit, merge neighbouring short ones (name it like 'Results and Discussion'). If the text has no headings, split it into its main parts by topic and give each a short name.",
  "Leave out the title page, author notes, acknowledgments, funding, conflicts of interest, references, appendices and back matter. Include the Abstract only if there are fewer than four other sections.",
].join("\n");

/** The section names from the first step. */
export function parseSectionList(data: Record<string, unknown>): string[] {
  const list = Array.isArray(data.sections) ? data.sections : [];
  const out: string[] = [];
  for (const raw of list) {
    const name = cleanText(
      typeof raw === "object" && raw ? (raw as { name?: unknown }).name : raw,
      120,
    ).replace(/^(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+/, "");
    if (name && !out.some((o) => o.toLowerCase() === name.toLowerCase()))
      out.push(name);
    if (out.length >= MAX_SECTIONS) break;
  }
  return out;
}

/** The sections split into two batches of questions (one when there are
 * only a few). */
export function sectionBatches(sections: string[]): string[][] {
  if (sections.length <= 4) return [sections];
  const half = Math.ceil(sections.length / 2);
  return [sections.slice(0, half), sections.slice(half)];
}

export function questionPrompt(
  title: string,
  text: string,
  headings: string[] = [],
  cover: string[] = [],
): string {
  const found = headings.length
    ? `Headings found in the PDF, in order:\n${headings.map((h) => `- ${h}`).join("\n")}\n\n`
    : "";
  const sections = cover.length
    ? `Sections to cover (one question each, in this order):\n${cover.map((h) => `- ${h}`).join("\n")}\n\n`
    : "";
  return `Document: ${title}\n\n${found}${sections}Text:\n${text}`;
}

/** Purple "Word I looked up" highlights get their own questions at the end. */
export const WORD_PART = "Words I looked up";
export const MAX_WORDS = 6;

export type QuizWord = {
  term: string;
  /** The definition saved on the highlight; empty when there is none yet. */
  definition: string;
};

/**
 * Up to MAX_WORDS words for this quiz, picked at random so that over several
 * quizzes every word comes up. Repeats (the same word highlighted twice) count once.
 */
export function pickWords(
  words: QuizWord[],
  random: () => number = Math.random,
): QuizWord[] {
  const seen = new Map<string, QuizWord>();
  for (const w of words) {
    const key = w.term.toLowerCase();
    const had = seen.get(key);
    if (!had || (!had.definition && w.definition)) seen.set(key, w);
  }
  const list = [...seen.values()];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, MAX_WORDS);
}

export const WORDS_SYSTEM = [
  "You write multiple-choice questions that help a graduate student remember the meaning of words they looked up while reading a research paper or book chapter.",
  "Write plainly, for a smart reader new to the field. No preamble.",
  'Answer with JSON only: {"sections":[{"section":"…","question":"…","options":["…","…","…","…"],"correct":0,"explanation":"…","why":["…","…","…","…"],"quote":"…"}]}.',
  "Write exactly one question for each word given, in the order given, and none for anything else.",
  "section: the word itself, as given.",
  "question: ask what the word means, naming it in quotes, for example: What does “endogeneity” mean? When the text uses it in a particular way, you may ask what it refers to in the text.",
  "options: exactly 4 short definitions, each under 25 words and of similar length and style. Exactly one is correct. When a saved definition is given, the correct option says the same thing in plain words. The other three must be plausible to someone unsure of the word (a related term's meaning, a common mix-up, the opposite) but clearly wrong. Never use 'all of the above' or 'none of the above'.",
  "correct: the index (0 to 3) of the correct option.",
  "explanation: the meaning in plain words, then how the text uses it, 1 to 3 sentences.",
  "why: for each option in order, one short sentence on why it is or is not what the word means.",
  "quote: one passage copied word for word from the text that uses the word, 10 to 50 words, without the [p. …] markers; empty if the word is not in the text.",
].join("\n");

export function wordsPrompt(
  title: string,
  text: string,
  words: QuizWord[],
): string {
  const list = words
    .map((w) =>
      w.definition
        ? `- ${w.term}\n  Saved definition: ${w.definition.replace(/\s+/g, " ")}`
        : `- ${w.term}`,
    )
    .join("\n");
  return `Document: ${title}\n\nWords to quiz (one question each, in this order):\n${list}\n\nText:\n${text}`;
}

const cleanText = (value: unknown, max: number) =>
  typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";

/** The questions from the model's JSON, one per section; a malformed one is left out. */
export function parseQuestions(data: Record<string, unknown>): QuizQuestion[] {
  const list = Array.isArray(data.sections)
    ? data.sections
    : Array.isArray(data.parts)
      ? data.parts
      : [];
  const out: QuizQuestion[] = [];
  for (const raw of list) {
    if (out.length >= MAX_SECTIONS) break;
    if (!raw || typeof raw !== "object") continue;
    const found = raw as Record<string, unknown>;
    const options = Array.isArray(found.options)
      ? found.options.map((o) => cleanText(o, 300))
      : [];
    const correct = Number(found.correct);
    const why = Array.isArray(found.why)
      ? found.why.map((w) => cleanText(w, 400))
      : [];
    const distinct = new Set(options.map((o) => o.toLowerCase())).size;
    const question = cleanText(found.question, 300);
    if (
      !question ||
      options.length < 3 ||
      options.length > 5 ||
      options.some((o) => !o) ||
      distinct !== options.length ||
      !Number.isInteger(correct) ||
      correct < 0 ||
      correct >= options.length
    )
      continue;
    out.push({
      part:
        (cleanText(found.section, 120) || cleanText(found.part, 120)).replace(
          /^(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+/,
          "",
        ) || `Part ${out.length + 1}`,
      question,
      options,
      correct,
      explanation: cleanText(found.explanation, 900),
      why: options.map((_, i) => why[i] ?? ""),
      quote: cleanText(found.quote, 600).replace(/^["“]|["”]$/g, ""),
    });
  }
  return out;
}

/**
 * Shuffles a question's options (the model tends to put the right one
 * first), keeping the right answer and the reasons in step.
 */
export function shuffleOptions(
  q: QuizQuestion,
  random: () => number = Math.random,
): QuizQuestion {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    ...q,
    options: order.map((i) => q.options[i]),
    why: order.map((i) => q.why[i] ?? ""),
    correct: order.indexOf(q.correct),
  };
}

/** The rating a pick earns: wrong is "forgot"; right but guessed is "hard". */
export function ratingFor(right: boolean, guessed = false): Rating {
  return !right ? "forgot" : guessed ? "hard" : "good";
}

export const LETTERS = ["A", "B", "C", "D", "E"];

/** Text folded for comparison: case, quotes, dashes, hyphenation, spacing. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/([a-z])- ([a-z])/g, "$1$2")
    .replace(/[^a-z0-9%.,;:'"()=<>+-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The page a quote is on, or undefined when it is not in the paper. */
export function findQuote(
  quote: string,
  pages: PageText[],
): PageText | undefined {
  const wanted = fold(quote);
  if (wanted.split(" ").length < 4) return;
  const folded = pages.map((page) => ({ page, text: fold(page.text) }));
  const exact = folded.find((p) => p.text.includes(wanted));
  if (exact) return exact.page;
  // A quote that runs onto the next page.
  for (let i = 0; i + 1 < folded.length; i++)
    if (`${folded[i].text} ${folded[i + 1].text}`.includes(wanted))
      return folded[i].page;
  // Allow small slips at either end: the middle 70% must match exactly.
  const words = wanted.split(" ");
  if (words.length >= 12) {
    const cut = Math.floor(words.length * 0.15);
    const middle = words.slice(cut, words.length - cut).join(" ");
    return folded.find((p) => p.text.includes(middle))?.page;
  }
  return;
}

/** Keeps only quotes that are really in the paper, and where they are. */
export function verifyQuestions(
  questions: QuizQuestion[],
  pages: PageText[],
): QuizQuestion[] {
  return questions.map((q) => {
    const page = q.quote ? findQuote(q.quote, pages) : undefined;
    return page
      ? { ...q, pageIndex: page.pageIndex, pageLabel: page.label }
      : { ...q, quote: "", pageIndex: undefined, pageLabel: undefined };
  });
}

/** Days until the next quiz on this paper, from the hardest question this time. */
export function nextInterval(ratings: Rating[], lastDays = 0): number {
  if (!ratings.length || ratings.includes("forgot")) return 1;
  if (ratings.includes("hard")) return Math.max(2, Math.round(lastDays * 1.5));
  return Math.max(3, Math.round(lastDays * 2.5));
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

/** yyyy-mm-dd in local time. */
export function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The spacing state kept in the summary note's quiz link. */
export function readSchedule(
  html: string,
): { due?: string; interval: number } | undefined {
  const match = /zotero:\/\/zr408\/quiz\/[^"?]*\?([^"]*)"/.exec(html);
  if (!match) return;
  const params = new Map(
    match[1]
      .replace(/&amp;/g, "&")
      .split("&")
      .map((pair) => pair.split("=") as [string, string]),
  );
  const interval = Number(params.get("interval"));
  const due = params.get("due");
  return {
    due: due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : undefined,
    interval: Number.isFinite(interval) && interval > 0 ? interval : 0,
  };
}

const esc = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** The "Quiz summary" note: right answers and mine, ready for review. */
export function summaryHTML(options: {
  title: string;
  cite: string;
  libraryID: number;
  attachmentKey: string;
  results: QuizResult[];
  today: string;
  due: string;
  interval: number;
}): string {
  const link = `zotero://zr408/quiz/${options.libraryID}/${options.attachmentKey}?due=${options.due}&amp;interval=${options.interval}`;
  const out = [
    `<h1>Quiz summary: ${esc(options.title)}</h1>`,
    `<p><a href="${link}">🧠 Quiz me again</a> · last quiz ${esc(options.today)} · next review ${esc(options.due)}</p>`,
  ];
  let heading = "";
  for (const r of options.results) {
    if (r.part !== heading) out.push(`<h2>${esc(r.part)}</h2>`);
    heading = r.part;
    out.push(`<p><strong>${esc(r.question)}</strong></p>`);
    out.push(`<p>✓ ${LETTERS[r.correct]}. ${esc(r.options[r.correct])}</p>`);
    if (r.explanation) out.push(`<p>${esc(r.explanation)}</p>`);
    if (r.quote)
      out.push(
        `<blockquote><p>“${esc(r.quote)}” ${esc(options.cite ? `(${options.cite}, p. ${r.pageLabel})` : `(p. ${r.pageLabel})`)}</p></blockquote>`,
      );
    if (r.chosen === r.correct)
      out.push(
        `<p>My answer: right${r.rating === "hard" ? " (I guessed)" : ""}</p>`,
      );
    else
      out.push(
        `<p>My answer: ✗ ${LETTERS[r.chosen] ?? "?"}. ${esc(r.options[r.chosen] ?? "")}${r.why[r.chosen] ? ` (${esc(r.why[r.chosen])})` : ""}</p>`,
      );
  }
  return `<div data-schema-version="10">${out.join("\n")}</div>`;
}

/**
 * Page texts from Zotero's full-text extraction (pages separated by form
 * feeds), with the bibliography left out. Used when the PDF is not open.
 */
export function splitPages(text: string, labelFor: (i: number) => string) {
  const pages: PageText[] = text.split("\f").map((page, pageIndex) => ({
    pageIndex,
    label: labelFor(pageIndex),
    text: page.replace(/\s+/g, " ").trim(),
  }));
  // Drop everything from a "References" heading in the last half onward.
  const start = Math.floor(pages.length / 2);
  for (let i = start; i < pages.length; i++) {
    const match =
      /(?:^|\n)\s*(?:\d+\.?\s*)?(references|bibliography|works cited|literature cited|reference list)\s*\n/i.exec(
        text.split("\f")[i] ?? "",
      );
    if (!match) continue;
    const raw = text.split("\f")[i];
    pages[i] = {
      ...pages[i],
      text: raw.slice(0, match.index).replace(/\s+/g, " ").trim(),
    };
    return pages.slice(0, i + 1);
  }
  return pages;
}

/**
 * The printed page number for a page index, from the annotations' own page
 * labels: most journals number pages with a fixed offset (index 0 = p. 42).
 */
export function pageLabeler(
  known: { pageIndex: number; label: string }[],
): (pageIndex: number) => string {
  const offsets = new Map<number, number>();
  for (const { pageIndex, label } of known)
    if (/^\d+$/.test(label)) {
      const offset = Number(label) - pageIndex;
      offsets.set(offset, (offsets.get(offset) ?? 0) + 1);
    }
  let best = 1,
    votes = 0;
  for (const [offset, count] of offsets)
    if (count > votes) [best, votes] = [offset, count];
  const exact = new Map(known.map((k) => [k.pageIndex, k.label]));
  return (pageIndex) => exact.get(pageIndex) ?? String(pageIndex + best);
}
