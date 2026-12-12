/**
 * The PDF on screen: pages drawn with PDF.js, a text layer for selecting,
 * and your highlights drawn under the text. Rectangles are kept in PDF
 * user space (origin bottom-left, y up), the same space Zotero uses for
 * annotation positions, so highlights made here line up on the Mac.
 */
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { segmentPages, type PageText, type TextRun } from "./shared/segmenter";

pdfjs.GlobalWorkerOptions.workerSrc = "./pdf.worker.min.mjs";
import { recolor, type PageColor } from "./shared/pageColor";
import type { Hit } from "./shared/search";

type PageViewport = ReturnType<PDFPageProxy["getViewport"]>;

export type Mark = {
  key: string;
  type: string;
  color: string;
  pageIndex: number;
  rects: number[][];
  text: string;
  comment: string;
};

export type Selected = {
  pageIndex: number;
  pageLabel: string;
  rects: number[][];
  text: string;
  sortIndex: string;
  /** Where it is on screen, for placing the color ring. */
  box: DOMRect;
};

type PageView = {
  index: number;
  page: PDFPageProxy;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  marks: HTMLElement;
  overlay: HTMLElement;
  textLayer: HTMLElement;
  viewport: PageViewport;
  drawn: boolean;
  drawing?: Promise<void>;
  task?: { cancel(): void };
  textDone: boolean;
};

/** A section of the paper, from the PDF's outline or found in its text. */
export type Heading = {
  title: string;
  depth: number;
  pageIndex: number;
  /** PDF y of the heading's top, when known. */
  y?: number;
};

const pad = (n: number, width: number) =>
  String(Math.max(0, Math.floor(n))).padStart(width, "0");

export class PDFView {
  readonly scroller: HTMLElement;
  private pdf?: PDFDocumentProxy;
  private pages: PageView[] = [];
  private labels: string[] | null = null;
  private marks: Mark[] = [];
  private scale = 1;
  /** Each page's offset in the scrolling content, measured once per layout. */
  private tops: number[] = [];
  private observer?: IntersectionObserver;
  private visible = new Set<number>();
  private texts = new Map<number, Promise<PageText>>();
  onMarkTap?: (mark: Mark, box: DOMRect) => void;
  onPageChange?: (pageIndex: number) => void;
  /** After the pages are laid out again (first open, rotation). */
  onLayout?: () => void;
  /** Reports a page's text layer: how much text it has, or why it failed. */
  onTextLayer?: (pageIndex: number, chars: number, error?: string) => void;
  /** After the Pencil finishes drawing a selection. */
  onPenSelection?: () => void;
  /** Whether sweeping the Pencil over text selects it. */
  penSelects = true;
  /** Battery saver: pages drawn at a lower resolution. */
  lowPower = false;
  private pageColor: PageColor = "original";
  private hits: Hit[] = [];
  private hitCurrent = -1;
  /** Search matches shown on the pages, one of them the current one. */
  setHits(hits: Hit[], current = -1): void {
    const pages = new Set([...this.hits, ...hits].map((h) => h.pageIndex));
    this.hits = hits;
    this.hitCurrent = current;
    for (const i of pages) {
      const p = this.pages[i];
      if (p?.drawn) this.drawMarks(p);
    }
  }
  /** Scrolls a search match to the upper third of the screen. */
  scrollToHit(hit: Hit): void {
    const p = this.pages[hit.pageIndex];
    if (!p || !hit.rects.length) return;
    const b = this.box(hit.pageIndex, hit.rects[0]);
    this.scroller.scrollTop =
      p.el.offsetTop + b.top - this.scroller.clientHeight / 3;
  }
  /** Sepia or dark pages: every page is drawn again in the new colors. */
  setPageColor(color: PageColor): void {
    this.scroller.dataset.pageColor = color;
    if (color === this.pageColor) return;
    this.pageColor = color;
    for (const p of this.pages) {
      p.task?.cancel();
      p.drawn = false;
    }
    this.queue = [];
    // Let cancelled drawings finish first, then draw in the new colors.
    void Promise.allSettled(this.pages.map((p) => p.drawing)).then(() =>
      this.update(),
    );
  }
  /** Sections found earlier for this PDF, and where to keep new ones. */
  headingCache?: {
    get(): Heading[] | undefined;
    set(headings: Heading[]): void;
  };
  private onResize?: () => void;
  private startHolding?: () => void;
  private stopHolding?: () => void;
  private onVisibility?: () => void;
  private gone = false;
  private pen?: {
    id: number;
    x: number;
    y: number;
    moved: boolean;
    anchor?: Range;
  };

  constructor(container: HTMLElement) {
    this.scroller = container;
    this.scroller.classList.add("pdf-scroller");
    this.scroller.addEventListener("click", (e) => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) return;
      this.tapAt(e.clientX, e.clientY, e.target as Element);
    });
    this.listenForPencil();
    this.listenForPinch();
    let resizeTimer: number | undefined;
    this.onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => void this.relayout(), 300);
    };
    window.addEventListener("resize", this.onResize);
    // In the background (another app, or the iPad asleep) nothing is drawn;
    // drawing picks up again when the reader comes back.
    this.onVisibility = () => {
      if (!document.hidden) this.update();
    };
    document.addEventListener("visibilitychange", this.onVisibility);
    let frame = 0;
    this.scroller.addEventListener(
      "scroll",
      () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          this.reportPage();
        });
      },
      { passive: true },
    );
  }

  get numPages(): number {
    return this.pdf?.numPages ?? 0;
  }

  async open(data: ArrayBuffer): Promise<void> {
    this.pdf = await pdfjs.getDocument({ data, isEvalSupported: false })
      .promise;
    this.labels = await this.pdf.getPageLabels().catch(() => null);
    // All pages at once: the worker answers in parallel instead of one by one.
    const pdf = this.pdf;
    const pages = await Promise.all(
      Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)),
    );
    this.build(pages);
  }

  pageLabel(index: number): string {
    return this.labels?.[index] || String(index + 1);
  }

  private fitScale(pages: PDFPageProxy[]): number {
    const widest = Math.max(
      ...pages.map((p) => p.getViewport({ scale: 1 }).width),
      1,
    );
    const room = Math.max(this.scroller.clientWidth - 32, 200);
    const fit = Math.min(Math.max(room / widest, 0.5), 2.5);
    return fit * this.zoom;
  }

  private zoom = 1;
  /** Text size: 1 fits the page to the screen's width; up to 3 times. */
  get zoomLevel(): number {
    return this.zoom;
  }
  /**
   * Draws the pages again at a new size, keeping the point under `at`
   * (screen coordinates; the middle of the screen if not given) in place.
   */
  setZoom(level: number, at?: { x: number; y: number }): void {
    const next = Math.min(Math.max(Math.round(level * 20) / 20, 1), 3);
    if (Math.abs(next - this.zoom) < 0.01 && this.pages.length) return;
    this.zoom = next;
    if (this.pages.length) void this.relayout(at);
  }

  private build(pages: PDFPageProxy[]): void {
    this.observer?.disconnect();
    this.scroller.textContent = "";
    this.visible.clear();
    this.scale = this.fitScale(pages);
    this.pages = pages.map((page, index) => {
      const viewport = page.getViewport({ scale: this.scale });
      const el = document.createElement("div");
      el.className = "pdf-page";
      el.dataset.page = String(index);
      el.style.width = `${Math.floor(viewport.width)}px`;
      el.style.height = `${Math.floor(viewport.height)}px`;
      el.style.setProperty("--scale-factor", String(this.scale));
      const canvas = document.createElement("canvas");
      // Empty until drawn (a new canvas is 300×150 pixels otherwise).
      canvas.width = 0;
      canvas.height = 0;
      const marks = document.createElement("div");
      marks.className = "pdf-marks";
      const textLayer = document.createElement("div");
      textLayer.className = "textLayer";
      const overlay = document.createElement("div");
      overlay.className = "pdf-overlay";
      el.append(canvas, marks, textLayer, overlay);
      this.scroller.append(el);
      return {
        index,
        page,
        el,
        canvas,
        marks,
        overlay,
        textLayer,
        viewport,
        drawn: false,
        textDone: false,
      };
    });
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) this.visible.add(index);
          else this.visible.delete(index);
        }
        this.update();
      },
      { root: this.scroller, rootMargin: "600px 0px" },
    );
    for (const p of this.pages) this.observer.observe(p.el);
    this.tops = this.pages.map((p) => p.el.offsetTop);
    this.onLayout?.();
  }

  private async relayout(at?: { x: number; y: number }): Promise<void> {
    if (!this.pages.length) return;
    const next = this.fitScale(this.pages.map((p) => p.page));
    if (Math.abs(next - this.scale) < 0.02) return;
    // The page under the point and where on it, to keep it there.
    const box = this.scroller.getBoundingClientRect();
    const px = (at?.x ?? box.left + box.width / 2) - box.left;
    const py = (at?.y ?? box.top + box.height / 3) - box.top;
    const contentY = this.scroller.scrollTop + py;
    const index = this.pageAtY(contentY);
    const old = this.pages[index];
    const fy = (contentY - old.el.offsetTop) / old.el.offsetHeight;
    const fx =
      (this.scroller.scrollLeft + px - old.el.offsetLeft) / old.el.offsetWidth;
    for (const p of this.pages) p.task?.cancel();
    this.build(this.pages.map((p) => p.page));
    const page = this.pages[index];
    this.scroller.scrollTop =
      page.el.offsetTop + fy * page.el.offsetHeight - py;
    this.scroller.scrollLeft =
      page.el.offsetLeft + fx * page.el.offsetWidth - px;
  }

  /** The page at a height in the scrolling content. */
  private pageAtY(y: number): number {
    let lo = 0,
      hi = this.tops.length - 1,
      found = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.tops[mid] <= y) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  }

  /**
   * Draws pages near the screen, one at a time and the visible ones first,
   * and frees (or stops drawing) the canvases of far ones. Drawing several
   * pages at once made scrolling stutter on the iPad.
   */
  private update(): void {
    const near = [...this.visible].sort((a, b) => a - b);
    if (!near.length) return;
    const lo = near[0] - 1,
      hi = near[near.length - 1] + 1;
    for (const p of this.pages) {
      if (p.index >= lo - 2 && p.index <= hi + 2) continue;
      p.task?.cancel();
      if (p.drawn) {
        p.canvas.width = 0;
        p.canvas.height = 0;
        p.drawn = false;
      }
    }
    const order = [...near, lo, hi].filter(
      (i, k, all) => i >= 0 && i < this.pages.length && all.indexOf(i) === k,
    );
    this.queue = order.map((i) => this.pages[i]).filter((p) => !p.drawn);
    void this.pump();
  }
  private queue: PageView[] = [];
  private pumping = false;
  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      let next: PageView | undefined;
      while (!document.hidden && !this.gone && (next = this.queue.shift()))
        await this.draw(next).catch(() => {});
    } finally {
      this.pumping = false;
    }
  }

  private draw(p: PageView): Promise<void> {
    if (p.drawn) return Promise.resolve();
    if (p.drawing) return p.drawing;
    p.drawing = (async () => {
      // The iPad's screen has 2 pixels per point; battery saver draws 1.25,
      // under half the pixels, a little softer.
      // Large pages (zoomed in) are drawn at fewer pixels per point: iPad
      // Safari refuses canvases over about 16 million pixels.
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        this.lowPower ? 1.25 : 2,
        Math.sqrt(14e6 / Math.max(1, p.viewport.width * p.viewport.height)),
      );
      p.canvas.width = Math.floor(p.viewport.width * ratio);
      p.canvas.height = Math.floor(p.viewport.height * ratio);
      p.canvas.style.width = `${Math.floor(p.viewport.width)}px`;
      p.canvas.style.height = `${Math.floor(p.viewport.height)}px`;
      const context = p.canvas.getContext("2d")!;
      const task = p.page.render({
        canvasContext: context,
        viewport: p.viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      });
      p.task = task;
      try {
        await task.promise;
      } catch {
        // Cancelled because it scrolled far away: draw it again when near.
        p.canvas.width = 0;
        p.canvas.height = 0;
        return;
      } finally {
        p.task = undefined;
      }
      if (this.pageColor !== "original") {
        // Recolored once here, so scrolling costs nothing extra.
        try {
          const { width, height } = p.canvas;
          const image = context.getImageData(0, 0, width, height);
          recolor(image.data, this.pageColor);
          context.putImageData(image, 0, 0);
        } catch (error) {
          console.error("Page color:", error);
        }
      }
      if (!p.textDone) {
        p.textDone = true;
        try {
          const layer = new pdfjs.TextLayer({
            textContentSource: p.page.streamTextContent(),
            container: p.textLayer,
            viewport: p.viewport,
          });
          await layer.render();
          this.onTextLayer?.(
            p.index,
            (p.textLayer.textContent ?? "").replace(/\s+/g, "").length,
          );
        } catch (error) {
          this.onTextLayer?.(
            p.index,
            0,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
      p.drawn = true;
      this.drawMarks(p);
    })().finally(() => {
      p.drawing = undefined;
    });
    return p.drawing;
  }

  /**
   * Shows these highlights. With `pages`, only those pages are redrawn,
   * so adding one highlight to a long book stays instant.
   */
  setMarks(marks: Mark[], pages?: number[]): void {
    this.marks = marks;
    if (pages) {
      for (const i of new Set(pages))
        if (this.pages[i]) this.drawMarks(this.pages[i]);
      return;
    }
    for (const p of this.pages) this.drawMarks(p);
  }

  /** A PDF rect as a box in the page element, in CSS pixels. */
  box(pageIndex: number, rect: number[]) {
    const p = this.pages[pageIndex];
    const [x1, y1, x2, y2] = p.viewport.convertToViewportRectangle(rect);
    return {
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    };
  }

  private drawMarks(p: PageView): void {
    p.marks.textContent = "";
    for (const mark of this.marks) {
      if (mark.pageIndex !== p.index) continue;
      for (const rect of mark.rects) {
        const b = this.box(p.index, rect);
        const el = document.createElement("div");
        el.className = `pdf-mark pdf-mark-${mark.type}`;
        el.style.left = `${b.left}px`;
        el.style.top = `${b.top}px`;
        el.style.width = `${Math.max(b.width, mark.type === "note" ? 22 : 2)}px`;
        el.style.height = `${Math.max(b.height, mark.type === "note" ? 22 : 2)}px`;
        el.style.setProperty("--mark", mark.color || "#ffd400");
        p.marks.append(el);
        if (mark.type === "note") break;
      }
    }
    this.hits.forEach((hit, n) => {
      if (hit.pageIndex !== p.index) return;
      for (const rect of hit.rects) {
        const b = this.box(p.index, rect);
        const el = document.createElement("div");
        el.className = `pdf-hit${n === this.hitCurrent ? " current" : ""}`;
        el.style.left = `${b.left - 1}px`;
        el.style.top = `${b.top}px`;
        el.style.width = `${b.width + 2}px`;
        el.style.height = `${b.height}px`;
        p.marks.append(el);
      }
    });
  }

  /** The highlight under a tap, if any. */
  private tapAt(clientX: number, clientY: number, target: Element): void {
    const pageEl = target.closest?.(".pdf-page") as HTMLElement | null;
    if (!pageEl || target.closest(".pdf-overlay > *")) return;
    const index = Number(pageEl.dataset.page);
    const r = pageEl.getBoundingClientRect();
    const x = clientX - r.left,
      y = clientY - r.top;
    for (const mark of [...this.marks].reverse()) {
      if (mark.pageIndex !== index) continue;
      const hit = mark.rects.some((rect) => {
        const b = this.box(index, rect);
        const slack = mark.type === "note" ? 14 : 3;
        return (
          x >= b.left - slack &&
          x <= b.left + Math.max(b.width, 22) + slack &&
          y >= b.top - slack &&
          y <= b.top + Math.max(b.height, mark.type === "note" ? 22 : 0) + slack
        );
      });
      if (hit) {
        const first = this.box(index, mark.rects[0]);
        this.onMarkTap?.(
          mark,
          new DOMRect(
            r.left + first.left,
            r.top + first.top,
            first.width,
            first.height,
          ),
        );
        return;
      }
    }
  }

  /** The current text selection in PDF terms, or null. */
  selection(): Selected | null {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount)
      return null;
    const range = selection.getRangeAt(0);
    const startEl =
      range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
    const pageEl = startEl?.closest(".pdf-page") as HTMLElement | null;
    if (!pageEl) return null;
    const index = Number(pageEl.dataset.page);
    const p = this.pages[index];
    const pr = pageEl.getBoundingClientRect();
    // One rect per line, only on the page where the selection starts.
    const lines: { l: number; t: number; r: number; b: number }[] = [];
    for (const cr of range.getClientRects()) {
      if (cr.width < 1 || cr.height < 1) continue;
      if (cr.top < pr.top - 2 || cr.bottom > pr.bottom + 2) continue;
      const box = {
        l: cr.left - pr.left,
        t: cr.top - pr.top,
        r: cr.right - pr.left,
        b: cr.bottom - pr.top,
      };
      const same = lines.find(
        (line) =>
          Math.abs(line.t - box.t) < box.b - box.t &&
          Math.abs(line.b - box.b) < box.b - box.t,
      );
      if (same) {
        same.l = Math.min(same.l, box.l);
        same.r = Math.max(same.r, box.r);
        same.t = Math.min(same.t, box.t);
        same.b = Math.max(same.b, box.b);
      } else lines.push(box);
    }
    if (!lines.length) return null;
    lines.sort((a, b) => a.t - b.t || a.l - b.l);
    const rects = lines.map((line) => {
      const [x1, y1] = p.viewport.convertToPdfPoint(line.l, line.b);
      const [x2, y2] = p.viewport.convertToPdfPoint(line.r, line.t);
      return [
        Math.min(x1, x2),
        Math.min(y1, y2),
        Math.max(x1, x2),
        Math.max(y1, y2),
      ].map((v) => Math.round(v * 1000) / 1000);
    });
    const text = selection.toString().replace(/\s+/g, " ").trim();
    if (!text) return null;
    const pageHeight = p.page.view[3] - p.page.view[1];
    const top = pageHeight - Math.max(...rects.map((r) => r[3]));
    const pageText = p.textLayer.textContent ?? "";
    const offset = Math.max(0, pageText.indexOf(text.slice(0, 30)));
    const first = lines[0];
    const last = lines[lines.length - 1];
    return {
      pageIndex: index,
      pageLabel: this.pageLabel(index),
      rects,
      text,
      sortIndex: `${pad(index, 5)}|${pad(offset, 6)}|${pad(top, 5)}`,
      box: new DOMRect(
        pr.left + Math.min(...lines.map((l) => l.l)),
        pr.top + first.t,
        Math.max(...lines.map((l) => l.r)) - Math.min(...lines.map((l) => l.l)),
        last.b - first.t,
      ),
    };
  }

  /** Positioned text of a page, for paragraphs and the quiz. */
  pageText(index: number): Promise<PageText> {
    let cached = this.texts.get(index);
    if (!cached) {
      cached = (async () => {
        const page = this.pages[index].page;
        const content = await page.getTextContent();
        const runs: TextRun[] = [];
        for (const item of content.items as any[]) {
          const t = item.transform as number[] | undefined;
          if (!item.str || !t) continue;
          const [a, b, c, d, e, f] = t;
          if (
            Math.abs(b) > Math.abs(a) * 0.2 ||
            Math.abs(c) > Math.abs(d) * 0.2
          )
            continue;
          runs.push({
            str: String(item.str),
            x: e,
            y: f,
            w: Number(item.width) || 0,
            h: Math.abs(d) || Number(item.height) || 0,
          });
        }
        const [x0, y0, x1, y1] = page.view;
        return { pageIndex: index, width: x1 - x0, height: y1 - y0, runs };
      })();
      this.texts.set(index, cached);
    }
    return cached;
  }

  /** A layer over a page for cards, in that page's CSS pixels. */
  overlay(index: number): HTMLElement {
    return this.pages[index].overlay;
  }

  /**
   * Apple Pencil: a sweep over text selects it at once (no long-press) and
   * a tap opens a highlight, while a finger keeps scrolling. iPadOS marks
   * Pencil touches as "stylus"; stopping only those touches keeps the page
   * from scrolling under the Pencil.
   */
  private listenForPencil(): void {
    const isStylus = (e: TouchEvent) =>
      [...e.changedTouches].some(
        (t) => (t as Touch & { touchType?: string }).touchType === "stylus",
      );
    const onPage = (e: Event) =>
      !!(e.target as Element).closest?.(".pdf-page") &&
      !(e.target as Element).closest(".pdf-overlay > *");
    // The Pencil selects when it lands on words; on a margin or the space
    // between paragraphs it scrolls like a finger. A few points above and
    // below count, so landing between two lines of text still selects.
    const onWords = (x: number, y: number) =>
      [0, -7, 7].some((dy) => {
        const el = document.elementFromPoint(x, y + dy);
        return (
          !!el &&
          el.tagName === "SPAN" &&
          !!el.closest(".textLayer") &&
          !!el.textContent?.trim()
        );
      });
    this.scroller.addEventListener(
      "touchstart",
      (e) => {
        if (!this.penSelects || !isStylus(e) || !onPage(e)) return;
        const t = e.changedTouches[0];
        if (onWords(t.clientX, t.clientY)) e.preventDefault();
      },
      { passive: false },
    );
    // Listening to every touch move without "passive" makes each finger
    // scroll wait for this page's script, so it is only listened to while
    // the Pencil draws.
    const holdStill = (e: TouchEvent) => {
      if (this.pen && isStylus(e)) e.preventDefault();
    };
    this.stopHolding = () =>
      this.scroller.removeEventListener("touchmove", holdStill);
    this.startHolding = () =>
      this.scroller.addEventListener("touchmove", holdStill, {
        passive: false,
      });
    this.scroller.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "pen" || !this.penSelects || !onPage(e)) return;
      if (!onWords(e.clientX, e.clientY)) return;
      e.preventDefault();
      this.pen = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      this.startHolding?.();
      this.scroller.classList.add("pen-drawing");
    });
    // The Pencil reports up to 240 moves a second; the selection only needs
    // updating once per screen refresh, from the latest point.
    let penFrame = 0;
    let penPoint = { x: 0, y: 0 };
    const extend = () => {
      penFrame = 0;
      const pen = this.pen;
      if (!pen?.anchor) return;
      const end = caretAt(penPoint.x, penPoint.y, "end");
      if (end) selectBetween(pen.anchor, end);
    };
    this.scroller.addEventListener("pointermove", (e) => {
      const pen = this.pen;
      if (!pen || e.pointerId !== pen.id) return;
      if (!pen.moved && Math.hypot(e.clientX - pen.x, e.clientY - pen.y) < 6)
        return;
      if (!pen.moved) {
        pen.moved = true;
        pen.anchor = caretAt(pen.x, pen.y, "start");
      }
      penPoint = { x: e.clientX, y: e.clientY };
      if (!penFrame) penFrame = requestAnimationFrame(extend);
    });
    const finish = (e: PointerEvent) => {
      const pen = this.pen;
      if (!pen || e.pointerId !== pen.id) return;
      if (penFrame) {
        // Apply the last movement before finishing.
        cancelAnimationFrame(penFrame);
        if (pen.moved) {
          penPoint = { x: e.clientX, y: e.clientY };
          extend();
        }
      }
      this.pen = undefined;
      this.stopHolding?.();
      this.scroller.classList.remove("pen-drawing");
      if (e.type === "pointercancel") return;
      if (!pen.moved) {
        window.getSelection()?.removeAllRanges();
        const target = document.elementFromPoint(e.clientX, e.clientY);
        if (target) this.tapAt(e.clientX, e.clientY, target);
        return;
      }
      if (this.selection()) this.onPenSelection?.();
    };
    this.scroller.addEventListener("pointerup", finish);
    this.scroller.addEventListener("pointercancel", finish);
  }

  /**
   * Two-finger pinch: the pages grow or shrink under the fingers straight
   * away (a cheap stretch), and are drawn again sharply when they lift.
   * Safari's own page zoom is turned off for the pages in the CSS
   * (touch-action), so these touches come here.
   */
  private listenForPinch(): void {
    let pinch: { d0: number; x: number; y: number; scale: number } | undefined;
    const spread = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const middle = (t: TouchList) => ({
      x: (t[0].clientX + t[1].clientX) / 2,
      y: (t[0].clientY + t[1].clientY) / 2,
    });
    this.scroller.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 2) return;
        const m = middle(e.touches);
        pinch = { d0: spread(e.touches) || 1, ...m, scale: 1 };
        const box = this.scroller.getBoundingClientRect();
        this.scroller.style.transformOrigin = `${m.x - box.left}px ${m.y - box.top}px`;
      },
      { passive: true },
    );
    this.scroller.addEventListener(
      "touchmove",
      (e) => {
        if (!pinch || e.touches.length !== 2) return;
        const wanted = this.zoom * (spread(e.touches) / pinch.d0);
        pinch.scale = Math.min(Math.max(wanted, 1), 3) / this.zoom;
        this.scroller.style.transform = `scale(${pinch.scale})`;
      },
      { passive: true },
    );
    const end = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const { x, y, scale } = pinch;
      pinch = undefined;
      this.scroller.style.transform = "";
      if (Math.abs(scale - 1) > 0.04) {
        this.setZoom(this.zoom * scale, { x, y });
        this.onZoom?.(this.zoom);
      }
    };
    this.scroller.addEventListener("touchend", end);
    this.scroller.addEventListener("touchcancel", end);
  }
  /** After a pinch changed the text size. */
  onZoom?: (level: number) => void;

  /** True while the Pencil is drawing a selection. */
  get penDrawing(): boolean {
    return !!this.pen?.moved;
  }

  /** Where a page, or a PDF y on it, sits in the scrolling content. */
  docY(pageIndex: number, pdfY?: number): number {
    const p = this.pages[pageIndex];
    if (!p) return 0;
    const top = this.tops[pageIndex] ?? p.el.offsetTop;
    if (pdfY === undefined) return top;
    const [, y] = p.viewport.convertToViewportPoint(0, pdfY);
    return top + Math.max(0, Math.min(p.viewport.height, y));
  }

  /** Scrolls a PDF rect into view, a third of the way down, and flashes it. */
  scrollToRect(pageIndex: number, rect: number[]): void {
    const p = this.pages[pageIndex];
    if (!p) return;
    const b = this.box(pageIndex, rect);
    this.scroller.scrollTop =
      p.el.offsetTop + b.top - this.scroller.clientHeight / 3;
    const flash = document.createElement("div");
    flash.className = "pdf-flash";
    Object.assign(flash.style, {
      left: `${b.left - 4}px`,
      top: `${b.top - 4}px`,
      width: `${Math.max(b.width, 22) + 8}px`,
      height: `${Math.max(b.height, 22) + 8}px`,
    });
    p.overlay.append(flash);
    setTimeout(() => flash.remove(), 1600);
  }

  /**
   * The paper's sections: the PDF's own outline when it has one, otherwise
   * numbered headings found in the text ("2. Methods", "3.1 Sample").
   */
  private headingsFound?: Promise<Heading[]>;
  /** Found once and shared by the strip and the quiz. */
  headings(): Promise<Heading[]> {
    this.headingsFound ??= (async () => {
      const kept = this.headingCache?.get();
      if (kept) return kept;
      const found = await this.findHeadings();
      this.headingCache?.set(found);
      return found;
    })();
    return this.headingsFound;
  }
  private async findHeadings(): Promise<Heading[]> {
    const pdf = this.pdf;
    if (!pdf) return [];
    const result: Heading[] = [];
    try {
      const outline = (await pdf.getOutline()) ?? [];
      const visit = async (items: typeof outline, depth: number) => {
        for (const item of items) {
          try {
            const dest =
              typeof item.dest === "string"
                ? await pdf.getDestination(item.dest)
                : item.dest;
            if (Array.isArray(dest) && dest.length >= 2) {
              const ref = dest[0];
              const pageIndex =
                typeof ref === "number"
                  ? ref
                  : await pdf.getPageIndex(ref as never);
              const type = (dest[1] as { name?: string })?.name;
              const y =
                type === "XYZ" && typeof dest[3] === "number"
                  ? dest[3]
                  : ["FitH", "FitBH"].includes(type ?? "") &&
                      typeof dest[2] === "number"
                    ? dest[2]
                    : type === "FitR" && typeof dest[5] === "number"
                      ? dest[5]
                      : undefined;
              if (pageIndex >= 0 && pageIndex < pdf.numPages)
                result.push({
                  title: (item.title || "Untitled section").trim(),
                  depth,
                  pageIndex,
                  y,
                });
            }
          } catch {
            /* An external or broken link: skip it, keep its children. */
          }
          if (item.items?.length && depth < 3)
            await visit(item.items, depth + 1);
        }
      };
      await visit(outline, 0);
    } catch {
      /* No readable outline. */
    }
    if (result.length >= 2) return result;
    const texts: PageText[] = [];
    // Read page by page, letting the screen update in between, and only as
    // far as a long book's first chapters.
    for (let i = 0; i < Math.min(this.pages.length, 120); i++) {
      texts.push(await this.pageText(i));
      await new Promise((r) => setTimeout(r, 0));
    }
    const found = segmentPages(texts).filter(
      (b) =>
        b.heading &&
        !b.kind &&
        /[A-Za-z]{3}/.test(b.text) &&
        b.text.length <= 120,
    );
    // Running heads (a book's or chapter's title printed on every page)
    // look like headings; anything repeated on several pages is one. Page
    // numbers printed with them (whole numbers above 9 at either end) are
    // ignored; section numbers like "2" or "3.1" are kept.
    const norm = (t: string) =>
      t
        .toLowerCase()
        .replace(/^\s*\d{2,}\b|\b\d{2,}\s*$/g, "")
        .replace(/[^a-z0-9.]+/g, " ")
        .trim();
    const seen = new Map<string, Set<number>>();
    for (const b of found) {
      const key = norm(b.text);
      if (!seen.has(key)) seen.set(key, new Set());
      seen.get(key)!.add(b.pageIndex);
    }
    return found
      .filter((b) => (seen.get(norm(b.text))?.size ?? 0) < 3)
      .map((b) => {
        const number = b.text.match(/^(\d+(?:\.\d+)*)/)?.[1] ?? "";
        return {
          title: b.text.replace(/\s+/g, " ").trim().slice(0, 90),
          depth: Math.min(2, number ? number.split(".").length - 1 : 0),
          pageIndex: b.pageIndex,
          y: Math.max(...b.rects.map((r) => r[3])),
        };
      });
  }

  scrollToPage(index: number): void {
    const p = this.pages[Math.min(Math.max(index, 0), this.pages.length - 1)];
    if (p) this.scroller.scrollTop = p.el.offsetTop - 8;
  }

  currentPage(): number {
    const middle = this.scroller.scrollTop + this.scroller.clientHeight / 3;
    // Binary search over the measured page tops.
    let lo = 0,
      hi = this.tops.length - 1,
      current = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.tops[mid] <= middle) {
        current = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return current;
  }

  private lastReported = -1;
  /** The page last shown on screen, still known while the PDF is hidden. */
  get lastPage(): number {
    return Math.max(0, this.lastReported);
  }
  private reportPage(): void {
    const page = this.currentPage();
    if (page !== this.lastReported) {
      this.lastReported = page;
      this.onPageChange?.(page);
    }
  }

  destroy(): void {
    this.gone = true;
    this.queue = [];
    for (const p of this.pages) p.task?.cancel();
    this.observer?.disconnect();
    if (this.onResize) window.removeEventListener("resize", this.onResize);
    if (this.onVisibility)
      document.removeEventListener("visibilitychange", this.onVisibility);
    void this.pdf?.destroy();
  }
}

/** A caret at a point in the text layer, snapped to a word's edge. */
function caretAt(
  x: number,
  y: number,
  edge: "start" | "end",
): Range | undefined {
  const range = (
    document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    }
  ).caretRangeFromPoint?.(x, y);
  if (!range) return undefined;
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return undefined;
  if (!(node.parentElement?.closest(".textLayer") ?? null)) return undefined;
  const text = node.textContent ?? "";
  let offset = range.startOffset;
  if (edge === "start")
    while (offset > 0 && /\S/.test(text[offset - 1])) offset--;
  else while (offset < text.length && /\S/.test(text[offset])) offset++;
  const snapped = document.createRange();
  snapped.setStart(node, offset);
  snapped.collapse(true);
  return snapped;
}

/** Selects the text between two carets, whichever comes first. */
function selectBetween(a: Range, b: Range): void {
  const range = document.createRange();
  if (a.compareBoundaryPoints(Range.START_TO_START, b) <= 0) {
    range.setStart(a.startContainer, a.startOffset);
    range.setEnd(b.startContainer, b.startOffset);
  } else {
    // Drawn backwards: widen the word under the anchor to its end.
    const text = a.startContainer.textContent ?? "";
    let end = a.startOffset;
    while (end < text.length && /\S/.test(text[end])) end++;
    const textB = b.startContainer.textContent ?? "";
    let start = b.startOffset;
    while (start > 0 && /\S/.test(textB[start - 1])) start--;
    range.setStart(b.startContainer, start);
    range.setEnd(a.startContainer, end);
  }
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
