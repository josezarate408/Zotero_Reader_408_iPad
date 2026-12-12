/** Validators and text filters for Annotator's inline explanations. Model
 * output is treated as untrusted data: every field is checked, bounded and
 * rendered as text, never as HTML. */
export type VisualNode = { label: string; description: string; role: string };
export type Visual =
  | { type: "flow"; title: string; subtitle: string; nodes: VisualNode[] }
  | {
      type: "concept_map";
      title: string;
      subtitle: string;
      center: VisualNode;
      nodes: (VisualNode & { relation: string })[];
    }
  | { type: "framework"; title: string; subtitle: string; layers: VisualNode[] }
  | {
      type: "timeline";
      title: string;
      subtitle: string;
      events: { when: string; label: string; description: string }[];
    }
  | {
      type: "bar_chart";
      title: string;
      subtitle: string;
      unit: string;
      source: "reported" | "illustrative";
      bars: { label: string; value: number }[];
    }
  | {
      type: "math";
      title: string;
      subtitle: string;
      steps: { expression: string; explanation: string }[];
      result: string;
    };

const text = (value: unknown, max = 600): string =>
  typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";
const list = (value: unknown, max: number): unknown[] =>
  Array.isArray(value) ? value.slice(0, max) : [];

export const VISUAL_SCHEMA = `Visual JSON (or null):
{"type":"flow","title":"...","subtitle":"Select a box to see its role in the study.","nodes":[{"label":"...","description":"...","role":"..."}]}
{"type":"concept_map","title":"...","subtitle":"...","center":{"label":"...","description":"...","role":"..."},"nodes":[{"label":"...","description":"...","role":"...","relation":"..."}]}
{"type":"framework","title":"...","subtitle":"...","layers":[{"label":"...","description":"...","role":"..."}]}
{"type":"timeline","title":"...","subtitle":"...","events":[{"when":"...","label":"...","description":"..."}]}
{"type":"bar_chart","title":"...","subtitle":"...","unit":"%","source":"reported","bars":[{"label":"...","value":12.5}]}
{"type":"math","title":"...","subtitle":"...","steps":[{"expression":"...","explanation":"..."}],"result":"..."}`;

function node(value: unknown): VisualNode | null {
  const n = (value ?? {}) as Record<string, unknown>;
  const label = text(n.label, 80);
  return label
    ? { label, description: text(n.description, 240), role: text(n.role, 400) }
    : null;
}

export function validateVisual(raw: unknown): Visual | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const head = { title: text(v.title, 160), subtitle: text(v.subtitle, 200) };
  switch (v.type) {
    case "flow": {
      const nodes = list(v.nodes, 6)
        .map(node)
        .filter((n) => !!n);
      return nodes.length >= 2 ? { type: "flow", ...head, nodes } : null;
    }
    case "concept_map": {
      const center = node(v.center);
      const nodes = list(v.nodes, 6)
        .map((n) => {
          const base = node(n);
          return base
            ? {
                ...base,
                relation: text((n as Record<string, unknown>).relation, 60),
              }
            : null;
        })
        .filter((n) => !!n);
      return center && nodes.length >= 2
        ? { type: "concept_map", ...head, center, nodes }
        : null;
    }
    case "framework": {
      const layers = list(v.layers, 6)
        .map(node)
        .filter((n) => !!n);
      return layers.length >= 2 ? { type: "framework", ...head, layers } : null;
    }
    case "timeline": {
      const events = list(v.events, 8)
        .map((e) => {
          const r = (e ?? {}) as Record<string, unknown>;
          const label = text(r.label, 100);
          return label
            ? {
                when: text(r.when, 40),
                label,
                description: text(r.description, 240),
              }
            : null;
        })
        .filter((e) => !!e);
      return events.length >= 2 ? { type: "timeline", ...head, events } : null;
    }
    case "bar_chart": {
      const bars = list(v.bars, 8)
        .map((b) => {
          const r = (b ?? {}) as Record<string, unknown>;
          const value = typeof r.value === "number" ? r.value : Number(r.value);
          const label = text(r.label, 60);
          return label && Number.isFinite(value) && Math.abs(value) < 1e12
            ? { label, value }
            : null;
        })
        .filter((b) => !!b);
      return bars.length >= 2
        ? {
            type: "bar_chart",
            ...head,
            unit: text(v.unit, 20),
            source: v.source === "reported" ? "reported" : "illustrative",
            bars,
          }
        : null;
    }
    case "math": {
      const steps = list(v.steps, 6)
        .map((s) => {
          const r = (s ?? {}) as Record<string, unknown>;
          const expression = text(r.expression, 160);
          return expression
            ? { expression, explanation: text(r.explanation, 300) }
            : null;
        })
        .filter((s) => !!s);
      return steps.length
        ? { type: "math", ...head, steps, result: text(v.result, 200) }
        : null;
    }
    default:
      return null;
  }
}

/** Normalize text for quote matching: ligatures, quotes, dashes, spacing. */
const META_SENTENCE =
  /^(?:(?:the|our|my) (?:purpose|goal|aim|focus|objective) (?:of|for) (?:this|today'?s|the) (?:lesson|step|section|explanation|passage|paragraph|session|discussion)\b|(?:so,? )?today,? (?:we|you|i)\b|in (?:this|today'?s) (?:lesson|step|explanation|session),? (?:we|you|i)\b|this (?:lesson|step|explanation|session) (?:will|is going to|aims|covers|focuses|explores|is about)\b|(?:now,? |so,? |first,? |next,? )?let'?s\b|(?:now,? |next,? )?we(?:'ll| will| are going to| shall) (?:now |next |then )?(?:learn|explore|look|discuss|examine|turn|consider|see|dive|move|focus|break|unpack|go)\b|(?:now |next,? )?(?:we|you|i) turn (?:now )?to\b|welcome\b|(?:this|the) (?:paragraph|passage|section|excerpt|text|article|paper|chapter|essay) (?:is|was) (?:about|concerned with|focused on|centered on)\b|(?:in|to) (?:summary|sum up|conclude),? (?:this|in this) (?:lesson|step|section|explanation)\b|in this (?:lesson|step|explanation),? we (?:saw|learned|covered|explored)\b|it is (?:important|essential|crucial|helpful|useful) (?:to|that (?:we|you)) (?:understand|note|know|remember|recognize)\b(?=[^.!?]{0,25}[.!?:]))[^.!?]*[.!?]?/i;

/** "In this paragraph, …", "Here, …", "Now, …": a framing clause before the content. */
const META_LEAD =
  /^(?:(?:in|within|throughout) (?:this|the following|the next) (?:paragraph|passage|section|part|step|excerpt|article|paper|chapter|essay|text)|here|now|next|first of all|to begin(?: with)?|to start(?: with)?)\s*,\s*/i;

/** "This passage discusses X" → "The authors discuss X" / "Paris discusses X". */
const META_SUBJECT =
  /^(?:this|the) (?:paragraph|passage|section|excerpt|part|text|article|paper|chapter|essay|piece|reading|work|manuscript|commentary|review)(?: of the (?:article|paper|study|chapter))? (?:then |also |further |first |now )?(discusses|explains|introduces|describes|presents|outlines|explores|examines|addresses|highlights|argues|shows|reports|notes|focuses on|emphasizes|emphasises|considers|defines|proposes|suggests|summarizes|summarises|reviews|establishes|details)\b/i;
const PLURAL: Record<string, string> = {
  discusses: "discuss",
  focuses: "focus",
  emphasizes: "emphasize",
  emphasises: "emphasise",
  summarizes: "summarize",
  summarises: "summarise",
  addresses: "address",
};

/** Who the explanation names instead of "this article": "Paris",
 * "Garcini and colleagues", or "the authors". */
export type Authors = { name: string; plural: boolean };
export const THE_AUTHORS: Authors = { name: "the authors", plural: true };

export function authorsFromCreators(
  creators: { lastName?: string; name?: string; creatorType?: string }[],
): Authors {
  const people = creators.filter(
    (c) => !c.creatorType || c.creatorType === "author",
  );
  const last = (c: (typeof people)[number]) =>
    String(c.lastName || c.name || "").trim();
  const names = people.map(last).filter(Boolean);
  if (names.length === 1) return { name: names[0], plural: false };
  if (names.length === 2)
    return { name: `${names[0]} and ${names[1]}`, plural: true };
  if (names.length > 2)
    return { name: `${names[0]} and colleagues`, plural: true };
  return THE_AUTHORS;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const TEXT_UNIT =
  "(?:this|that|each|the(?: (?:first|second|third|fourth|fifth|next|following|final|last|opening|closing|previous|preceding|present|current))?) (?:passage|paragraph|section|excerpt|text|article|paper|chapter|part|sentence|step|study's introduction|abstract|title|introduction)";
/** "This passage sets up…", "The second paragraph links…": narration about the text. */
const TEXT_NARRATION = new RegExp(
  `^${TEXT_UNIT}\\b(?: (?:then|also|now|next|further|first))? (?:sets? up|links?|connects?|moves?|turns?|shifts?|begins?|opens?|closes?|ends?|transitions?|builds?|bridges|frames?|lays? out|continues|picks? up|wraps? up|returns?|serves|provides? an overview|gives? an overview|is (?:about|where|when|the|a|an|structured|organized|organised|divided|written|formatted|laid out|typical|common)|was (?:about|where)|follows|consists|uses (?:the |a )?(?:standard|structured|common|typical))\\b`,
  "i",
);

function subjects(authors: Authors): string {
  const name = escape(authors.name);
  return `(?:the authors?|they|he|she|${name}|${name.replace(/ and colleagues$/, "")}(?: et al\\.?| and colleagues))`;
}

/** Remove narration about the text and the authors' moves; return "" to drop. */
function rewriteSentence(sentence: string, authors: Authors): string {
  let result = sentence.replace(META_LEAD, "").trim();
  const who = subjects(authors);
  if (TEXT_NARRATION.test(result)) return "";
  // "They cite a long line of scholarship (…) for this claim, and note that X" → "X"
  const citing = new RegExp(
    `^${who} (?:then |also |further |first )?(?:cites?|references?|draws? on|points? to|relies? on|invokes?|lists?|mentions?)\\b[^.]*?\\b(?:scholarship|studies|research|literature|work|scholars|sources|citations|evidence|authors)\\b`,
    "i",
  );
  if (citing.test(result)) {
    const rest = result.match(
      /,? and (?:they |the authors )?(?:notes?|argues?|shows?|adds?|observes?|explains?|points? out|stresses?|emphasizes?) that (.+)$/i,
    );
    if (!rest) return "";
    result = rest[1];
  }
  // "The Background identifies the problem: X", "The Purpose states that X",
  // "The Results show that X": narration of an article section → "X".
  const section =
    /^the (?:background|purpose|aims?|objectives?|methods?|results?|findings|conclusions?|discussion|introduction|abstract|title|limitations?|implications)(?: section)? (?:then |also |first )?(?:identifies|states|explains|describes|reports|says|notes|shows|presents|outlines|summari[sz]es|concludes|sets out|lays out|indicates|establishes|explains|argues|highlights|frames|introduces|gives|offers|provides)\b(?: that)?\s*/i;
  if (section.test(result)) {
    const colon = result.indexOf(":");
    result =
      colon > 0 && colon < 80
        ? result.slice(colon + 1).trim()
        : result.replace(section, "").trim();
    if (!result || result.split(/\s+/).length < 4) return "";
  }
  // "The authors then give concrete mechanisms…": a signpost with no content.
  const signpost = new RegExp(
    `^${who} (?:then |next |now |also |first |finally |go on to )?(?:gives?|offers?|provides?|presents?|describes?|outlines?|lists?|introduces?|turns? to|moves? (?:on )?to|shifts? to|identif(?:y|ies)|walks? through)\\b`,
    "i",
  );
  if (
    signpost.test(result) &&
    !result.includes(":") &&
    result.split(/\s+/).length <= 16
  )
    return "";
  // "They argue that X" / "According to the authors, X" → "X"
  result = result
    .replace(
      new RegExp(
        `^${who} (?:also |further |first |then )?(?:argues?|notes?|explains?|emphasi[sz]e?s?|points? out|observes?|contends?|stress(?:es)?|states?|maintains?|asserts?|makes? the case|remind(?:s)? (?:readers|us)|clarif(?:y|ies)|underscores?|highlights?|recogni[sz]e?s?|acknowledges?|add|adds) that `,
        "i",
      ),
      "",
    )
    .replace(new RegExp(`^according to ${who},\\s*`, "i"), "")
    // "The authors—Whitwer, Wilson…, affiliated with…—set out to…": drop the
    // bibliographic aside.
    .replace(/^(the authors?)\s*[—–]\s*[^—–]{3,200}[—–]\s*/i, "$1 ")
    .replace(
      /^the (?:point|idea|key point|upshot|takeaway) (?:here )?is(?: simply)? that /i,
      "",
    )
    // "One is the perception that…" left behind by a dropped signpost.
    .replace(
      /^one(?: of (?:these|them))? is (?=the |a |an )/i,
      "One factor is ",
    );
  result = result.replace(META_SUBJECT, (_m, verb: string) => {
    const [word, ...rest] = verb.toLowerCase().split(" ");
    const form = authors.plural
      ? (PLURAL[word] ?? word.replace(/s$/, ""))
      : word;
    return [authors.name, form, ...rest].join(" ");
  });
  // "This article argues that X" became "Paris argues that X": keep only X.
  result = result.replace(
    new RegExp(
      `^${who} (?:argues?|shows?|suggests?|notes?|emphasi[sz]es?|highlights?) that `,
      "i",
    ),
    "",
  );
  return result.charAt(0).toUpperCase() + result.slice(1);
}

/** Remove talk about the lesson ("Today we are learning…"), narration about
 * the text ("This passage sets up…", "They cite…") and "the authors argue
 * that" framing, so the explanation reads like a clear account of the ideas. */
export function withoutAnnouncements(
  paragraph: string,
  authors: Authors = THE_AUTHORS,
): string {
  const sentences = paragraph
    .trim()
    .split(/(?<=[.!?])\s+(?=["“'‘(]?[A-Z])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !META_SENTENCE.test(sentence))
    .map((sentence) => rewriteSentence(sentence, authors))
    .filter(Boolean);
  return sentences.join(" ").trim();
}

/** Keep only the first `max` sentences, so a long answer is trimmed rather
 * than shown in full. */
export function firstSentences(paragraph: string, max: number): string {
  const sentences = paragraph
    .trim()
    .split(/(?<=[.!?*])\s+(?=["“'‘(*]*[A-Z0-9])/)
    .filter(Boolean);
  return sentences.slice(0, max).join(" ");
}

export function checkArithmetic(expression: string): boolean | undefined {
  const m = expression
    .replace(/,(?=\d{3}\b)/g, "")
    .match(
      /^\s*(-?\d+(?:\.\d+)?)\s*([+\-*/×÷x])\s*(-?\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)\s*%?\s*$/,
    );
  if (!m) return undefined;
  const a = Number(m[1]),
    b = Number(m[3]),
    claimed = Number(m[4]);
  const value =
    m[2] === "+"
      ? a + b
      : m[2] === "-"
        ? a - b
        : ["*", "×", "x"].includes(m[2])
          ? a * b
          : b === 0
            ? NaN
            : a / b;
  if (!Number.isFinite(value)) return false;
  const decimals = (m[4].split(".")[1] ?? "").length;
  return (
    Math.abs(value - claimed) <= Math.max(0.5 * 10 ** -decimals, 1e-9) * 1.0001
  );
}

/** Examples show; they never describe the text. Drop sentences such as
 * "The authors explain validity." or "This section describes the sample." */
const DESCRIBES_TEXT =
  /^(?:the authors?|the researchers|they|this (?:passage|section|paragraph|paper|article|study|chapter|part|sentence|selection|excerpt))\b[^.!?]{0,40}\b(?:(?:explain|discuss|present|show|review|address|highlight|cover|recap|lay|set|offer)(?:s|es|ed|ing)?|(?:describ|not|argu|outlin|introduc|examin|summari[sz]|giv|provid)(?:e|es|ed|ing))\b(?!\s+that\b)/i;

export function exampleText(value: string, authors: Authors = THE_AUTHORS) {
  const sentences = withoutAnnouncements(value, authors)
    .split(/(?<=[.!?*])\s+(?=["“'‘(*]*[A-Z0-9])/)
    .filter((sentence) => sentence && !DESCRIBES_TEXT.test(sentence));
  return firstSentences(sentences.join(" "), 2);
}

function withoutDescriptions(value: string, authors: Authors): string {
  return withoutAnnouncements(value, authors)
    .split(/(?<=[.!?*])\s+(?=["“'‘(*]*[A-Z0-9])/)
    .filter((sentence) => sentence && !DESCRIBES_TEXT.test(sentence))
    .join(" ");
}

// ------------------------------------------------------ inline explanations

export type SelectionKind =
  | "text"
  | "table"
  | "figure"
  | "formula"
  | "statistics";

export type Explanation = {
  /** One plain sentence: the point. */
  summary: string;
  /** Two to four short sentences: what it means, with benchmarks. */
  meaning: string;
  /** One or two sentences: why it matters for trusting or reading the paper. */
  why: string;
};

/** What kind of material the reader selected, from the segmenter's label for
 * the surrounding block and from the selected text itself. */
export function selectionKind(
  selection: string,
  blockKind?: string,
): SelectionKind {
  if (blockKind === "table") return "table";
  if (blockKind === "caption")
    return /^\s*table\b/i.test(selection) ? "table" : "figure";
  if (blockKind === "formula") return "formula";
  if (/^\s*table\s*\d/i.test(selection)) return "table";
  if (
    /\b(?:fig(?:ure)?\.?\s*\d|graph|chart|plot|diagram|axis)\b/i.test(selection)
  )
    return "figure";
  const symbols = (selection.match(/[=∑Σ√∫≤≥±×÷^∂αβγδθλμσχ²]/g) ?? []).length;
  if (symbols >= 3 && selection.split(/\s+/).length < 40) return "formula";
  if (
    /(?:\bp\s*[<=>]\s*\.?\d|\b[rtFdβbR]²?\s*[(=]|χ²|\bOR\s*=|\bCI\b|\bM\s*=|\bSD\s*=|\bN\s*=|\d+(?:\.\d+)?\s*%|\balpha\b|α\s*=)/.test(
      selection,
    )
  )
    return "statistics";
  return "text";
}

const KIND_HINT: Record<SelectionKind, string> = {
  text: "ordinary text",
  table: "a table, or part of one (cells in reading order)",
  figure:
    "a figure, graph or diagram (you cannot see the image: only its caption, any labels extracted from it, and the text)",
  formula: "a formula or calculation (PDF symbols may be garbled)",
  statistics: "text that reports statistics",
};

export const EXPLAIN_SYSTEM = `You are Annotator. A reader selected part of an academic publication and wants it explained in place, in a small card under the paragraph. Write for a smart reader who is new to this field.
Reply with JSON: {"summary":"...","meaning":"...","why":"..."}
- "summary": ONE short sentence (at most 20 words) giving the point in everyday words. No jargon, no numbers unless essential.
- "meaning": 2-4 short sentences, one idea each, at most 20 words each. Define every technical term in plain words the first time it appears (e.g. "construct" -> "the thing being measured, like stress"). Compare each key number with a benchmark the reader can judge it by (e.g. "0.70 or higher is usually considered good; 0.93 is very high").
- "why": 1-2 short sentences on why this matters: what it lets the reader trust, conclude or question in the paper. Use "" only if nothing useful can be said.
- Wrap the 2-4 most important terms and numbers in **double asterisks** for bold. Nothing else is formatted: no lists, no headings, no examples or analogies.
- State ideas directly, as a good textbook would. Never narrate the text: do not write "The authors are summarizing", "This passage", "This sentence", "Here the authors".
- Tables: say what the rows and columns are, which numbers matter most and what they show.
- Figures, graphs and diagrams: you cannot see the image. Use the caption, extracted labels and surrounding text to say what it shows, how to read it (axes, groups, arrows) and the main pattern. For a chart, say what each axis measures and its range (from the tick values), what one point, bar or line stands for, and what the trend or fitted line means. Never invent values; say what to look for instead.
- Formulas: rewrite the formula in plain notation, say what each symbol stands for and what it calculates. If it cannot be reconstructed, say so and explain its purpose.
- Statistics: say what each statistic measures, what this value means here, and what it does not mean (e.g. "p < .05 means a difference this large would be unlikely if there were no real difference; it does not show the difference is large").
- Use the surrounding text only to understand the selection. Explain the selection, not the whole page.
Reply with JSON only.`;

const CONTEXT_LIMIT = 9000;

export function explainPrompt(options: {
  documentTitle: string;
  pageNumber: number;
  selection: string;
  kind: SelectionKind;
  paragraph: string;
  pageContext: string;
  /** The reader drew a box around part of the page (an area annotation). */
  area?: boolean;
}): string {
  const context =
    options.pageContext.length > CONTEXT_LIMIT
      ? `${options.pageContext.slice(0, CONTEXT_LIMIT)} […]`
      : options.pageContext;
  return [
    `Document: ${options.documentTitle || "Untitled"}`,
    options.area
      ? `PDF page ${options.pageNumber}. The reader drew a box around part of the page: a figure, chart, diagram, table or equation shown as a picture. You cannot see it. Below is the text found inside the box (titles, axis labels, tick values, legends, cells); it may be out of order or empty.`
      : `PDF page ${options.pageNumber}. The selection is ${KIND_HINT[options.kind]}.`,
    `${options.area ? "Text inside the selected area" : "Selected text"}:\n"""\n${options.selection.slice(0, 4000)}\n"""`,
    options.paragraph && options.paragraph !== options.selection
      ? `Paragraph containing the selection:\n"""\n${options.paragraph.slice(0, 4000)}\n"""`
      : "",
    context
      ? `Other text on this page (captions, tables and formulas are labelled):\n"""\n${context}\n"""`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function validateExplanation(
  raw: Record<string, unknown>,
  authors: Authors = THE_AUTHORS,
): Explanation {
  const part = (value: unknown, sentences: number) =>
    firstSentences(withoutDescriptions(text(value, 1200), authors), sentences);
  // Older replies used a single "explanation" field.
  const summary = part(raw.summary, 1);
  const meaning = part(raw.meaning ?? raw.explanation, 4);
  const why = part(raw.why, 2);
  if (!summary && !meaning)
    throw new Error("The AI returned an empty explanation. Try again.");
  return { summary, meaning, why };
}

/** The page's other text for context, with tables, captions and formulas
 * labelled and reference lists left out. */
export function pageContext(
  blocks: { text: string; heading: boolean; kind?: string }[],
): string {
  return blocks
    .filter((b) => b.kind !== "reference")
    .map((b) =>
      b.heading
        ? `## ${b.text}`
        : b.kind === "table"
          ? `(table: cells in reading order) ${b.text}`
          : b.kind === "caption"
            ? `(figure/table caption) ${b.text}`
            : b.kind === "formula"
              ? `(formula; symbols may be garbled) ${b.text}`
              : b.text,
    )
    .join("\n\n");
}
