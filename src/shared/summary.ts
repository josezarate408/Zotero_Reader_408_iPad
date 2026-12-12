/**
 * "What this chapter covers": a short refresher before a chapter's quiz.
 * Pure: the prompt and the parsing of the answer, unit-tested.
 */
export type ChapterSummary = {
  overview: string;
  points: string[];
  terms: { term: string; meaning: string }[];
};

export const SUMMARY_SYSTEM = [
  "You write a short refresher of a book chapter for a graduate student who is about to be quizzed on it.",
  "Use only the text you are given. Never add facts, numbers or names that are not in it.",
  "Write plainly, in the chapter's own terms, as if reminding the student what they read. No preamble, no 'This chapter…' openers in the points.",
  "When the student's highlights are given, make sure the ideas they marked are among the points.",
  'Answer with JSON only: {"overview":"2 or 3 sentences on what the chapter is about and its main argument","points":["4 to 7 key ideas in reading order, one sentence each"],"terms":[{"term":"a key term the chapter defines or relies on","meaning":"what it means here, one sentence"}]} with at most 6 terms.',
].join("\n");

/** At most this much of the chapter goes to the AI. */
const MAX_CHARS = 60000;

export function summaryPrompt(
  title: string,
  text: string,
  highlights: string[] = [],
): string {
  const marked = highlights.length
    ? `The student's highlights in this chapter (with what each color means to them):\n${highlights.join("\n")}\n\n`
    : "";
  const body =
    text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n[…]` : text;
  return `Document: ${title}\n\n${marked}Text:\n${body}`;
}

const clean = (v: unknown) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";

/** The AI's answer as a summary, or undefined when there is nothing in it. */
export function parseSummary(value: unknown): ChapterSummary | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  const overview = clean(v.overview);
  const points = (Array.isArray(v.points) ? v.points : [])
    .map(clean)
    .filter(Boolean)
    .slice(0, 8);
  const terms = (Array.isArray(v.terms) ? v.terms : [])
    .map((t) => ({
      term: clean((t as Record<string, unknown>)?.term),
      meaning: clean((t as Record<string, unknown>)?.meaning),
    }))
    .filter((t) => t.term && t.meaning)
    .slice(0, 6);
  if (!overview && !points.length) return undefined;
  return { overview, points, terms };
}
