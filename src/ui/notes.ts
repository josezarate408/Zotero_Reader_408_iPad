/**
 * The paper's notes from Zotero, read only. "Notes by section" (written by
 * the desktop plugin) comes first.
 */
import { errorText, h } from "../dom";
import { children, type Item } from "../zotero";
import { summariesFor, type Summary } from "../summaries";
import type { Paper } from "./reader";
import { summaryCard } from "./summaryCard";

const ALLOWED = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "BLOCKQUOTE",
  "BR",
  "SPAN",
  "DIV",
  "A",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TD",
  "TH",
  "CODE",
  "PRE",
  "HR",
  "SUB",
  "SUP",
]);

/** Note HTML with only plain formatting kept: no scripts, styles or images. */
export function sanitizeNote(html: string): DocumentFragment {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out = document.createDocumentFragment();
  const copy = (node: Node, into: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        into.appendChild(document.createTextNode(child.textContent ?? ""));
        continue;
      }
      if (!(child instanceof Element)) continue;
      if (!ALLOWED.has(child.tagName)) {
        // Keep the text of unknown wrappers, drop scripts and the like.
        if (
          !["SCRIPT", "STYLE", "IFRAME", "OBJECT", "IMG", "SVG"].includes(
            child.tagName,
          )
        )
          copy(child, into);
        continue;
      }
      const el = document.createElement(child.tagName.toLowerCase());
      if (child.tagName === "A") {
        const href = child.getAttribute("href") ?? "";
        if (/^https?:\/\//i.test(href)) {
          el.setAttribute("href", href);
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noopener noreferrer");
        }
      }
      // Highlight colors in notes are background colors on spans.
      const bg = (child as HTMLElement).style?.backgroundColor;
      if (bg && /^(rgba?\([\d\s.,%]+\)|#[0-9a-f]{3,8})$/i.test(bg))
        el.style.backgroundColor = bg;
      copy(child, el);
      into.appendChild(el);
    }
  };
  copy(doc.body, out);
  return out;
}

const noteTitle = (html: string) =>
  (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "")
    .trim()
    .split("\n")[0]
    .slice(0, 80);

export async function renderNotes(
  pane: HTMLElement,
  paper: Paper,
  openSummary?: (s: Summary) => void,
): Promise<void> {
  pane.replaceChildren(
    h("p", { class: "loading", role: "status" }, "Loading notes…"),
  );
  // Your handwritten summaries first, from this iPad (with the writing).
  const written = await summariesFor(paper.attachment.key);
  const yours = written.length
    ? h(
        "section",
        { class: "your-summaries" },
        h("h3", {}, `Your summaries (${written.length})`),
        ...written.map((s) => summaryCard(s, (x) => openSummary?.(x))),
      )
    : null;
  const theirNotes = new Set(written.map((s) => s.noteKey).filter(Boolean));
  try {
    const owner = paper.parent ?? paper.attachment;
    const notes = (await children(owner.key)).filter(
      (i: Item) =>
        i.data.itemType === "note" && i.data.note && !theirNotes.has(i.key),
    );
    notes.sort((a, b) => {
      const sa = /^Notes by section/i.test(noteTitle(a.data.note!)) ? 0 : 1;
      const sb = /^Notes by section/i.test(noteTitle(b.data.note!)) ? 0 : 1;
      return (
        sa - sb ||
        String(b.data.dateModified).localeCompare(String(a.data.dateModified))
      );
    });
    if (!notes.length) {
      pane.replaceChildren(
        ...(yours ? [yours] : []),
        h(
          "p",
          { class: "empty" },
          "No notes for this paper yet. On your Mac, the plugin keeps a “Notes by section” note for every PDF you annotate; it appears here once Zotero has synced.",
        ),
      );
      return;
    }
    pane.replaceChildren(
      ...(yours ? [yours] : []),
      h(
        "p",
        { class: "hint" },
        "View only: notes are edited in Zotero on your Mac.",
      ),
      ...notes.map((n) =>
        h("article", { class: "note" }, sanitizeNote(n.data.note!)),
      ),
    );
  } catch (error) {
    pane.replaceChildren(
      ...(yours ? [yours] : []),
      h("p", { class: "error" }, errorText(error)),
    );
  }
}
