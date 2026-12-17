/**
 * One paper: the PDF with your highlights (Read), its notes (Notes) and
 * Quiz me (Quiz).
 */
import { chooseFromDrive, driveProblem, quietlyFromDrive } from "./drivePick";
import { driveReady } from "../drive";
import { button, errorText, h, toast } from "../dom";
import { PDFView, type Heading, type Mark, type Selected } from "../pdfview";
import { WORD_COLOR, definitionComment, isTerm } from "../shared/define";
import { authorsFromCreators } from "../shared/guide";
import {
  addRecentPaper,
  lastPage,
  pencilSelects,
  railOn,
  setStorageBlocked,
  storageBlocked,
  setLastPage,
  pageVersion,
  setPageVersion,
  batterySaver,
  pageColor,
  setPageColor,
  setTextSize,
  textSize,
  keepHeadings,
  keptHeadings,
  foundChapters,
} from "../store";
import {
  chapterAt,
  chaptersFrom,
  hasChapters,
  isBook,
  type Chapter,
} from "../shared/chapters";
import { summaryTitle } from "../shared/ink";
import { newSummary, summariesFor, type Summary } from "../summaries";
import { openWritePad, type Pad } from "./writePad";
import { summaryCard } from "./summaryCard";
import {
  children,
  createItem,
  deleteItem,
  pdfFile,
  shortCitation,
  updateItem,
  saveSyncedPage,
  waitingKey,
  syncedPage,
  ZoteroError,
  type Item,
} from "../zotero";
import { forgetPDF, savePDF, savedPDF } from "../pdfStore";
import { closeCards, defineWord, showCard } from "./explain";
import { renderNotes } from "./notes";
import { renderQuiz } from "./quiz";
import { createRail, type Rail } from "./rail";
import { PAGE_COLORS } from "../shared/pageColor";
import { findInPage, type Hit } from "../shared/search";

/** The colors you use, as on the Mac. */
export const COLORS = [
  { id: "question", label: "Question", short: "Question", color: "#ff6666" },
  { id: "evidence", label: "Evidence", short: "Evidence", color: "#5fb236" },
  { id: "key_point", label: "Key point", short: "Key point", color: "#ffd400" },
  // Zotero's own blue: things worth knowing that aren't the argument itself.
  { id: "info", label: "General info", short: "Info", color: "#2ea8e5" },
  { id: "word", label: "Word I looked up", short: "Word", color: WORD_COLOR },
  { id: "note", label: "Sticky note", short: "Note", color: "#f19837" },
] as const;

const labelOf = (color: string) =>
  COLORS.find((c) => c.color.toLowerCase() === color?.toLowerCase())?.label;

export type Paper = { parent: Item | undefined; attachment: Item };

function toMark(item: Item): Mark | undefined {
  const d = item.data;
  if (d.itemType !== "annotation" || !d.annotationPosition) return undefined;
  if (
    !["highlight", "underline", "note", "image"].includes(
      d.annotationType ?? "",
    )
  )
    return undefined;
  try {
    const pos = JSON.parse(d.annotationPosition) as {
      pageIndex?: number;
      rects?: number[][];
    };
    if (!Number.isInteger(pos.pageIndex) || !pos.rects?.length)
      return undefined;
    return {
      key: item.key,
      type: d.annotationType!,
      color: d.annotationColor || "#ffd400",
      pageIndex: pos.pageIndex!,
      rects: pos.rects,
      text: d.annotationText ?? "",
      comment: d.annotationComment ?? "",
    };
  } catch {
    return undefined;
  }
}

export async function openReader(
  root: HTMLElement,
  paper: Paper,
  goBack: () => void,
  openSettings: () => void,
  options: { pick?: boolean; download?: boolean } = {},
): Promise<void> {
  const info = paper.parent?.data ?? paper.attachment.data;
  const title = info.title || paper.attachment.data.title || "Untitled";
  const citation = paper.parent ? shortCitation(paper.parent.data) : "";
  const authors = authorsFromCreators(
    (paper.parent?.data.creators ?? []) as {
      lastName?: string;
      name?: string;
    }[],
  );
  addRecentPaper(paper.parent?.key ?? paper.attachment.key);

  const where = h("span", { class: "where" }, citation);
  let closeSearch = () => {};
  // Search inside the PDF: a bar floating over the top of the pages.
  const searchButton = button("", () => openSearch(), {
    class: "icon-button search-button",
    "aria-label": "Search in this PDF",
    title: "Search",
  });
  searchButton.innerHTML =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  // A summary in your own handwriting, on a pad beside the page.
  const writeButton = button("", () => void openWrite(), {
    class: "icon-button write-button",
    "aria-label": "Write a summary",
    title: "Write a summary",
  });
  writeButton.innerHTML =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Z M14.5 7.5l3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><path d="M12 20h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span class="write-label">Write</span>';
  // ⌘F on an iPad keyboard opens the search too.
  const onKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      openSearch();
    }
  };
  document.addEventListener("keydown", onKey);
  // Letter widths from a real font place matches inside long lines.
  const measurer = document.createElement("canvas").getContext("2d");
  if (measurer) measurer.font = "20px Georgia, 'Times New Roman', serif";
  const measureText = (t: string) =>
    measurer ? measurer.measureText(t).width : t.length;
  let searchBar: HTMLElement | undefined;
  const openSearch = () => {
    show("read");
    if (searchBar) {
      searchBar.querySelector("input")?.focus();
      return;
    }
    const input = h("input", {
      type: "search",
      placeholder: "Find in this PDF",
      "aria-label": "Find in this PDF",
      enterkeyhint: "search",
      autocapitalize: "off",
      autocorrect: "off",
    }) as HTMLInputElement;
    const count = h("span", { class: "search-count", "aria-live": "polite" });
    let hits: Hit[] = [];
    let current = -1;
    let run = 0;
    const go = (n: number) => {
      if (!hits.length) return;
      current = (n + hits.length) % hits.length;
      view.setHits(hits, current);
      view.scrollToHit(hits[current]);
      count.textContent = `${current + 1} of ${hits.length}${hits.length >= 500 ? "+" : ""}`;
    };
    const search = async () => {
      const mine = ++run;
      const query = input.value;
      hits = [];
      current = -1;
      view.setHits([]);
      if (query.trim().length < 2) {
        count.textContent = "";
        return;
      }
      // Pages from where you are onward first, then from the start.
      const here = view.currentPage();
      for (let k = 0; k < view.numPages && hits.length < 500; k++) {
        const i = (here + k) % view.numPages;
        const page = await view.pageText(i);
        if (mine !== run) return;
        hits.push(...findInPage(i, page.runs, query, 200, measureText));
        if (k % 15 === 14) {
          count.textContent = `Searching… ${k + 1} of ${view.numPages} pages`;
          await new Promise((r) => setTimeout(r, 0));
          if (mine !== run) return;
        }
      }
      hits.sort((a, b) => a.pageIndex - b.pageIndex);
      if (!hits.length) {
        count.textContent = "No matches";
        return;
      }
      // Start at the first match on or after the page you're reading.
      const next = hits.findIndex((h) => h.pageIndex >= here);
      go(next < 0 ? 0 : next);
    };
    let typing: number | undefined;
    input.addEventListener("input", () => {
      window.clearTimeout(typing);
      typing = window.setTimeout(() => void search(), 450);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      window.clearTimeout(typing);
      if (hits.length && current >= 0) go(current + (e.shiftKey ? -1 : 1));
      else void search();
    });
    const close = () => {
      run++;
      view.setHits([]);
      searchBar?.remove();
      searchBar = undefined;
    };
    searchBar = h(
      "div",
      { class: "search-bar", role: "search" },
      input,
      count,
      button("‹", () => go(current - 1), {
        class: "icon-button",
        "aria-label": "Previous match",
      }),
      button("›", () => go(current + 1), {
        class: "icon-button",
        "aria-label": "Next match",
      }),
      button("Done", close, { class: "link" }),
    );
    readPane.append(searchBar);
    input.focus();
  };
  closeSearch = () =>
    searchBar?.querySelector<HTMLButtonElement>(".link")?.click();

  // Page color: original, sepia or dark, picked from a small menu.
  const colorButton = button("Aa", () => togglePageColors(), {
    class: "page-color-button",
    "aria-label": "Text size and page color",
    title: "Text size and page color",
  });
  colorButton.dataset.color = pageColor();
  let colorMenu: HTMLElement | undefined;
  const togglePageColors = () => {
    if (colorMenu) {
      colorMenu.remove();
      colorMenu = undefined;
      return;
    }
    // Text size: A− / A+ in steps of a quarter, from fit-to-width to 3×.
    const sizeLabel = h("span", { class: "size-label" });
    const showSize = () =>
      (sizeLabel.textContent = `${Math.round(view.zoomLevel * 100)}%`);
    const resize = (step: number) => {
      const next = Math.min(Math.max(view.zoomLevel + step, 1), 3);
      view.setZoom(next);
      setTextSize(view.zoomLevel);
      showSize();
    };
    showSize();
    const sizeRow = h(
      "div",
      { class: "size-row" },
      h("b", {}, "Text size"),
      button("A−", () => resize(-0.25), {
        class: "size-smaller",
        "aria-label": "Smaller text",
      }),
      sizeLabel,
      button("A+", () => resize(0.25), {
        class: "size-bigger",
        "aria-label": "Bigger text",
      }),
    );
    const menu = h(
      "div",
      { class: "page-color-menu", role: "menu" },
      sizeRow,
      h("b", { class: "menu-head" }, "Page color"),
    );
    for (const c of PAGE_COLORS) {
      const item = button(
        "",
        () => {
          setPageColor(c.id);
          view.setPageColor(c.id);
          colorButton.dataset.color = c.id;
          menu.remove();
          colorMenu = undefined;
        },
        {
          class: `page-color${pageColor() === c.id ? " on" : ""}`,
          role: "menuitemradio",
          "aria-checked": String(pageColor() === c.id),
        },
      );
      const sample = h("i", {}, "Aa");
      sample.style.background = c.page;
      sample.style.color = c.text;
      item.append(
        sample,
        h("span", {}, h("b", {}, c.label), h("small", {}, c.hint)),
      );
      menu.append(item);
    }
    colorMenu = menu;
    top.append(menu);
    const r = colorButton.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 300))}px`;
    const outside = (e: Event) => {
      if (
        menu.contains(e.target as Node) ||
        colorButton.contains(e.target as Node)
      )
        return;
      menu.remove();
      if (colorMenu === menu) colorMenu = undefined;
      document.removeEventListener("pointerdown", outside, true);
    };
    document.addEventListener("pointerdown", outside, true);
  };
  const tabs = h("div", { class: "tabs", role: "tablist" });
  const top = h(
    "header",
    { class: "top" },
    button(
      "‹ Library",
      () => {
        cleanup();
        goBack();
      },
      { class: "back" },
    ),
    h(
      "div",
      { class: "title-block" },
      h("b", { class: "paper-title" }, title),
      where,
    ),
    searchButton,
    writeButton,
    colorButton,
    tabs,
  );
  const readPane = h("div", { class: "pane read-pane" });
  const notesPane = h("div", { class: "pane notes-pane", hidden: true });
  const quizPane = h("div", { class: "pane quiz-pane", hidden: true });
  const main = h("main", { class: "reader" }, readPane, notesPane, quizPane);
  root.replaceChildren(top, main);

  let current = "read";
  const show = (name: string) => {
    current = name;
    readPane.hidden = name !== "read";
    notesPane.hidden = name !== "notes";
    quizPane.hidden = name !== "quiz";
    for (const b of tabs.querySelectorAll("button"))
      b.setAttribute("aria-selected", String(b.dataset.tab === name));
    if (name === "notes")
      void renderNotes(notesPane, paper, (s) => void startPad(s));
    if (name === "quiz" && !quizPane.childElementCount)
      renderQuiz(quizPane, {
        view,
        title,
        attachmentKey: paper.attachment.key,
        marks: () => annotations,
        colorName: (color) =>
          COLORS.find((c) => c.color.toLowerCase() === color.toLowerCase())
            ?.label ?? "Other color",
        words: () =>
          annotations.filter(
            (a) => a.color.toLowerCase() === WORD_COLOR && isTerm(a.text),
          ),
        goTo: (pageIndex) => {
          show("read");
          view.scrollToPage(pageIndex);
        },
        openSettings,
        written: async (c) => {
          const mine = (await summariesFor(paper.attachment.key)).find(
            (s) => s.chapterStart === c.start,
          );
          return mine && summaryCard(mine, (s) => void startPad(s));
        },
      });
  };
  for (const [name, label] of [
    ["read", "Read"],
    ["notes", "Notes"],
    ["quiz", "Quiz"],
  ]) {
    const b = button(label, () => show(name), {
      role: "tab",
      "data-tab": name,
    });
    tabs.append(b);
  }

  const status = h(
    "p",
    { class: "loading", role: "status" },
    "Downloading the PDF from Zotero…",
  );
  readPane.append(status);
  const scroller = h("div", { class: "pdf-host" });
  const view = new PDFView(scroller);
  view.penSelects = pencilSelects();
  view.lowPower = batterySaver();
  view.setPageColor(pageColor());
  view.setZoom(textSize());
  view.onZoom = (level) => setTextSize(level);
  view.headingCache = {
    get: () => keptHeadings<Heading>(paper.attachment.key),
    set: (list) => keepHeadings(paper.attachment.key, list),
  };
  // Pages with no selectable text: a scan, or a text layer Safari failed on.
  const textPages = new Map<number, number>();
  let textWarned = false;
  view.onTextLayer = (pageIndex, chars, error) => {
    if (textWarned) return;
    if (error) {
      textWarned = true;
      return toast(
        `Text on page ${pageIndex + 1} could not be prepared for selecting: ${error}`,
      );
    }
    textPages.set(pageIndex, chars);
    const counts = [...textPages.values()];
    if (counts.some((n) => n > 40)) return void (textWarned = true);
    if (counts.length >= Math.min(3, view.numPages)) {
      textWarned = true;
      readPane.prepend(
        h(
          "p",
          { class: "scan-note", role: "status" },
          "This PDF is a scanned image: its pages have no text, so words can't be selected or highlighted (on the Mac too). Running text recognition (OCR) on it makes it selectable, for example with Preview's or Adobe's OCR, then replace the file in Zotero.",
        ),
      );
    }
  };
  let rail: Rail | undefined;
  let annotations: Mark[] = [];
  const versions = new Map<string, number>();
  // Highlights made offline get their real Zotero keys once sent.
  const onSynced = (event: Event) => {
    const real = (
      event as CustomEvent<{
        realKeys: Record<string, { key: string; version: number }>;
      }>
    ).detail.realKeys;
    let changed = false;
    for (const mark of annotations) {
      const found = real[mark.key];
      if (!found) continue;
      mark.key = found.key;
      versions.set(found.key, found.version);
      changed = true;
    }
    if (changed) {
      view.setMarks(annotations);
      rail?.setMarks(annotations);
    }
  };
  window.addEventListener("zotero-synced", onSynced);

  // ---- Reading position shared with Zotero on the Mac ----
  let syncTimer: number | undefined;
  let pageToSync: number | undefined;
  let opened = false;
  const flushPageSync = () => {
    window.clearTimeout(syncTimer);
    if (pageToSync === undefined || !opened) return;
    const page = pageToSync;
    pageToSync = undefined;
    void saveSyncedPage(attachmentKey, page)
      .then((version) => {
        if (version) setPageVersion(attachmentKey, version);
      })
      .catch(() => {
        /* Offline or read-only key: the iPad still remembers the page. */
      });
  };
  const queuePageSync = (page: number) => {
    pageToSync = page;
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(flushPageSync, 4000);
  };
  const onHide = () => {
    if (document.hidden) flushPageSync();
  };
  document.addEventListener("visibilitychange", onHide);
  /**
   * Opens on the page Zotero last synced when it changed since this iPad
   * last saw it (you read on in Zotero on the Mac), else where you stopped
   * here.
   */
  const openWhereLeftOff = async () => {
    const synced = await Promise.race([
      fromMac,
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 4000)),
    ]);
    const known = pageVersion(attachmentKey);
    if (
      synced &&
      synced.page < view.numPages &&
      (known === undefined || synced.version > known)
    ) {
      setPageVersion(attachmentKey, synced.version);
      if (synced.page !== view.currentPage()) {
        view.scrollToPage(synced.page);
        toast(
          `Opened on p. ${view.pageLabel(synced.page)}, where you stopped in Zotero on your Mac.`,
        );
      }
    }
    opened = true;
  };

  const cleanup = () => {
    void pad?.close();
    endChip?.remove();
    flushPageSync();
    closeSearch();
    window.removeEventListener("zotero-synced", onSynced);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("visibilitychange", onHide);
    document.removeEventListener("selectionchange", onSelection);
    scroller.removeEventListener("touchend", onLift);
    closeRing();
    closeCards();
    rail?.destroy();
    view.destroy();
  };

  let kids: Item[];
  try {
    kids = await children(paper.attachment.key);
  } catch (error) {
    status.className = "error";
    status.textContent = errorText(error);
    return;
  }
  const attachmentKey = paper.attachment.key;
  // Where you stopped on the Mac (Zotero syncs it), asked for while the
  // PDF loads.
  const fromMac = syncedPage(attachmentKey).catch(() => undefined);
  const zoteroName = String(
    paper.attachment.data.filename ||
      (paper.attachment.data.path ?? "").split(/[\\/]/).pop() ||
      "",
  ).replace(/^attachments:/, "");
  let file: ArrayBuffer;
  let fromFiles = false;
  const saved = await savedPDF(attachmentKey);
  if (saved) {
    // Picked from Files before and kept on this iPad.
    file = saved.data;
    fromFiles = true;
  } else {
    try {
      if (options.pick) throw new Error("Choose this paper's PDF again.");
      if (storageBlocked() && !options.download)
        throw new Error(
          "Zotero's file storage doesn't let this app download PDFs, so open this paper's PDF from Files once.",
        );
      file = await pdfFile(attachmentKey);
      setStorageBlocked(false);
    } catch (error) {
      if (
        !options.pick &&
        !(storageBlocked() && !options.download) &&
        !(error instanceof ZoteroError && error.status === 404)
      )
        setStorageBlocked(true);
      // Zotero's storage could not be read from Safari: use the Files app,
      // once; the PDF is kept on this iPad for next time.
      const picked =
        (options.pick
          ? undefined
          : await quietlyFromDrive(zoteroName, (text) => {
              status.className = "loading";
              status.textContent = text;
            })) ??
        (await pickPDF(
          status,
          errorText(error),
          zoteroName,
          openSettings,
          title,
        ));
      file = picked.data;
      fromFiles = true;
      if (!(await savePDF(attachmentKey, picked.name, file.slice(0))))
        toast(
          "Opened, but the iPad would not keep a copy; you'll pick it again next time.",
        );
    }
  }
  try {
    status.className = "loading";
    status.textContent = "Opening…";
    readPane.append(scroller);
    if (railOn()) readPane.classList.add("has-rail");
    await view.open(file);
    status.remove();
    for (const k of kids) versions.set(k.key, k.version);
    annotations = kids.map(toMark).filter((m): m is Mark => !!m);
    view.setMarks(annotations);
    view.scrollToPage(lastPage(paper.attachment.key));
    void openWhereLeftOff();
    if (railOn()) {
      rail = createRail(readPane, view);
      rail.setMarks(annotations);
    }
  } catch (error) {
    status.className = "error";
    status.textContent = `This file could not be opened as a PDF. ${errorText(error)}`;
    return;
  }
  // ---- Your summaries, written by hand ----
  let pad: Pad | undefined;
  let chapters: Chapter[] | undefined;
  /** A book's chapters (none for a paper), found once. */
  const chaptersHere = async (): Promise<Chapter[]> => {
    if (chapters) return chapters;
    if (!isBook(view.numPages)) return (chapters = []);
    const outline = chaptersFrom(await view.headings(), view.numPages);
    chapters = hasChapters(outline)
      ? outline
      : (foundChapters(paper.attachment.key) ?? outline);
    return chapters;
  };
  const paperName = citation || title;
  const startPad = async (summary: Summary) => {
    await pad?.close();
    show("read");
    endChip?.remove();
    const where = summary.chapter
      ? `${summary.chapter} · p. ${summary.pageLabel}`
      : `${paperName} · p. ${summary.pageLabel}`;
    pad = openWritePad(main, summary, {
      where,
      onClose: () => {
        pad = undefined;
        if (current === "notes")
          void renderNotes(notesPane, paper, (s) => void startPad(s));
      },
    });
  };
  /** A new summary for where you are now. */
  const freshSummary = async (pageIndex = view.currentPage()) => {
    const c = chapterAt(await chaptersHere(), pageIndex);
    const pageLabel = view.pageLabel(pageIndex);
    return newSummary({
      attachmentKey: paper.attachment.key,
      parentKey: paper.parent?.key,
      collections: paper.parent ? undefined : paper.attachment.data.collections,
      paper: paperName,
      title: summaryTitle({ chapter: c?.title, pageLabel }),
      chapter: c?.title,
      chapterStart: c?.start,
      pageIndex,
      pageLabel,
    });
  };
  let writeMenu: HTMLElement | undefined;
  /**
   * The Write button: straight to a new page of paper, or, when you already
   * wrote about this chapter (or this paper), a choice to go on with it.
   */
  const openWrite = async () => {
    if (pad) return void pad.close();
    writeMenu?.remove();
    const here = view.currentPage();
    const c = chapterAt(await chaptersHere(), here);
    const mine = (await summariesFor(paper.attachment.key)).filter((s) =>
      c ? s.chapterStart === c.start : true,
    );
    if (!mine.length) return void startPad(await freshSummary(here));
    const menu = h(
      "div",
      { class: "write-menu", role: "menu" },
      button(
        `＋ New summary at p. ${view.pageLabel(here)}`,
        async () => {
          menu.remove();
          void startPad(await freshSummary(here));
        },
        { class: "primary", role: "menuitem" },
      ),
      h("b", { class: "menu-head" }, "Or carry on with"),
      ...mine.slice(0, 4).map((s) =>
        button(
          `${s.chapter ?? "Summary"} · p. ${s.pageLabel}`,
          () => {
            menu.remove();
            void startPad(s);
          },
          { role: "menuitem", class: "write-menu-item" },
        ),
      ),
    );
    writeMenu = menu;
    top.append(menu);
    const r = writeButton.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 300))}px`;
    const outside = (e: Event) => {
      if (
        menu.contains(e.target as Node) ||
        writeButton.contains(e.target as Node)
      )
        return;
      menu.remove();
      document.removeEventListener("pointerdown", outside, true);
    };
    document.addEventListener("pointerdown", outside, true);
  };

  // At the end of a chapter (or of a paper), a small offer to write.
  let endChip: HTMLElement | undefined;
  let lastSeen = -1;
  const offered = new Set<string>();
  const offerAtEnd = async (page: number) => {
    const before = lastSeen;
    lastSeen = page;
    if (pad || before < 0 || page <= before || !view.numPages) return;
    const list = await chaptersHere();
    const c = list.length ? chapterAt(list, page) : undefined;
    const end = c ? c.end : view.numPages - 1;
    // Only on reaching the last page, reading forward.
    if (page !== end || before >= end) return;
    const id = c ? `c${c.start}` : "paper";
    if (offered.has(id)) return;
    offered.add(id);
    const mine = await summariesFor(paper.attachment.key);
    if (mine.some((s) => (c ? s.chapterStart === c.start : true))) return;
    endChip?.remove();
    const chip = h(
      "div",
      { class: "end-chip", role: "status" },
      h(
        "span",
        {},
        c
          ? `End of ${c.title}. Sum it up in your own words?`
          : "End of the paper. Sum it up in your own words?",
      ),
      button(
        "✎ Write",
        async () => {
          chip.remove();
          void startPad(await freshSummary(page));
        },
        { class: "primary" },
      ),
      button("Not now", () => chip.remove(), { class: "link" }),
    );
    endChip = chip;
    readPane.append(chip);
    window.setTimeout(() => chip.remove(), 15000);
  };

  const updateWhere = (page: number) => {
    where.textContent = `${citation ? `${citation} · ` : ""}p. ${view.pageLabel(page)} / ${view.numPages}`;
    setLastPage(paper.attachment.key, page);
    queuePageSync(page);
    void offerAtEnd(page);
  };
  view.onPageChange = updateWhere;
  updateWhere(view.currentPage());
  if (fromFiles)
    top.querySelector(".title-block")?.append(
      button(
        "Wrong PDF? Choose another",
        async () => {
          if (
            !confirm(
              "Forget the PDF kept for this paper and choose it again from Files?",
            )
          )
            return;
          await forgetPDF(attachmentKey);
          cleanup();
          void openReader(root, paper, goBack, openSettings, { pick: true });
        },
        { class: "link change-pdf" },
      ),
    );
  show(current);

  // ---- The color ring on a selection ----
  let ring: HTMLElement | undefined;
  let selectionTimer: number | undefined;
  function closeRing() {
    ring?.remove();
    ring = undefined;
  }
  function onSelection() {
    window.clearTimeout(selectionTimer);
    // While the Pencil is still drawing, wait for it to lift.
    if (view.penDrawing) return closeRing();
    selectionTimer = window.setTimeout(() => {
      const selected = view.selection();
      if (!selected) return closeRing();
      openRing(selected);
    }, 280);
  }
  document.addEventListener("selectionchange", onSelection);
  // Lifting the finger after selecting: show the ring straight away instead
  // of waiting for the selection to settle.
  const onLift = (event: Event) => {
    if (ring?.contains(event.target as Node)) return;
    setTimeout(() => {
      if (view.penDrawing) return;
      const selected = view.selection();
      if (!selected) return;
      window.clearTimeout(selectionTimer);
      openRing(selected);
    }, 60);
  };
  scroller.addEventListener("touchend", onLift);
  view.onPenSelection = () => {
    window.clearTimeout(selectionTimer);
    const selected = view.selection();
    if (selected) openRing(selected);
  };

  const openRing = (selected: Selected) => {
    closeRing();
    const el = h("div", {
      class: "ring",
      role: "toolbar",
      "aria-label": "Highlight colors",
    });
    for (const c of COLORS) {
      const dot = h(
        "button",
        { class: "dot", title: c.label, "aria-label": c.label },
        h("i", {}),
        h("span", {}, c.short),
      );
      onPress(dot, () => void choose(c.id, selected));
      dot.style.setProperty("--dot", c.color);
      el.append(dot);
    }
    const explain = h("button", { class: "explain" }, "Explain");
    onPress(explain, () => {
      closeRing();
      window.getSelection()?.removeAllRanges();
      showCard({
        view,
        target: selected,
        mode: "explain",
        title,
        authors,
        onSettings: openSettings,
      });
    });
    el.append(explain);
    // Below the selection (iPadOS shows its own menu above it).
    const below = selected.box.bottom + 14;
    const fits = below + 60 < window.innerHeight;
    const wanted = fits ? below : selected.box.top - 66;
    // Always somewhere on screen, even for a selection scrolled out of view.
    el.style.top = `${Math.min(Math.max(70, wanted), window.innerHeight - 70)}px`;
    document.body.append(el);
    el.style.left = `${Math.min(
      Math.max(8, selected.box.left),
      window.innerWidth - el.offsetWidth - 8,
    )}px`;
    ring = el;
  };

  // A highlight shows the moment a color is tapped; saving to Zotero
  // happens behind it, and it is taken away again if the save fails.
  let pendingCount = 0;
  const showNow = (mark: Mark) => {
    annotations.push(mark);
    view.setMarks(annotations, [mark.pageIndex]);
    rail?.setMarks(annotations);
  };
  const settle = (tempKey: string, saved: Item | undefined) => {
    const mark = annotations.find((m) => m.key === tempKey);
    if (!mark) return;
    if (saved) {
      versions.set(saved.key, saved.version);
      mark.key = saved.key;
    } else {
      annotations = annotations.filter((m) => m !== mark);
      view.setMarks(annotations, [mark.pageIndex]);
      rail?.setMarks(annotations);
    }
  };

  const choose = async (id: string, selected: Selected) => {
    closeRing();
    window.getSelection()?.removeAllRanges();
    const color = COLORS.find((c) => c.id === id)!.color;
    const tempKey = `pending:${++pendingCount}`;
    try {
      if (id === "note") {
        const text = await askNote();
        if (text === undefined) return;
        const top = Math.max(...selected.rects.map((r) => r[3]));
        const rects = [[10, top - 22, 32, top]];
        showNow({
          key: tempKey,
          type: "note",
          color,
          pageIndex: selected.pageIndex,
          rects,
          text: "",
          comment: text,
        });
        const saved = await createItem({
          itemType: "annotation",
          parentItem: paper.attachment.key,
          annotationType: "note",
          annotationComment: text,
          annotationColor: color,
          annotationPageLabel: selected.pageLabel,
          annotationSortIndex: selected.sortIndex,
          annotationPosition: JSON.stringify({
            pageIndex: selected.pageIndex,
            rects,
          }),
          tags: [],
        } as never).catch((error) => {
          settle(tempKey, undefined);
          throw error;
        });
        settle(tempKey, saved);
        return toast(
          waitingKey(saved.key)
            ? "No internet: sticky note kept on this iPad. It goes to Zotero when you're back online."
            : "Sticky note saved to Zotero",
        );
      }
      showNow({
        key: tempKey,
        type: "highlight",
        color,
        pageIndex: selected.pageIndex,
        rects: selected.rects,
        text: selected.text,
        comment: "",
      });
      const isWord = id === "word" && isTerm(selected.text);
      if (isWord)
        // A word to remember: start looking it up while the highlight saves.
        showCard({
          view,
          target: selected,
          mode: "define",
          title,
          onSettings: openSettings,
        });
      const definition = isWord
        ? defineWord(view, selected, title).catch(() => undefined)
        : undefined;
      const saved = await createItem({
        itemType: "annotation",
        parentItem: paper.attachment.key,
        annotationType: "highlight",
        annotationText: selected.text,
        annotationComment: "",
        annotationColor: color,
        annotationPageLabel: selected.pageLabel,
        annotationSortIndex: selected.sortIndex,
        annotationPosition: JSON.stringify({
          pageIndex: selected.pageIndex,
          rects: selected.rects,
        }),
        tags: [],
      } as never).catch((error) => {
        settle(tempKey, undefined);
        throw error;
      });
      settle(tempKey, saved);
      toast(
        waitingKey(saved.key)
          ? `No internet: ${(labelOf(color) ?? "the").toLowerCase()} highlight kept on this iPad. It goes to Zotero when you're back online.`
          : `${labelOf(color)} highlight saved to Zotero`,
      );
      const d = await definition;
      if (d) {
        // Keep the definition on the highlight, as on the Mac.
        try {
          const comment = definitionComment(d);
          const version = await updateItem(
            saved.key,
            versions.get(saved.key) ?? saved.version,
            { annotationComment: comment },
          );
          versions.set(saved.key, version);
          const mark = annotations.find((m) => m.key === saved.key);
          if (mark) mark.comment = comment;
        } catch {
          /* The card shows the definition; the highlight is kept. */
        }
      }
    } catch (error) {
      toast(`Not saved: ${errorText(error)}`);
    }
  };

  // ---- Tapping a highlight ----
  view.onMarkTap = (mark, box) => {
    closeRing();
    closeCards();
    const menu = h("div", { class: "mark-menu", role: "menu" });
    const done = () => {
      menu.remove();
      document.removeEventListener("pointerdown", outside, true);
    };
    const outside = (e: Event) => {
      if (!menu.contains(e.target as Node)) done();
    };
    const kind = labelOf(mark.color);
    if (kind) {
      const swatch = h("i", {});
      swatch.style.background = mark.color;
      menu.append(h("p", { class: "mark-kind" }, swatch, kind));
    }
    if (mark.comment)
      menu.append(h("p", { class: "mark-comment" }, mark.comment));
    const target = {
      pageIndex: mark.pageIndex,
      rects: mark.rects,
      text: mark.text,
    };
    if (mark.text) {
      menu.append(
        button("Explain", () => {
          done();
          showCard({
            view,
            target,
            mode: "explain",
            title,
            authors,
            onSettings: openSettings,
          });
        }),
      );
      if (mark.color.toLowerCase() === WORD_COLOR && isTerm(mark.text))
        menu.append(
          button("Definition", () => {
            done();
            const [plain, inPaper] = mark.comment.split("\nIn this paper: ");
            showCard({
              view,
              target,
              mode: "define",
              title,
              saved: mark.comment
                ? { plain, inPaper: inPaper ?? "" }
                : undefined,
              onSettings: openSettings,
            });
          }),
        );
    }
    menu.append(
      button(
        "Delete",
        async () => {
          done();
          if (mark.key.startsWith("pending:"))
            return toast("Still saving this highlight. Try again in a moment.");
          if (!confirm("Delete this highlight from Zotero?")) return;
          try {
            await deleteItem(mark.key, versions.get(mark.key) ?? 0);
            annotations = annotations.filter((m) => m.key !== mark.key);
            view.setMarks(annotations, [mark.pageIndex]);
            rail?.setMarks(annotations);
            toast("Deleted");
          } catch (error) {
            toast(errorText(error));
          }
        },
        { class: "danger" },
      ),
    );
    menu.style.top = `${Math.min(box.bottom + 8, window.innerHeight - 160)}px`;
    menu.style.left = `${Math.min(Math.max(8, box.left), window.innerWidth - 240)}px`;
    document.body.append(menu);
    setTimeout(
      () => document.addEventListener("pointerdown", outside, true),
      0,
    );
  };
}

/**
 * Shows why the PDF could not be downloaded and lets the reader open the
 * same PDF from the Files app (iCloud Drive, OneDrive, On My iPad…).
 * Highlights made on it still save to this Zotero item.
 */
function pickPDF(
  status: HTMLElement,
  reason: string,
  zoteroName: string,
  openSettings: () => void,
  title: string,
): Promise<{ name: string; data: ArrayBuffer }> {
  return new Promise((resolve) => {
    // Straight from Google Drive (for PDFs a Zotero plugin moved there).
    const say = (text: string) => (note.textContent = text);
    const fromDrive = driveReady()
      ? button(
          "Open from Google Drive",
          async () => {
            fromDrive.disabled = true;
            try {
              const got = await chooseFromDrive(zoteroName, say, title);
              if (got) {
                if (
                  zoteroName &&
                  got.name.toLowerCase() !== zoteroName.toLowerCase() &&
                  !confirm(
                    `In Zotero this paper's file is “${zoteroName}”, and you chose “${got.name}”.\n\nOpen it anyway? Highlights only line up if it is the same version of the paper.`,
                  )
                ) {
                  say("");
                  return;
                }
                resolve(got);
              }
            } catch (error) {
              say(driveProblem(error));
            } finally {
              fromDrive.disabled = false;
            }
          },
          { class: "primary pick-button drive-button" },
        )
      : button("Set up Google Drive…", openSettings, {
          class: "link drive-setup",
        });
    const input = h("input", {
      type: "file",
      accept: "application/pdf,.pdf",
      class: "visually-hidden",
    });
    const note = h("p", { class: "hint" });
    input.addEventListener("change", async () => {
      const chosen = input.files?.[0];
      if (!chosen) return;
      if (
        zoteroName &&
        chosen.name.toLowerCase() !== zoteroName.toLowerCase() &&
        !confirm(
          `In Zotero this paper's file is “${zoteroName}”, and you chose “${chosen.name}”.\n\nOpen it anyway? Highlights only line up if it is the same version of the paper.`,
        )
      ) {
        input.value = "";
        return;
      }
      note.textContent = `Reading ${chosen.name}…`;
      resolve({ name: chosen.name, data: await chosen.arrayBuffer() });
    });
    status.className = "pick-pdf";
    status.replaceChildren(
      h("span", { class: "error-text" }, reason),
      h(
        "label",
        { class: "primary pick-button" },
        "Open the PDF from Files",
        input,
      ),
      fromDrive,
      h(
        "small",
        {},
        zoteroName
          ? `Look for “${zoteroName}” in Google Drive or another place in Files. `
          : "",
        "You only do this once per paper: the app keeps the PDF on this iPad. Your Zotero highlights appear on it, and new ones save to Zotero as usual.",
      ),
      note,
    );
  });
}

/**
 * Runs `act` as soon as a finger or the Pencil touches `el`. With text
 * selected, iPadOS treats the first tap elsewhere as "clear the selection"
 * and the button's click never arrives, so the ring reacts on touch-down
 * (and stops that touch from clearing the selection). A keyboard or a
 * click that did arrive still works, without running twice.
 */
function onPress(el: HTMLElement, act: () => void): void {
  let pressedAt = 0;
  el.addEventListener("pointerdown", (event) => {
    if (event.button > 0) return;
    event.preventDefault();
    event.stopPropagation();
    pressedAt = Date.now();
    act();
  });
  el.addEventListener("touchstart", (event) => event.preventDefault(), {
    passive: false,
  });
  el.addEventListener("click", () => {
    if (Date.now() - pressedAt < 1000) return;
    act();
  });
}

/** A small box for typing a sticky note. */
function askNote(): Promise<string | undefined> {
  return new Promise((resolve) => {
    const area = h("textarea", {
      rows: 4,
      placeholder: "Write your note…",
      "aria-label": "Note",
    });
    const finish = (value: string | undefined) => {
      dialog.remove();
      resolve(value);
    };
    const dialog = h(
      "div",
      { class: "sheet-backdrop" },
      h(
        "div",
        { class: "sheet", role: "dialog", "aria-label": "Sticky note" },
        h("h3", {}, "Sticky note"),
        area,
        h(
          "div",
          { class: "sheet-actions" },
          button("Cancel", () => finish(undefined)),
          button("Save", () => finish(area.value.trim() || undefined), {
            class: "primary",
          }),
        ),
      ),
    );
    document.body.append(dialog);
    area.focus();
  });
}
