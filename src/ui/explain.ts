/**
 * The Explain and Define cards, under the passage on the page, as in the
 * desktop plugin: "In short", "What it means", "Why it matters", or a
 * plain definition for a purple word.
 */
import { AIError, aiReady, chat, parseJSONObject } from "../ai";
import { button, errorText, h, richText } from "../dom";
import type { PDFView } from "../pdfview";
import {
  DEFINE_SYSTEM,
  definePrompt,
  paragraphAround,
  termOf,
  validateDefinition,
  type Definition,
} from "../shared/define";
import {
  EXPLAIN_SYSTEM,
  THE_AUTHORS,
  explainPrompt,
  pageContext,
  selectionKind,
  validateExplanation,
  type Authors,
  type Explanation,
} from "../shared/guide";
import { blockAt } from "../shared/locate";
import { blockParts, segmentPages } from "../shared/segmenter";

export type Target = { pageIndex: number; rects: number[][]; text: string };

const cache = new Map<string, unknown>();
let openCard: { close: () => void } | undefined;

export function closeCards(): void {
  openCard?.close();
}

/** Reads the paragraph and the rest of the page around a selection. */
async function context(view: PDFView, target: Target) {
  const page = await view.pageText(target.pageIndex);
  const blocks = segmentPages([page]);
  const block = blockAt(blocks, target.pageIndex, target.rects);
  return { blocks, block };
}

/** Asks for a definition of a purple word (used when saving one, too). */
/**
 * Looks a word up once: the card and the saved comment for a new purple
 * highlight share the same request. Closing the card stops waiting for it
 * but lets the lookup finish for the comment.
 */
const lookups = new Map<string, Promise<Definition>>();
export function defineWord(
  view: PDFView,
  target: Target,
  title: string,
  signal?: AbortSignal,
): Promise<Definition> {
  const key = `${target.pageIndex}:${target.text}`;
  let shared = lookups.get(key);
  if (!shared) {
    shared = lookUp(view, target, title);
    lookups.set(key, shared);
    shared.catch(() => lookups.delete(key));
  }
  if (!signal) return shared;
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () =>
      reject(new DOMException("Closed", "AbortError")),
    );
    shared.then(resolve, reject);
  });
}

async function lookUp(
  view: PDFView,
  target: Target,
  title: string,
): Promise<Definition> {
  const { blocks, block } = await context(view, target);
  const term = termOf(target.text);
  const reply = await chat(
    [
      { role: "system", content: DEFINE_SYSTEM },
      {
        role: "user",
        content: definePrompt({
          term,
          paragraph:
            block?.text ||
            paragraphAround(blocks.map((b) => b.text).join(" "), term),
          title,
        }),
      },
    ],
    { json: true, maxTokens: 600 },
  );
  return validateDefinition(parseJSONObject(reply));
}

export function showCard(options: {
  view: PDFView;
  target: Target;
  mode: "explain" | "define";
  title: string;
  authors?: Authors;
  /** A definition already saved on the highlight. */
  saved?: Definition;
  onSettings: () => void;
}): void {
  closeCards();
  const { view, target, mode } = options;
  const overlay = view.overlay(target.pageIndex);
  const controller = new AbortController();
  const body = h("div", { class: "card-body" });
  const card = h(
    "section",
    {
      class: "card",
      role: "dialog",
      "aria-label": mode === "define" ? "Definition" : "Explanation",
    },
    h(
      "header",
      {},
      h(
        "span",
        { class: "card-kind" },
        mode === "define" ? "Define" : "Explain",
      ),
      button("×", () => close(), {
        class: "card-close",
        "aria-label": "Close",
      }),
    ),
    body,
  );
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    controller.abort();
    card.remove();
    if (openCard?.close === close) openCard = undefined;
  };
  openCard = { close };

  // Under the passage's last line, as wide as the page allows.
  const place = (rects: number[][]) => {
    const boxes = rects.map((r) => view.box(target.pageIndex, r));
    const bottom = Math.max(...boxes.map((b) => b.top + b.height));
    card.style.top = `${bottom + 10}px`;
  };
  place(target.rects);
  overlay.append(card);
  card.scrollIntoView({ block: "nearest", behavior: "smooth" });

  const section = (label: string, text: string) =>
    text
      ? h(
          "div",
          { class: "card-part" },
          h("h4", {}, label),
          h("p", {}, richText(text)),
        )
      : null;
  const showDefinition = (d: Definition) => {
    body.replaceChildren(
      h("p", { class: "card-term" }, termOf(target.text)),
      section("Meaning", d.plain)!,
      section("In this paper", d.inPaper) ?? "",
    );
  };
  const fail = (message: string) => {
    body.replaceChildren(
      h("p", { class: "card-error", role: "alert" }, message),
      h(
        "div",
        { class: "card-actions" },
        button("Try again", () => void run()),
        /Settings/.test(message)
          ? button("Open Settings", options.onSettings)
          : null,
      ),
    );
  };

  const key = `${mode}:${target.pageIndex}:${target.text}`;
  const run = async () => {
    if (mode === "define" && options.saved)
      return showDefinition(options.saved);
    const cached = cache.get(key);
    if (cached) {
      if (mode === "define") return showDefinition(cached as Definition);
      return showExplanation(cached as Explanation);
    }
    if (!aiReady())
      return fail("Add your AI provider's API key in Settings to use this.");
    body.replaceChildren(
      h(
        "p",
        { class: "card-loading", role: "status" },
        mode === "define" ? "Looking it up…" : "Reading the passage…",
      ),
    );
    try {
      if (mode === "define") {
        const d = await defineWord(
          view,
          target,
          options.title,
          controller.signal,
        );
        cache.set(key, d);
        if (!closed) showDefinition(d);
        return;
      }
      const { blocks, block } = await context(view, target);
      if (block) {
        const lines = blockParts(block)
          .filter((p) => p.pageIndex === target.pageIndex)
          .flatMap((p) => p.rects);
        if (lines.length) place([...lines, ...target.rects]);
      }
      const reply = await chat(
        [
          { role: "system", content: EXPLAIN_SYSTEM },
          {
            role: "user",
            content: explainPrompt({
              documentTitle: options.title,
              pageNumber: target.pageIndex + 1,
              selection: target.text,
              kind: selectionKind(target.text, block?.kind),
              paragraph: block?.text ?? "",
              pageContext: pageContext(blocks.filter((b) => b !== block)),
            }),
          },
        ],
        { json: true, maxTokens: 1800, signal: controller.signal },
      );
      const value = validateExplanation(
        parseJSONObject(reply),
        options.authors ?? THE_AUTHORS,
      );
      cache.set(key, value);
      if (!closed) showExplanation(value);
    } catch (error) {
      if (closed) return;
      fail(error instanceof AIError ? error.message : errorText(error));
    }
  };
  const showExplanation = (v: Explanation) => {
    body.replaceChildren(
      section("In short", v.summary) ?? "",
      section("What it means", v.meaning) ?? "",
      section("Why it matters", v.why) ?? "",
    );
  };
  void run();
}
