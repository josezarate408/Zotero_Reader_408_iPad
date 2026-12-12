/**
 * "Word I looked up": a purple highlight on a word or short phrase gets a
 * plain definition from DeepSeek, saved as the highlight's comment. The pure
 * part: prompt, reply check and comment text. No imports, so unit tests can
 * load it directly.
 */

/** The purple in Zotero's highlight palette. */
export const WORD_COLOR = "#a28ae5";

/** Longest selection that still counts as a word or phrase to define. */
export const MAX_TERM_WORDS = 10;

export type Definition = {
  /** One everyday sentence: what the word means in general. */
  plain: string;
  /** One or two sentences: how this text uses it. */
  inPaper: string;
};

const clean = (value: unknown, max: number) =>
  typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";

/** The highlighted text, tidied: no surrounding punctuation or hyphenation. */
export function termOf(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/([a-z])- ([a-z])/g, "$1$2")
    .trim()
    .replace(/^[\s"'“”‘’([{,.;:]+|[\s"'“”‘’)\]},.;:]+$/g, "");
}

/** Whether a purple highlight is short enough to be a word to define. */
export function isTerm(text: string): boolean {
  const term = termOf(text);
  if (!term || term.length > 120) return false;
  return term.split(" ").length <= MAX_TERM_WORDS;
}

export const DEFINE_SYSTEM = [
  "You define a word or short phrase that a graduate student highlighted while reading an academic text.",
  "Write plainly, for a smart reader new to the field. No preamble, and never open with 'In this paper', 'This term', 'The authors' or 'Here'.",
  'Answer with JSON only: {"plain":"…","inPaper":"…"}.',
  "plain: one short everyday sentence saying what the word or phrase means in general, under 25 words. Do not repeat the word itself as the first words.",
  "inPaper: one or two short sentences on what it refers to in this text, using the paragraph given (who or what it is about, and any number or example the text gives). If the text defines it, say so in its own terms. Under 45 words.",
  "For an abbreviation, give what it stands for first, then the meaning.",
  "If the paragraph does not show how it is used, base inPaper on the document's topic and keep it general.",
].join("\n");

export function definePrompt(options: {
  term: string;
  paragraph: string;
  title: string;
}): string {
  return [
    `Document: ${options.title || "(untitled)"}`,
    `Highlighted: ${options.term}`,
    `Paragraph:\n${options.paragraph || "(not available)"}`,
  ].join("\n\n");
}

/** The definition from the model's JSON, or an error when it is empty. */
export function validateDefinition(raw: Record<string, unknown>): Definition {
  const plain = clean(raw.plain ?? raw.definition, 400);
  const inPaper = clean(raw.inPaper ?? raw.in_paper ?? raw.context, 600);
  if (!plain)
    throw new Error("The AI returned an empty definition. Try again.");
  return { plain, inPaper };
}

/** The comment saved on the highlight; the notes read it back. */
export function definitionComment(definition: Definition): string {
  return definition.inPaper
    ? `${definition.plain}\nIn this paper: ${definition.inPaper}`
    : definition.plain;
}

/** The sentence or two around the term on its page, for context. */
export function paragraphAround(pageText: string, term: string): string {
  const text = pageText.replace(/\s+/g, " ").trim();
  if (!text) return "";
  const at = text.toLowerCase().indexOf(term.toLowerCase());
  const centre = at < 0 ? 0 : at;
  const start = Math.max(0, centre - 700);
  return text.slice(start, Math.min(text.length, centre + term.length + 700));
}
