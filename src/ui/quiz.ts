/**
 * Quiz me: one question per section of the paper, plus questions on the
 * words you highlighted in purple. The same prompts as the desktop plugin.
 */
import { AIError, aiReady, chat, parseJSONObject } from "../ai";
import { button, errorText, h, nodes } from "../dom";
import type { Mark, PDFView } from "../pdfview";
import { termOf } from "../shared/define";
import {
  LETTERS,
  QUESTION_SYSTEM,
  SECTIONS_SYSTEM,
  WORDS_SYSTEM,
  WORD_PART,
  paperText,
  parseQuestions,
  parseSectionList,
  pickWords,
  questionPrompt,
  sectionBatches,
  shuffleOptions,
  verifyQuestions,
  wordsPrompt,
  type PageText,
  type QuizQuestion,
} from "../shared/quizModel";
import { segmentPages } from "../shared/segmenter";
import {
  SUMMARY_SYSTEM,
  parseSummary,
  summaryPrompt,
  type ChapterSummary,
} from "../shared/summary";
import {
  chapterScores,
  keepSummary,
  keptSummary,
  foundChapters,
  setChapterScore,
  setFoundChapters,
} from "../store";
import {
  chapterAt,
  chapterStarts,
  chaptersFrom,
  hasChapters,
  isBook,
  type Chapter,
} from "../shared/chapters";

type Options = {
  view: PDFView;
  title: string;
  attachmentKey: string;
  words: () => Mark[];
  /** All highlights of the PDF, and what each color means to you. */
  marks: () => Mark[];
  colorName: (color: string) => string;
  goTo: (pageIndex: number) => void;
  openSettings: () => void;
  /** Your handwritten summary of a chapter, if you wrote one. */
  written?: (c: Chapter) => Promise<HTMLElement | undefined>;
};

export function renderQuiz(pane: HTMLElement, options: Options): void {
  const { view } = options;
  const book = isBook(view.numPages);
  // The chapter being quizzed, for a book; the whole PDF otherwise.
  let chapter: Chapter | undefined;

  const start = () => (book ? chooseChapter() : startPaper());

  let chapters: Chapter[] = [];
  const idOf = (c: Chapter) => `${c.start}-${c.end}`;
  const pagesOf = (c: Chapter) =>
    c.start === c.end
      ? `p. ${view.pageLabel(c.start)}`
      : `pp. ${view.pageLabel(c.start)}–${view.pageLabel(c.end)}`;
  /**
   * From the book's table of contents when it has one; otherwise every page
   * is read once for chapter openings ("Chapter 3", a large title at the
   * top of a page), and what is found is kept for next time.
   */
  const findChapters = async (): Promise<Chapter[]> => {
    const fromOutline = chaptersFrom(await view.headings(), view.numPages);
    if (hasChapters(fromOutline)) return fromOutline;
    const kept = foundChapters(options.attachmentKey);
    if (kept?.length) return kept;
    const status = h(
      "p",
      { class: "loading", role: "status" },
      "Finding the chapters…",
    );
    pane.replaceChildren(status);
    const texts = [];
    for (let i = 0; i < view.numPages; i++) {
      texts.push(await view.pageText(i));
      if (i % 10 === 9) {
        status.textContent = `Finding the chapters… page ${i + 1} of ${view.numPages}`;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const found = chaptersFrom(chapterStarts(texts), view.numPages);
    if (hasChapters(found)) {
      setFoundChapters(options.attachmentKey, found);
      return found;
    }
    return fromOutline;
  };

  const quizChapter = (c: Chapter) => {
    chapter = c;
    preview(c);
  };

  /**
   * A book is quizzed one chapter at a time. This is its home: every
   * chapter with your last score, the one you're reading suggested first.
   */
  const chooseChapter = async () => {
    controller?.abort();
    if (!chapters.length) {
      pane.replaceChildren(
        h("p", { class: "loading", role: "status" }, "Finding the chapters…"),
      );
      chapters = await findChapters();
    }
    const scores = chapterScores(options.attachmentKey);
    const reading = chapterAt(chapters, view.lastPage);
    const done = chapters.filter((c) => scores[idOf(c)]).length;
    const next =
      chapters.find((c) => !scores[idOf(c)] && c === reading) ??
      chapters.find((c) => !scores[idOf(c)]);
    const list = h("div", { class: "chapter-list", role: "list" });
    chapters.forEach((c, n) => {
      const words = options
        .words()
        .filter((m) => m.pageIndex >= c.start && m.pageIndex <= c.end).length;
      const score = scores[idOf(c)];
      const status = score
        ? h(
            "span",
            {
              class: `chapter-score ${score.right / Math.max(1, score.total) >= 0.8 ? "good" : "low"}`,
            },
            `${score.right}/${score.total}`,
          )
        : h("span", { class: "chapter-score none" }, "Not yet");
      const row = button("", () => quizChapter(c), {
        class: `chapter${c === reading ? " reading" : ""}${score ? " done" : ""}`,
        role: "listitem",
      });
      row.append(
        h("span", { class: "chapter-n" }, String(n + 1)),
        h(
          "span",
          { class: "chapter-text" },
          h("b", {}, c.title),
          h(
            "small",
            {},
            `${pagesOf(c)}${words ? ` · ${words} purple word${words > 1 ? "s" : ""}` : ""}${c === reading ? " · you're reading this" : ""}`,
          ),
        ),
        status,
      );
      list.append(row);
    });
    const bar = h("div", { class: "chapter-bar" }, h("i", {}));
    (bar.firstChild as HTMLElement).style.width =
      `${(100 * done) / chapters.length}%`;
    pane.replaceChildren(
      h(
        "div",
        { class: "quiz-start chapters-tab" },
        h("h2", {}, "Chapters"),
        h(
          "p",
          {},
          `This is a book (${view.numPages} pages), so you're quizzed one chapter at a time: a question for each section of the chapter, plus the words you highlighted in purple there. Tap any chapter to take its quiz.`,
        ),
        h(
          "p",
          { class: "chapter-progress" },
          `${done} of ${chapters.length} chapters quizzed`,
        ),
        bar,
        next
          ? button(
              `${done ? "Next" : "Start with"}: ${next.title}`,
              () => quizChapter(next),
              { class: "primary" },
            )
          : h("p", { class: "verdict right" }, "✓ Every chapter quizzed"),
        list,
      ),
    );
    list.querySelector(".reading")?.scrollIntoView({ block: "nearest" });
  };

  const startPaper = () =>
    pane.replaceChildren(
      h(
        "div",
        { class: "quiz-start" },
        h("h2", {}, "Quiz me"),
        h(
          "p",
          {},
          "One question for each section of this paper, plus a question for each word you highlighted in purple. Each answer shows why it is right or wrong, with the passage from the paper.",
        ),
        button("Start the quiz", () => void run(), { class: "primary" }),
      ),
    );
  let controller: AbortController | undefined;
  let questions: QuizQuestion[] = [];
  let score = 0;

  const backToChapters = () =>
    button("‹ All chapters", () => void chooseChapter(), {
      class: "link back-chapters",
    });
  const loading = (text: string) =>
    pane.replaceChildren(
      ...nodes(
        chapter ? backToChapters() : null,
        h("p", { class: "loading", role: "status" }, text),
      ),
    );

  /** The positioned text and plain text of the pages being quizzed. */
  const read = async (first: number, last: number) => {
    const raw = [];
    for (let i = first; i <= last; i++) raw.push(await view.pageText(i));
    const pages: PageText[] = raw.map((p) => ({
      pageIndex: p.pageIndex,
      label: view.pageLabel(p.pageIndex),
      text: p.runs.map((r) => r.str).join(" "),
    }));
    return { raw, pages, text: paperText(pages) };
  };

  /** Writes the questions for the chapter (or whole paper). */
  const makeQuestions = async (
    signal: AbortSignal,
    status: (text: string) => void,
  ): Promise<QuizQuestion[]> => {
    const first = chapter?.start ?? 0;
    const last = chapter?.end ?? view.numPages - 1;
    status(chapter ? `Reading “${chapter.title}”…` : "Reading every page…");
    const { raw, pages, text } = await read(first, last);
    if (text.length < 500)
      throw new Error(
        chapter
          ? "This chapter has too little text to quiz on. Choose a longer one."
          : "This PDF has too little text to quiz on (it may be a scan without a text layer).",
      );
    const docTitle = chapter
      ? `${options.title}, chapter “${chapter.title}”`
      : options.title;
    const headings = segmentPages(raw)
      .filter((b) => b.heading)
      .map((b) => b.text)
      .slice(0, 40);
    status("Finding the sections…");
    let sections: string[] = [];
    try {
      sections = parseSectionList(
        parseJSONObject(
          await chat(
            [
              { role: "system", content: SECTIONS_SYSTEM },
              {
                role: "user",
                content: questionPrompt(docTitle, text, headings),
              },
            ],
            { json: true, maxTokens: 800, signal },
          ),
        ),
      );
    } catch (error) {
      if (signal.aborted) throw error;
    }
    status("Writing your questions…");
    const batch = (cover: string[], maxTokens: number) =>
      chat(
        [
          { role: "system", content: QUESTION_SYSTEM },
          {
            role: "user",
            content: questionPrompt(docTitle, text, headings, cover),
          },
        ],
        { json: true, maxTokens, signal },
      ).then((reply) => parseQuestions(parseJSONObject(reply)));
    const batches = sections.length
      ? sectionBatches(sections).map((cover) => batch(cover, 5000))
      : [batch([], 8000)];
    const words = pickWords(
      options
        .words()
        .filter((m) => m.pageIndex >= first && m.pageIndex <= last)
        .map((m) => ({
          term: termOf(m.text),
          definition: m.comment,
        })),
    );
    const wordBatch = words.length
      ? chat(
          [
            { role: "system", content: WORDS_SYSTEM },
            {
              role: "user",
              content: wordsPrompt(docTitle, text, words),
            },
          ],
          { json: true, maxTokens: 3000, signal },
        )
          .then((reply) => parseQuestions(parseJSONObject(reply)))
          .then((list) => list.map((q) => ({ ...q, part: WORD_PART })))
          .catch(() => [] as QuizQuestion[])
      : Promise.resolve([] as QuizQuestion[]);
    const settled = await Promise.allSettled(batches);
    const parsed = settled.flatMap((r) =>
      r.status === "fulfilled" ? r.value : [],
    );
    if (parsed.length) parsed.push(...(await wordBatch));
    const failed = settled.find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    if (!parsed.length && failed) throw failed.reason;
    if (!parsed.length)
      throw new Error("The AI did not return any questions. Try again.");
    return verifyQuestions(parsed, pages).map((q) => shuffleOptions(q));
  };

  const noAI = () =>
    pane.replaceChildren(
      h(
        "p",
        { class: "error" },
        "Add your AI provider's API key in Settings to use Quiz me.",
      ),
      button("Open Settings", options.openSettings),
    );
  const failed = (error: unknown) =>
    pane.replaceChildren(
      ...nodes(
        chapter ? backToChapters() : null,
        h(
          "p",
          { class: "error", role: "alert" },
          error instanceof AIError ? error.message : errorText(error),
        ),
        button("Try again", () => void run()),
      ),
    );

  /** Starts the quiz, from questions already being written if given. */
  const run = async (ready?: Promise<QuizQuestion[]>) => {
    if (!aiReady()) return noAI();
    let signal = controller?.signal;
    if (!ready) {
      controller?.abort();
      controller = new AbortController();
      signal = controller.signal;
      ready = makeQuestions(signal, loading);
    } else loading("Writing your questions…");
    try {
      questions = await ready;
      if (signal?.aborted) return;
      score = 0;
      ask(0);
    } catch (error) {
      if (signal?.aborted) return;
      failed(error);
    }
  };

  /**
   * Before a chapter's quiz: what the chapter covers and your highlights
   * in it, to refresh before testing yourself. The questions are written
   * meanwhile, so the quiz starts right away.
   */
  const preview = (c: Chapter) => {
    if (!aiReady()) return noAI();
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    const questionState = h(
      "small",
      { class: "prep-state" },
      "Writing the questions…",
    );
    const ready = makeQuestions(signal, () => {});
    ready.then(
      () => (questionState.textContent = "✓ Questions ready"),
      () => (questionState.textContent = ""),
    );
    ready.catch(() => {});
    const summaryBox = h(
      "div",
      { class: "chapter-summary" },
      h("p", { class: "loading", role: "status" }, "Summing up the chapter…"),
    );
    const marks = options
      .marks()
      .filter(
        (m) =>
          m.pageIndex >= c.start &&
          m.pageIndex <= c.end &&
          m.type === "highlight" &&
          m.text.trim(),
      )
      .sort((a, b) => a.pageIndex - b.pageIndex);
    const yours = marks.length
      ? h(
          "div",
          { class: "your-marks" },
          h("h3", {}, `Your highlights here (${marks.length})`),
          ...marks.slice(0, 12).map((m) => {
            const row = button("", () => options.goTo(m.pageIndex), {
              class: "your-mark",
            });
            const dot = h("i", {});
            dot.style.background = m.color;
            row.append(
              dot,
              h(
                "span",
                {},
                h(
                  "small",
                  {},
                  `${options.colorName(m.color)} · p. ${view.pageLabel(m.pageIndex)}`,
                ),
                m.text.length > 160 ? `${m.text.slice(0, 157)}…` : m.text,
              ),
            );
            return row;
          }),
          marks.length > 12
            ? h(
                "small",
                {},
                `and ${marks.length - 12} more in the strip on the right.`,
              )
            : null,
        )
      : null;
    const yourSummary = h("div", { class: "your-summary" });
    void options.written?.(c).then((card) => {
      if (card && !signal.aborted)
        yourSummary.replaceChildren(h("h3", {}, "Your own summary"), card);
    });
    pane.replaceChildren(
      ...nodes(
        backToChapters(),
        h(
          "div",
          { class: "quiz-start chapter-preview" },
          h("p", { class: "progress" }, "Before the quiz"),
          h("h2", {}, c.title),
          yourSummary,
          summaryBox,
          yours,
          h(
            "div",
            { class: "quiz-actions" },
            button("Start the quiz", () => void run(ready), {
              class: "primary",
            }),
            questionState,
          ),
        ),
      ),
    );
    void summarize(c, signal).then(
      (summary) => {
        if (signal.aborted) return;
        summaryBox.replaceChildren(
          ...nodes(
            h("h3", {}, "What this chapter covers"),
            h("p", {}, summary.overview),
            summary.points.length
              ? h("ul", {}, ...summary.points.map((p) => h("li", {}, p)))
              : null,
            summary.terms.length
              ? h(
                  "dl",
                  { class: "summary-terms" },
                  ...summary.terms.flatMap((t) => [
                    h("dt", {}, t.term),
                    h("dd", {}, t.meaning),
                  ]),
                )
              : null,
          ),
        );
      },
      (error) => {
        if (signal.aborted) return;
        summaryBox.replaceChildren(
          h(
            "p",
            { class: "hint" },
            `The summary could not be written (${error instanceof AIError ? error.message : errorText(error)}). You can still take the quiz.`,
          ),
        );
      },
    );
  };

  /** "What this chapter covers", written once per chapter and kept. */
  const summarize = async (
    c: Chapter,
    signal: AbortSignal,
  ): Promise<ChapterSummary> => {
    const id = `${c.start}-${c.end}`;
    const kept = keptSummary<ChapterSummary>(options.attachmentKey, id);
    if (kept) return kept;
    const { text } = await read(c.start, c.end);
    if (text.length < 300) throw new Error("this chapter has too little text");
    const marks = options
      .marks()
      .filter(
        (m) => m.pageIndex >= c.start && m.pageIndex <= c.end && m.text.trim(),
      )
      .slice(0, 40)
      .map((m) => `- [${options.colorName(m.color)}] ${m.text.slice(0, 300)}`);
    const reply = await chat(
      [
        { role: "system", content: SUMMARY_SYSTEM },
        {
          role: "user",
          content: summaryPrompt(
            `${options.title}, chapter “${c.title}”`,
            text,
            marks,
          ),
        },
      ],
      { json: true, maxTokens: 1500, signal },
    );
    const summary = parseSummary(parseJSONObject(reply));
    if (!summary) throw new Error("the AI's answer was empty");
    keepSummary(options.attachmentKey, id, summary);
    return summary;
  };

  const ask = (index: number) => {
    if (index >= questions.length) return finish();
    const q = questions[index];
    const optionsList = h("div", { class: "options" });
    const feedback = h("div", { class: "feedback" });
    q.options.forEach((option, i) => {
      const b = button(`${LETTERS[i]}. ${option}`, () => answer(i), {
        class: "option",
      });
      optionsList.append(b);
    });
    const answer = (chosen: number) => {
      const right = chosen === q.correct;
      if (right) score++;
      optionsList.querySelectorAll("button").forEach((b, i) => {
        b.disabled = true;
        if (i === q.correct) b.classList.add("right");
        else if (i === chosen) b.classList.add("wrong");
      });
      feedback.replaceChildren(
        ...nodes(
          h(
            "p",
            { class: right ? "verdict right" : "verdict wrong" },
            right ? "✓ Right" : "✗ Not quite",
          ),
          h("p", {}, q.why[chosen] || ""),
          !right ? h("p", {}, q.explanation) : "",
          q.quote
            ? h(
                "blockquote",
                {},
                `“${q.quote}”`,
                q.pageIndex !== undefined
                  ? h("small", {}, ` p. ${q.pageLabel ?? q.pageIndex + 1}`)
                  : null,
              )
            : null,
          h(
            "div",
            { class: "quiz-actions" },
            q.pageIndex !== undefined
              ? button("Show in the PDF", () => options.goTo(q.pageIndex!))
              : null,
            button(
              index + 1 < questions.length ? "Next question" : "See my score",
              () => ask(index + 1),
              {
                class: "primary",
              },
            ),
          ),
        ),
      );
    };
    pane.replaceChildren(
      h(
        "div",
        { class: "question" },
        chapter ? backToChapters() : null,
        h(
          "p",
          { class: "progress" },
          `${chapter ? `${chapter.title} · ` : ""}${q.part} · ${index + 1} of ${questions.length}`,
        ),
        h("h3", {}, q.question),
        optionsList,
        feedback,
      ),
    );
  };

  const finish = () => {
    let next: Chapter | undefined;
    if (chapter) {
      setChapterScore(options.attachmentKey, idOf(chapter), {
        right: score,
        total: questions.length,
        at: Date.now(),
      });
      const scores = chapterScores(options.attachmentKey);
      const after = chapters.slice(chapters.indexOf(chapter) + 1);
      next =
        after.find((c) => !scores[idOf(c)]) ??
        chapters.find((c) => !scores[idOf(c)]);
    }
    pane.replaceChildren(
      h(
        "div",
        { class: "quiz-start" },
        chapter ? h("p", { class: "progress" }, chapter.title) : null,
        h("h2", {}, `${score} of ${questions.length} right`),
        h(
          "p",
          {},
          score === questions.length
            ? "Every section remembered."
            : "Use “Show in the PDF” on the ones you missed to reread those passages.",
        ),
        next
          ? button(`Next chapter: ${next.title}`, () => quizChapter(next!), {
              class: "primary",
            })
          : null,
        button(
          "Take the quiz again",
          () => {
            questions = questions.map((q) => shuffleOptions(q));
            score = 0;
            ask(0);
          },
          next ? {} : { class: "primary" },
        ),
        button("New questions", () => void run()),
        book ? button("All chapters", () => void chooseChapter()) : null,
      ),
    );
  };

  start();
}
