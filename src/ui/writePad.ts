/**
 * The writing pad: a sheet of lined paper beside the PDF (below it when the
 * iPad is upright) for a summary in your own handwriting. The Apple Pencil
 * writes, a finger scrolls the paper (unless "Finger writes" is on), and
 * everything is kept on the iPad as you go. Done sends it to Zotero.
 */
import { button, h, toast } from "../dom";
import {
  INK_COLORS,
  PAPER_WIDTH,
  PEN_SIZES,
  penSizeOf,
  drawEnd,
  drawSegment,
  drawStroke,
  eraseFrom,
  strokeBox,
  hasWriting,
  inkBottom,
  type InkPoint,
  type Stroke,
} from "../shared/ink";
import {
  keepSummaryInk,
  removeSummary,
  sendSummary,
  type Summary,
} from "../summaries";
import { NO_NOTES, ZoteroError } from "../zotero";
import { penSize, setPenSize } from "../store";

/** A pen stroke added, or the strokes as they were before an erase. */
type Change = { add: Stroke } | { before: Stroke[] };

const ERASER = 14;
/**
 * Contacts wider than this (CSS pixels) are a hand. iPadOS reports a
 * fingertip as 30–60 px across, so this is well above that.
 */
const PALM = 90;
/** After the Pencil lifts, the hand still rests this long (ms). */
const RESTING_MS = 600;
/** Room added below the writing when it gets near the bottom. */
const MORE = 700;
/** After the Pencil rests this long on the last lines, the paper moves up. */
const FOLLOW_MS = 1100;
/** Quiet this long after writing: the summary goes to Zotero by itself. */
const AUTO_SEND_MS = 20000;

let fingerWrites = false;

export type Pad = { close: () => Promise<void>; summary: () => Summary };

export function openWritePad(
  host: HTMLElement,
  start: Summary,
  options: { where: string; onClose: (saved: Summary | undefined) => void },
): Pad {
  let summary: Summary = { ...start, strokes: [...start.strokes] };
  let color: string = INK_COLORS[0].color;
  let sizeId = penSize();
  let erasing = false;
  const undo: Change[] = [];

  // ---- The pad ----
  const status = h("span", { class: "pad-status", role: "status" });
  const canvas = h("canvas", { class: "pad-canvas" });
  // Shows where the eraser is (and how big), so you can rub out just a bit.
  const ring = h("div", { class: "pad-eraser-ring", hidden: true });
  const sheet = h("div", { class: "pad-sheet" }, canvas, ring);
  const morePaper = h(
    "button",
    { type: "button", class: "pad-more" },
    "＋ More paper",
  );
  const paper = h("div", { class: "pad-paper" }, sheet, morePaper);
  const text = h("textarea", {
    class: "pad-text",
    placeholder:
      "Type here, or write in this box with your Pencil: iPad turns handwriting into typed text.",
    "aria-label": "Typed summary",
  });
  text.value = summary.text;

  const inkButtons = INK_COLORS.map((c) => {
    const b = button("", () => pick(c.color), {
      class: "pad-ink",
      "aria-label": `${c.label} ink`,
      title: c.label,
    });
    b.style.setProperty("--ink", c.color);
    return b;
  });
  // Pen sizes: a dot as thick as the line it writes.
  const sizeButtons = PEN_SIZES.map((p) => {
    const b = button("", () => pickSize(p.id), {
      class: "pad-size",
      "aria-label": `${p.label} pen`,
      title: p.label,
    });
    const dot = h("i", {});
    const px = Math.max(3, Math.round(p.size * 1.7));
    dot.style.width = dot.style.height = `${px}px`;
    b.append(dot);
    return b;
  });
  const eraser = button("", () => setErasing(!erasing), {
    class: "pad-eraser",
    "aria-label": "Eraser",
    title: "Eraser: touch a line to remove it",
  });
  eraser.innerHTML =
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21H7Z M22 21H7 M5 11l9 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  const undoButton = button("↶", () => undoLast(), {
    class: "pad-undo",
    "aria-label": "Undo",
    title: "Undo",
  });
  const finger = button("", () => setFinger(!fingerWrites), {
    class: "pad-finger",
    title: "Let a finger write too (then two fingers scroll)",
  });
  const writeTab = button("✎ Write", () => mode("write"), {
    role: "tab",
    "data-mode": "write",
  });
  const typeTab = button("Aa Type", () => mode("type"), {
    role: "tab",
    "data-mode": "type",
  });
  const inkTools = h(
    "div",
    { class: "pad-ink-tools" },
    ...inkButtons,
    h(
      "span",
      { class: "pad-sizes", role: "group", "aria-label": "Pen size" },
      ...sizeButtons,
    ),
    eraser,
    undoButton,
    finger,
  );
  const done = button("Save & close", () => void close(), {
    class: "primary",
  });
  const save = button("Save", () => void saveNow(), { class: "pad-save" });
  const remove = button("Delete", () => void deleteIt(), {
    class: "link pad-delete",
  });
  const pad = h(
    "aside",
    { class: "write-pad", "aria-label": "Your summary" },
    h(
      "header",
      { class: "pad-top" },
      h(
        "div",
        { class: "pad-title" },
        h("b", {}, "Your summary"),
        h("small", {}, options.where),
      ),
      h("div", { class: "pad-tabs", role: "tablist" }, writeTab, typeTab),
      h("div", { class: "pad-actions" }, save, done),
    ),
    inkTools,
    paper,
    text,
    h("footer", { class: "pad-foot" }, status, remove),
  );
  host.classList.add("writing");
  host.append(pad);
  // The PDF beside it is now narrower: let it fit its pages again.
  window.dispatchEvent(new Event("resize"));

  // ---- Drawing ----
  const pen = canvas.getContext("2d")!;
  let scale = 1;
  let ratio = 1;
  const size = () => {
    const width = sheet.clientWidth || 300;
    scale = width / PAPER_WIDTH;
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    const height = summary.height * scale;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    sheet.style.height = `${height}px`;
    // The lines on the paper follow the same scale as the ink.
    sheet.style.setProperty("--line-gap", `${56 * scale}px`);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    redraw();
  };
  const redraw = () => {
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of summary.strokes) drawStroke(pen, s, scale);
  };
  /** Draws again only one area (paper units): fast, even on a full page. */
  const redrawArea = (x0: number, y0: number, x1: number, y1: number) => {
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.save();
    pen.beginPath();
    pen.rect(x0 * scale, y0 * scale, (x1 - x0) * scale, (y1 - y0) * scale);
    pen.clip();
    pen.clearRect(x0 * scale, y0 * scale, (x1 - x0) * scale, (y1 - y0) * scale);
    for (const st of summary.strokes) {
      const [a, b, c, d] = strokeBox(st);
      if (c >= x0 && a <= x1 && d >= y0 && b <= y1) drawStroke(pen, st, scale);
    }
    pen.restore();
  };
  // ---- Endless paper ----
  /** Paper units that fill the visible part of the pad. */
  const viewUnits = () => (paper.clientHeight || 400) / (scale || 1);
  /** Keeps at least a full view of empty lines below the writing. */
  const roomBelow = () => {
    const want = inkBottom(summary.strokes) + Math.max(viewUnits(), 260) + 56;
    if (summary.height >= want) return false;
    summary.height = Math.ceil((want + MORE) / 56) * 56;
    size();
    return true;
  };
  let follow = 0;
  /** When you pause on the last lines you can see, the paper moves up
   * so the next lines are under your Pencil (as on a pad of paper). */
  const followLater = () => {
    window.clearTimeout(follow);
    follow = window.setTimeout(() => {
      if (penDown || pointer >= 0 || closed) return;
      const bottomInView =
        (inkBottom(summary.strokes) * scale - paper.scrollTop) /
        paper.clientHeight;
      if (bottomInView > 0.72 && bottomInView < 1.1) {
        roomBelow();
        paper.scrollBy({ top: paper.clientHeight * 0.5, behavior: "smooth" });
      }
    }, FOLLOW_MS);
  };
  morePaper.addEventListener("click", () => {
    summary.height += MORE;
    size();
    paper.scrollBy({ top: paper.clientHeight * 0.7, behavior: "smooth" });
    edited();
  });
  const resizer = new ResizeObserver(() => size());
  resizer.observe(sheet);
  size();
  // Once the pad is laid out: blank lines below what you wrote before.
  requestAnimationFrame(() => roomBelow());

  const pointAt = (e: PointerEvent): InkPoint => {
    const box = canvas.getBoundingClientRect();
    return [
      (e.clientX - box.left) / scale,
      (e.clientY - box.top) / scale,
      e.pointerType === "pen" ? e.pressure : 0,
    ];
  };
  /** A contact this wide is the side of a hand, not a fingertip. */
  const palmSized = (e: PointerEvent) => Math.max(e.width, e.height) > PALM;
  const writes = (e: PointerEvent) =>
    e.pointerType === "pen" ||
    e.pointerType === "mouse" ||
    (fingerWrites && e.pointerType === "touch" && !palmSized(e) && !writing());

  let penDown = false;
  let penUp = 0;
  /** Writing now, or paused between words. */
  const writing = () => penDown || Date.now() - penUp < RESTING_MS;

  let stroke: Stroke | undefined;
  let pointer = -1;
  // ---- The eraser: rubs out only what it passes over ----
  /** A bigger pen size makes a bigger eraser too. */
  const eraserRadius = () => ERASER * Math.sqrt(penSizeOf(sizeId) / 3.2);
  let beforeErase: Stroke[] | undefined;
  let erasedSome = false;
  /** Rubs at some points; returns the area to draw again, if any. */
  const eraseAt = (points: InkPoint[]) => {
    const r = eraserRadius();
    let area: number[] | undefined;
    for (const [x, y] of points) {
      let hit = false;
      const next: Stroke[] = [];
      for (const st of summary.strokes) {
        const left = eraseFrom(st, x, y, r);
        if (!left) next.push(st);
        else {
          hit = true;
          next.push(...left);
        }
      }
      if (!hit) continue;
      summary.strokes = next;
      erasedSome = true;
      const m = r + 12;
      area = area
        ? [
            Math.min(area[0], x - m),
            Math.min(area[1], y - m),
            Math.max(area[2], x + m),
            Math.max(area[3], y + m),
          ]
        : [x - m, y - m, x + m, y + m];
    }
    if (area) redrawArea(area[0], area[1], area[2], area[3]);
  };
  const showRing = (e: PointerEvent) => {
    if (!erasing || e.pointerType === "touch") return void (ring.hidden = true);
    const [x, y] = pointAt(e);
    const d = eraserRadius() * 2 * scale;
    ring.hidden = false;
    ring.style.width = ring.style.height = `${d}px`;
    ring.style.transform = `translate(${x * scale - d / 2}px, ${y * scale - d / 2}px)`;
  };
  // The Pencil hovering (newer iPads) or touching shows the eraser's circle.
  canvas.addEventListener("pointerover", showRing);
  canvas.addEventListener("pointerleave", () => (ring.hidden = true));
  canvas.addEventListener("pointerdown", (e) => {
    if (!writes(e) || pointer >= 0) return;
    e.preventDefault();
    pointer = e.pointerId;
    if (e.pointerType !== "touch") penDown = true;
    window.clearTimeout(follow);
    canvas.setPointerCapture(e.pointerId);
    const point = pointAt(e);
    if (erasing) {
      beforeErase = summary.strokes;
      erasedSome = false;
      showRing(e);
      eraseAt([point]);
      return;
    }
    stroke = { color, size: penSizeOf(sizeId), points: [point] };
  });
  canvas.addEventListener("pointermove", (e) => {
    showRing(e);
    if (e.pointerId !== pointer) return;
    e.preventDefault();
    // All the points the Pencil reported since the last frame: smoother.
    const events = e.getCoalescedEvents?.() ?? [e];
    if (erasing) {
      eraseAt((events.length ? events : [e]).map(pointAt));
      return;
    }
    if (!stroke) return;
    for (const ev of events.length ? events : [e]) {
      const p = pointAt(ev);
      const [lx, ly] = stroke.points[stroke.points.length - 1];
      // Skip points too close together: less to store, same line.
      if (Math.hypot(p[0] - lx, p[1] - ly) < 1.2) continue;
      stroke.points.push(p);
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawSegment(pen, stroke, stroke.points.length - 1, scale);
    }
  });
  const lift = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = -1;
    if (penDown) {
      penDown = false;
      penUp = Date.now();
    }
    if (erasing) {
      if (erasedSome && beforeErase) {
        undo.push({ before: beforeErase });
        edited();
      }
      beforeErase = undefined;
      erasedSome = false;
      if (e.pointerType !== "pen") ring.hidden = true;
      return;
    }
    if (!stroke) return;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawEnd(pen, stroke, scale);
    // A new list each time: an undo of an erase keeps its old list intact.
    summary.strokes = [...summary.strokes, stroke];
    undo.push({ add: stroke });
    stroke = undefined;
    // Near the bottom of the paper: add more.
    roomBelow();
    followLater();
    edited();
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  // ---- Your hand on the glass ----
  // While you write, the side of your hand rests on the screen. It must not
  // scroll the paper (moving the writing under the Pencil) or the PDF. So
  // while the Pencil is down, and for a moment after it lifts (between
  // words), touches on the paper and the PDF don't scroll, and a contact as
  // broad as a palm never does. A finger scrolls as soon as you pause, and
  // buttons always answer straight away.
  const isStylus = (t: Touch) =>
    (t as Touch & { touchType?: string }).touchType === "stylus";
  const broad = (t: Touch) =>
    Math.max(t.radiusX || 0, t.radiusY || 0) * 2 > PALM;
  const guard = (e: TouchEvent) => {
    const changed = [...e.changedTouches];
    if (changed.some(isStylus)) {
      // The Pencil on the paper writes; elsewhere it taps as usual.
      if (canvas.contains(e.target as Node) && e.cancelable) e.preventDefault();
      if (e.type === "touchstart") penDown = true;
      return;
    }
    // Buttons always answer at once; only scrolling is held back.
    const target = e.target as Element;
    const onScroller = !!target.closest?.(".pad-paper, .pdf-host");
    const resting =
      onScroller &&
      (writing() || [...e.touches].some((t) => !isStylus(t) && broad(t)));
    if (resting) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (
      fingerWrites &&
      canvas.contains(e.target as Node) &&
      e.touches.length === 1
    )
      if (e.cancelable) e.preventDefault();
  };
  const penLifted = (e: TouchEvent) => {
    if ([...e.changedTouches].some(isStylus) && penDown) {
      penDown = false;
      penUp = Date.now();
    }
  };
  const listen = { passive: false, capture: true } as const;
  document.addEventListener("touchstart", guard, listen);
  document.addEventListener("touchmove", guard, listen);
  document.addEventListener("touchend", penLifted, true);
  document.addEventListener("touchcancel", penLifted, true);
  const stopGuard = () => {
    document.removeEventListener("touchstart", guard, listen);
    document.removeEventListener("touchmove", guard, listen);
    document.removeEventListener("touchend", penLifted, true);
    document.removeEventListener("touchcancel", penLifted, true);
  };

  // ---- Tools ----
  function pick(c: string) {
    color = c;
    setErasing(false);
  }
  function pickSize(id: string) {
    sizeId = id;
    setPenSize(id);
    sizeButtons.forEach((b, i) =>
      b.setAttribute("aria-pressed", String(PEN_SIZES[i].id === id)),
    );
  }
  function setErasing(on: boolean) {
    erasing = on;
    if (!on) ring.hidden = true;
    eraser.setAttribute("aria-pressed", String(on));
    inkButtons.forEach((b, i) =>
      b.setAttribute(
        "aria-pressed",
        String(!on && INK_COLORS[i].color === color),
      ),
    );
  }
  function setFinger(on: boolean) {
    fingerWrites = on;
    finger.textContent = on ? "✋ Finger writes" : "✋ Finger scrolls";
    finger.setAttribute("aria-pressed", String(on));
    paper.classList.toggle("finger-writes", on);
  }
  function undoLast() {
    const last = undo.pop();
    if (!last) return;
    if ("add" in last)
      summary.strokes = summary.strokes.filter((s) => s !== last.add);
    else summary.strokes = last.before;
    redraw();
    edited();
  }
  function mode(name: "write" | "type") {
    pad.dataset.mode = name;
    for (const t of [writeTab, typeTab])
      t.setAttribute("aria-selected", String(t.dataset.mode === name));
    if (name === "type") text.focus();
  }
  setErasing(false);
  pickSize(sizeId);
  setFinger(fingerWrites);
  mode(start.strokes.length || !start.text ? "write" : "type");

  // ---- Keeping it ----
  let timer: number | undefined;
  let saving = Promise.resolve();
  const keep = () => {
    window.clearTimeout(timer);
    timer = undefined;
    summary = { ...summary, text: text.value, updated: Date.now() };
    const copy = summary;
    saving = saving
      .then(() => keepSummaryInk(copy))
      .then(() => {
        status.textContent = "Kept on this iPad";
      })
      .catch(() => {
        status.textContent = "Could not keep it on this iPad";
      });
    return saving;
  };
  /** The Save button says whether there is anything new to save. */
  const showSaved = (saved: boolean) => {
    save.textContent = saved ? "Saved ✓" : "Save";
    save.classList.toggle("saved", saved);
  };
  function edited() {
    sendSoon();
    showSaved(false);
    status.textContent = "…";
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void keep(), 700);
  }
  text.addEventListener("input", edited);
  status.textContent = start.noteKey ? "In Zotero" : "";
  showSaved(!!start.noteKey && start.sent === start.updated);

  // ---- Save: to Zotero now, and keep writing ----
  let sending: Promise<void> | undefined;
  let toldNoNotes = false;
  /** Sends to Zotero by itself a little after you stop writing, so the
   * note shows on the Mac without tapping Save. */
  let autoSend = 0;
  const sendSoon = () => {
    window.clearTimeout(autoSend);
    autoSend = window.setTimeout(() => {
      if (closed || penDown || pointer >= 0) return sendSoon();
      if (navigator.onLine) void saveNow(true);
    }, AUTO_SEND_MS);
  };
  // Leaving the app (home screen, another app): send what is written now.
  const onHide = () => {
    if (document.visibilityState === "hidden" && navigator.onLine)
      void saveNow(true);
  };
  document.addEventListener("visibilitychange", onHide);
  async function saveNow(quiet = false) {
    if (sending) return sending;
    window.clearTimeout(autoSend);
    sending = (async () => {
      if (timer !== undefined || text.value !== summary.text) await keep();
      await saving;
      if (!hasWriting(summary)) {
        if (!quiet) toast("Write something first, then save.");
        return;
      }
      if (summary.noteKey && summary.sent === summary.updated) {
        showSaved(true);
        status.textContent = "Saved to Zotero";
        return;
      }
      save.disabled = true;
      save.textContent = "Saving…";
      status.textContent = "Saving to Zotero…";
      const asSent = summary.updated;
      try {
        const sent = await sendSummary(summary);
        // What Zotero now has; anything written meanwhile still waits.
        summary = {
          ...summary,
          noteKey: sent.noteKey,
          noteVersion: sent.noteVersion,
          imageKey: sent.imageKey,
          imageInk: sent.imageInk,
          sent: sent.sent,
          problem: undefined,
        };
        const copy = summary;
        saving = saving.then(() => keepSummaryInk(copy)).catch(() => undefined);
        await saving;
        const untouched = timer === undefined && summary.updated === asSent;
        status.textContent = `Saved to Zotero at ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
        showSaved(untouched && summary.sent === asSent);
      } catch (error) {
        const offline = error instanceof ZoteroError && error.offline;
        const message = String((error as Error)?.message ?? error);
        status.textContent = offline
          ? "No internet: kept on this iPad, goes to Zotero when you're back online"
          : message === NO_NOTES
            ? "Not in Zotero yet: your Zotero key can't save notes (see the message)"
            : "Kept on this iPad, but Zotero didn't take it";
        showSaved(false);
        // This one needs you to change a setting: say so even unasked.
        if (message === NO_NOTES && !toldNoNotes) {
          toldNoNotes = true;
          toast(NO_NOTES, 12000);
        } else if (!offline)
          if (!quiet)
            toast(
              `Zotero didn't take it: ${(error as Error)?.message ?? error}`,
            );
      } finally {
        save.disabled = false;
        if (save.textContent === "Saving…") showSaved(false);
      }
    })().finally(() => (sending = undefined));
    return sending;
  }

  let closed = false;
  const shut = () => {
    closed = true;
    window.clearTimeout(follow);
    window.clearTimeout(autoSend);
    document.removeEventListener("visibilitychange", onHide);
    stopGuard();
    resizer.disconnect();
    pad.remove();
    host.classList.remove("writing");
    window.dispatchEvent(new Event("resize"));
  };
  async function close() {
    if (closed) return;
    await sending;
    if (timer !== undefined || text.value !== summary.text) await keep();
    await saving;
    shut();
    if (!hasWriting(summary)) {
      // Nothing written: leave nothing behind.
      // (Already in Zotero? It leaves the paper's note too.)
      await removeSummary(summary).catch(() => undefined);
      options.onClose(undefined);
      return;
    }
    options.onClose(summary);
    if (summary.sent === summary.updated) return;
    toast("Saving your summary to Zotero…");
    try {
      const sent = await sendSummary(summary);
      options.onClose(sent);
      toast("Your summary is saved to Zotero, as a note on this paper.");
    } catch (error) {
      toast(
        error instanceof ZoteroError && error.offline
          ? "No internet: your summary is kept on this iPad and goes to Zotero when you're back online."
          : `Kept on this iPad, but Zotero didn't take it: ${(error as Error)?.message ?? error}`,
      );
    }
  }
  async function deleteIt() {
    if (
      hasWriting(summary) &&
      !confirm(
        summary.noteKey
          ? "Delete this summary here and its note in Zotero?"
          : "Delete this summary?",
      )
    )
      return;
    window.clearTimeout(timer);
    timer = undefined;
    await saving;
    shut();
    await removeSummary(summary).catch(() => undefined);
    options.onClose(undefined);
  }

  return { close, summary: () => summary };
}
