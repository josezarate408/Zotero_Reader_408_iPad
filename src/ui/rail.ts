/**
 * The strip on the right: the whole paper mapped onto the screen's height.
 * Long ticks are sections, short ones subsections; coloured marks are your
 * highlights; the shaded band is what is on screen.
 *
 * - Drag it (finger or Pencil) to move through the paper; a bubble names
 *   the section you are passing.
 * - Tap a mark to list its highlights, then tap one to go to it.
 * - Hold the Pencil above it (iPads with Pencil hover), point at it with
 *   a trackpad, or press and hold it with a finger to see section titles.
 */
import { button, h } from "../dom";
import type { Heading, Mark, PDFView } from "../pdfview";
import {
  clusterChips,
  currentHeading,
  railConfig,
  railLabelStack,
  railViewport,
  railY,
  scrollForRail,
  tickLength,
} from "../shared/railModel";

type Placed = Heading & { id: string; docY: number };
type Chip = { id: string; y: number; mark: Mark };

const HOLD_MS = 450;
const MOVE_SLOP = 6;

export type Rail = {
  setMarks(marks: Mark[]): void;
  destroy(): void;
};

export function createRail(host: HTMLElement, view: PDFView): Rail {
  const strip = h("div", {
    class: "rail",
    role: "scrollbar",
    "aria-orientation": "vertical",
    "aria-label": "Whole paper: sections and highlights",
  });
  const ticks = h("div", { class: "rail-ticks" });
  const band = h("div", { class: "rail-band" });
  const chips = h("div", { class: "rail-chips" });
  strip.append(ticks, band, chips);
  const labels = h("div", { class: "rail-labels", hidden: true });
  const bubble = h("div", { class: "rail-bubble", hidden: true });
  host.append(strip, labels, bubble);

  let headings: Placed[] = [];
  let marks: Mark[] = [];
  let groups: { y: number; items: Chip[] }[] = [];
  let popover: HTMLElement | undefined;

  const scroller = view.scroller;
  const railHeight = () => strip.clientHeight;
  const toRail = (docY: number) =>
    railY(docY, scroller.scrollHeight, railHeight());
  const markY = (m: Mark) =>
    view.docY(
      m.pageIndex,
      m.rects.length ? Math.max(...m.rects.map((r) => r[3])) : undefined,
    );

  // ---- Drawing ----
  function drawTicks() {
    ticks.textContent = "";
    for (const hd of headings) {
      const t = h("div", { class: "rail-tick" });
      t.dataset.id = hd.id;
      t.style.top = `${toRail(hd.docY)}px`;
      t.style.width = `${tickLength(hd.depth) + 2}px`;
      ticks.append(t);
    }
  }
  function drawChips() {
    chips.textContent = "";
    const items: Chip[] = marks.map((mark) => ({
      id: mark.key,
      y: toRail(markY(mark)),
      mark,
    }));
    groups = clusterChips(items);
    groups.forEach((g, index) => {
      const colors = [...new Set(g.items.map((c) => c.mark.color))];
      const chip = h(
        "div",
        { role: "button" },
        g.items.length > 1 ? String(g.items.length) : "",
      );
      chip.className = `rail-chip${g.items.length > 1 ? " many" : ""}`;
      chip.style.top = `${Math.max(0, Math.min(railHeight() - railConfig.chipSize, g.y - railConfig.chipSize / 2))}px`;
      chip.style.setProperty("--chip", colors[0] || "#ffd400");
      chip.setAttribute(
        "aria-label",
        `${g.items.length} highlight${g.items.length > 1 ? "s" : ""}`,
      );
      chip.dataset.group = String(index);
      chips.append(chip);
    });
  }
  function drawBand() {
    const v = railViewport(
      scroller.scrollTop,
      scroller.clientHeight,
      scroller.scrollHeight,
      railHeight(),
    );
    band.style.top = `${v.top}px`;
    band.style.height = `${v.height}px`;
    const middle = scroller.scrollTop + scroller.clientHeight / 3;
    const cur = currentHeading(
      headings.map((x) => ({ ...x, y: x.docY })),
      middle,
    );
    for (const t of ticks.children as HTMLCollectionOf<HTMLElement>)
      t.classList.toggle("current", t.dataset.id === cur?.id);
  }
  function redraw() {
    // Headings move with the layout; work their places out again.
    headings = headings.map((x) => ({
      ...x,
      docY: view.docY(x.pageIndex, x.y),
    }));
    drawTicks();
    drawChips();
    drawBand();
  }

  // ---- Popover listing a mark's highlights ----
  function closePopover() {
    popover?.remove();
    popover = undefined;
    document.removeEventListener("pointerdown", outside, true);
  }
  function outside(e: Event) {
    if (
      popover &&
      !popover.contains(e.target as Node) &&
      !strip.contains(e.target as Node)
    )
      closePopover();
  }
  function openPopover(index: number) {
    closePopover();
    hideLabels();
    const g = groups[index];
    if (!g) return;
    const list = h("div", { class: "rail-pop", role: "dialog" });
    list.append(
      h(
        "h5",
        {},
        `${g.items.length} highlight${g.items.length > 1 ? "s" : ""} here`,
      ),
    );
    for (const { mark } of [...g.items].sort(
      (a, b) => a.mark.pageIndex - b.mark.pageIndex || a.y - b.y,
    )) {
      const text =
        mark.text ||
        mark.comment ||
        (mark.type === "image" ? "Image box" : "Note");
      const row = button(
        "",
        () => {
          closePopover();
          if (mark.rects[0]) view.scrollToRect(mark.pageIndex, mark.rects[0]);
          else view.scrollToPage(mark.pageIndex);
        },
        { class: "rail-row" },
      );
      const dot = h("i", {});
      dot.style.background = mark.color;
      row.append(
        dot,
        h(
          "span",
          { class: "rail-row-text" },
          text.length > 140 ? `${text.slice(0, 140)}…` : text,
          mark.text && mark.comment
            ? h("em", {}, mark.comment.split("\n")[0].slice(0, 90))
            : null,
        ),
        h(
          "span",
          { class: "rail-row-page" },
          `p. ${view.pageLabel(mark.pageIndex)}`,
        ),
      );
      list.append(row);
    }
    host.append(list);
    const top = strip.offsetTop + g.y - 24;
    list.style.top = `${Math.max(8, Math.min(host.clientHeight - list.offsetHeight - 8, top))}px`;
    popover = list;
    setTimeout(
      () => document.addEventListener("pointerdown", outside, true),
      0,
    );
  }

  // ---- Section titles beside the strip ----
  let labelsSticky = false;
  function showLabels(railPointY: number, sticky = false) {
    if (!headings.length) return;
    labelsSticky = labelsSticky || sticky;
    const stack = railLabelStack(
      headings.map((x) => ({ id: x.id, y: toRail(x.docY), height: 30 })),
      railPointY,
      railHeight(),
      { height: 30, gap: 4, max: 12 },
    );
    labels.textContent = "";
    for (const s of stack) {
      const hd = headings.find((x) => x.id === s.id)!;
      const b = button(
        hd.title,
        () => {
          hideLabels(true);
          goToHeading(hd);
        },
        { class: `rail-label${s.emphasis ? " near" : ""}` },
      );
      b.style.top = `${strip.offsetTop + s.y}px`;
      b.style.opacity = String(1 - s.fade * 0.45);
      if (hd.depth) b.style.marginRight = `${hd.depth * 10}px`;
      labels.append(b);
    }
    labels.hidden = false;
  }
  function hideLabels(force = false) {
    if (labelsSticky && !force) return;
    labelsSticky = false;
    labels.hidden = true;
    labels.textContent = "";
  }
  function goToHeading(hd: Placed) {
    scroller.scrollTop = Math.max(0, hd.docY - 12);
  }

  // ---- Dragging, tapping and holding ----
  let drag:
    | {
        id: number;
        type: string;
        startY: number;
        moved: boolean;
        group?: number;
        hold?: number;
        held: boolean;
      }
    | undefined;
  const localY = (e: PointerEvent) =>
    Math.max(
      0,
      Math.min(railHeight(), e.clientY - strip.getBoundingClientRect().top),
    );
  function scrubTo(y: number) {
    scroller.scrollTop = scrollForRail(
      y,
      railHeight(),
      scroller.scrollHeight,
      scroller.clientHeight,
    );
    const docY = (y / railHeight()) * scroller.scrollHeight;
    const hd = currentHeading(
      headings.map((x) => ({ ...x, y: x.docY })),
      docY,
    );
    const page = view.currentPage();
    const inSection = hd
      ? marks.filter((m) => {
          const my = markY(m);
          const next = headings.find((x) => x.docY > hd.docY);
          return my >= hd.docY - 1 && (!next || my < next.docY);
        }).length
      : 0;
    bubble.replaceChildren(
      h("b", {}, hd?.title ?? `Page ${view.pageLabel(page)}`),
      h(
        "small",
        {},
        `p. ${view.pageLabel(page)}${hd ? ` · ${inSection} highlight${inSection === 1 ? "" : "s"}` : ""}`,
      ),
    );
    bubble.hidden = false;
    bubble.style.top = `${strip.offsetTop + y - bubble.offsetHeight / 2}px`;
  }
  strip.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    closePopover();
    const chip = (e.target as Element).closest(
      ".rail-chip",
    ) as HTMLElement | null;
    strip.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      type: e.pointerType,
      startY: e.clientY,
      moved: false,
      group: chip ? Number(chip.dataset.group) : undefined,
      held: false,
    };
    if (e.pointerType === "touch") {
      const y = localY(e);
      drag.hold = window.setTimeout(() => {
        if (!drag || drag.moved) return;
        drag.held = true;
        showLabels(y, true);
      }, HOLD_MS);
    }
  });
  strip.addEventListener("pointermove", (e) => {
    if (!drag) {
      // Pencil hover or a trackpad pointer: show the titles.
      if (e.pointerType !== "touch" && e.buttons === 0) showLabels(localY(e));
      return;
    }
    if (e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientY - drag.startY) < MOVE_SLOP) return;
    if (drag.held) {
      // After a hold, sliding moves the titles with the finger.
      showLabels(localY(e), true);
      return;
    }
    drag.moved = true;
    window.clearTimeout(drag.hold);
    strip.classList.add("dragging");
    hideLabels(true);
    scrubTo(localY(e));
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = undefined;
    window.clearTimeout(d.hold);
    strip.classList.remove("dragging");
    bubble.hidden = true;
    if (e.type === "pointercancel" || d.held) return;
    if (!d.moved) {
      if (d.group !== undefined) openPopover(d.group);
      else {
        scrubTo(localY(e));
        bubble.hidden = true;
      }
    }
  };
  strip.addEventListener("pointerup", end);
  strip.addEventListener("pointercancel", end);
  let leaveTimer: number | undefined;
  const leave = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => {
      if (!labels.matches(":hover") && !strip.matches(":hover")) hideLabels();
    }, 500);
  };
  strip.addEventListener("pointerleave", leave);
  labels.addEventListener("pointerleave", leave);
  labels.addEventListener("pointerenter", () =>
    window.clearTimeout(leaveTimer),
  );
  const outsideLabels = (e: Event) => {
    if (
      !labels.hidden &&
      !labels.contains(e.target as Node) &&
      !strip.contains(e.target as Node)
    )
      hideLabels(true);
  };
  document.addEventListener("pointerdown", outsideLabels, true);

  // ---- Keeping up with the paper ----
  let frame = 0;
  const onScroll = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      drawBand();
    });
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  const resize = new ResizeObserver(() => redraw());
  resize.observe(strip);
  const previousLayout = view.onLayout;
  view.onLayout = () => {
    previousLayout?.();
    requestAnimationFrame(redraw);
  };

  // Finding sections can read the whole PDF: wait until the first pages are
  // on screen so opening stays quick.
  let gone = false;
  const loadHeadings = () =>
    void view.headings().then((list) => {
      if (gone) return;
      headings = list.map((x, i) => ({
        ...x,
        id: `h${i}`,
        docY: view.docY(x.pageIndex, x.y),
      }));
      redraw();
    });
  const idle = (
    window as Window & {
      requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void;
    }
  ).requestIdleCallback?.bind(window);
  setTimeout(
    () => (idle ? idle(loadHeadings, { timeout: 2000 }) : loadHeadings()),
    800,
  );
  redraw();

  return {
    setMarks(next) {
      marks = next;
      drawChips();
    },
    destroy() {
      gone = true;
      closePopover();
      resize.disconnect();
      scroller.removeEventListener("scroll", onScroll);
      document.removeEventListener("pointerdown", outsideLabels, true);
      view.onLayout = previousLayout;
      strip.remove();
      labels.remove();
      bubble.remove();
    },
  };
}
