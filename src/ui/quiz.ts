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
  chapterAt,
  chaptersFrom,
  isBook,
  type Chapter,
} from "../shared/chapters";

type Options = {
  view: PDFView;
  title: string;
  words: () => Mark[];
  goTo: (pageIndex: number) => void;
  openSettings: () => void;
};

export function renderQuiz(pane: HTMLElement, options: Options): void {
  const { view } = options;
  const book = isBook(view.numPages);
  // The chapter being quizzed, for a book; the whole PDF otherwise.
  let chapter: Chapter | undefined;

  const start = () => (book ? chooseChapter() : startPaper());

  /** A book is quizzed one chapter at a time: pick which. */
  const chooseChapter = async () => {
    pane.replaceChildren(
      h("p", { class: "loading", role: "status" }, "Finding the chapters…"),
    );
    const chapters = chaptersFrom(await view.headings(), view.numPages);
    const reading = chapterAt(chapters, view.lastPage);
    const list = h("div", { class: "chapter-list" });
    for (const c of chapters) {
      const pages =
        c.start === c.end
          ? `p. ${view.pageLabel(c.start)}`
          : `pp. ${view.pageLabel(c.start)}–${view.pageLabel(c.end)}`;
      const words = options
        .words()
        .filter((m) => m.pageIndex >= c.start && m.pageIndex <= c.end).length;
      list.append(
        button(
          "",
          () => {
            chapter = c;
            void run();
          },
          { class: `chapter${c === reading ? " reading" : ""}` },
        ),
      );
      (list.lastChild as HTMLElement).append(
        h("b", {}, c.title),
        h(
          "small",
          {},
          `${pages}${words ? ` · ${words} purple word${words > 1 ? "s" : ""}` : ""}${c === reading ? " · you're reading this" : ""}`,
        ),
      );
    }
    pane.replaceChildren(
      h(
        "div",
        { class: "quiz-start" },
        h("h2", {}, "Quiz me on a chapter"),
        h(
          "p",
          {},
          `This is a book (${view.numPages} pages), so the quiz covers one chapter at a time: a question for each section of the chapter, plus the words you highlighted in purple there.`,
        ),
        reading
          ? button(
              `Quiz the chapter I'm reading: ${reading.title}`,
              () => {
                chapter = reading;
                void run();
              },
              { class: "primary" },
            )
          : null,
        h("h3", { class: "chapter-head" }, "Or choose a chapter"),
        list,
      ),
    );
    list.querySelector(".reading")?.scrollIntoView({ block: "center" });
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

  const loading = (text: string) =>
    pane.replaceChildren(h("p", { class: "loading", role: "status" }, text));

  const run = async () => {
    if (!aiReady()) {
      pane.replaceChildren(
        h(
          "p",
          { class: "error" },
          "Add your AI provider's API key in Settings to use Quiz me.",
        ),
        button("Open Settings", options.openSettings),
      );
      return;
    }
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    try {
      const first = chapter?.start ?? 0;
      const last = chapter?.end ?? view.numPages - 1;
      loading(chapter ? `Reading “${chapter.title}”…` : "Reading every page…");
      const raw = [];
      for (let i = first; i <= last; i++) raw.push(await view.pageText(i));
      const pages: PageText[] = raw.map((p) => ({
        pageIndex: p.pageIndex,
        label: view.pageLabel(p.pageIndex),
        text: p.runs.map((r) => r.str).join(" "),
      }));
      const text = paperText(pages);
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
      loading("Finding the sections…");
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
      loading("Writing your questions…");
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
      questions = verifyQuestions(parsed, pages).map((q) => shuffleOptions(q));
      score = 0;
      ask(0);
    } catch (error) {
      if (signal.aborted) return;
      pane.replaceChildren(
        h(
          "p",
          { class: "error", role: "alert" },
          error instanceof AIError ? error.message : errorText(error),
        ),
        button("Try again", () => void run()),
      );
    }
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
        h(
          "p",
          { class: "progress" },
          `${q.part} · ${index + 1} of ${questions.length}`,
        ),
        h("h3", {}, q.question),
        optionsList,
        feedback,
      ),
    );
  };

  const finish = () => {
    pane.replaceChildren(
      h(
        "div",
        { class: "quiz-start" },
        h("h2", {}, `${score} of ${questions.length} right`),
        h(
          "p",
          {},
          score === questions.length
            ? "Every section remembered."
            : "Use “Show in the PDF” on the ones you missed to reread those passages.",
        ),
        button(
          "Take the quiz again",
          () => {
            questions = questions.map((q) => shuffleOptions(q));
            score = 0;
            ask(0);
          },
          { class: "primary" },
        ),
        button("New questions", () => void run()),
        book
          ? button("Quiz another chapter", () => void chooseChapter())
          : null,
      ),
    );
  };

  start();
}
