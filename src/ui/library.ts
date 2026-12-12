/** Your Zotero library: recently read, collections and papers. */
import { button, errorText, h, toast } from "../dom";
import { recentPapers, zoteroAccount } from "../store";
import {
  children,
  collections,
  itemsByKey,
  papers,
  shortCitation,
  type Collection,
  type Item,
} from "../zotero";
import type { Paper } from "./reader";

const isPDF = (i: Item) =>
  i.data.itemType === "attachment" &&
  i.data.contentType === "application/pdf" &&
  i.data.linkMode !== "linked_url";

/** The PDF to open for a library item (the item itself, or its first PDF). */
async function paperFor(item: Item): Promise<Paper | undefined> {
  if (isPDF(item)) return { parent: undefined, attachment: item };
  const kids = await children(item.key);
  const pdf =
    kids.find((k) => isPDF(k) && k.data.linkMode !== "linked_file") ??
    kids.find(isPDF);
  return pdf ? { parent: item, attachment: pdf } : undefined;
}

export function renderLibrary(
  root: HTMLElement,
  open: (paper: Paper) => void,
  openSettings: () => void,
): void {
  const side = h("nav", { class: "side", "aria-label": "Collections" });
  const list = h("div", { class: "list" });
  const search = h("input", {
    type: "search",
    placeholder: "Search your library",
    "aria-label": "Search",
  });
  const heading = h("h2", {}, "All papers");
  root.replaceChildren(
    h(
      "header",
      { class: "top" },
      h(
        "div",
        { class: "title-block" },
        h("b", { class: "paper-title" }, "My Library"),
        h(
          "span",
          { class: "where" },
          `synced with Zotero${zoteroAccount()?.username ? ` · ${zoteroAccount()!.username}` : ""}`,
        ),
      ),
      button("⚙︎ Settings", openSettings, { class: "settings-btn" }),
    ),
    h(
      "main",
      { class: "library" },
      side,
      h(
        "section",
        { class: "papers" },
        h("div", { class: "papers-head" }, heading, search),
        list,
      ),
    ),
  );

  let chosen: string | undefined;
  const row = (item: Item) => {
    const d = item.data;
    const b = button(
      "",
      async () => {
        try {
          const paper = await paperFor(item);
          if (!paper) return toast("This item has no PDF in Zotero.");
          open(paper);
        } catch (error) {
          toast(errorText(error));
        }
      },
      { class: "paper-row" },
    );
    b.append(
      h("b", {}, d.title || d.filename || "Untitled"),
      h(
        "small",
        {},
        [shortCitation(d), d.itemType === "attachment" ? "PDF" : ""]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    return b;
  };
  const load = async () => {
    list.replaceChildren(
      h("p", { class: "loading", role: "status" }, "Loading…"),
    );
    try {
      const items = await papers({
        collection: chosen,
        search: search.value.trim() || undefined,
      });
      list.replaceChildren(
        ...(items.length
          ? items.map(row)
          : [h("p", { class: "empty" }, "Nothing here.")]),
      );
    } catch (error) {
      list.replaceChildren(h("p", { class: "error" }, errorText(error)));
    }
  };
  let searchTimer: number | undefined;
  search.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void load(), 400);
  });

  const pick = (key: string | undefined, name: string, el: HTMLElement) => {
    chosen = key;
    heading.textContent = name;
    side.querySelectorAll(".on").forEach((e) => e.classList.remove("on"));
    el.classList.add("on");
    void load();
  };
  const sideItem = (label: string, key: string | undefined, depth = 0) => {
    const b = button(label, () => pick(key, label, b), { class: "side-item" });
    b.style.paddingLeft = `${10 + depth * 14}px`;
    return b;
  };

  const all = sideItem("All papers", undefined);
  all.classList.add("on");
  side.append(h("h5", {}, "LIBRARY"), all);

  // Recently read on this iPad.
  const recent = recentPapers();
  if (recent.length)
    void itemsByKey(recent.slice(0, 8))
      .then((items) => {
        if (!items.length) return;
        const byKey = new Map(items.map((i) => [i.key, i]));
        const box = h("div", { class: "recent" }, h("h5", {}, "RECENTLY READ"));
        for (const key of recent) {
          const item = byKey.get(key);
          if (item) box.append(row(item));
        }
        side.prepend(box);
      })
      .catch(() => undefined);

  void collections()
    .then((cols) => {
      if (!cols.length) return;
      side.append(h("h5", {}, "COLLECTIONS"));
      const byParent = new Map<string, Collection[]>();
      for (const c of cols) {
        const parent = c.data.parentCollection || "";
        byParent.set(parent, [...(byParent.get(parent) ?? []), c]);
      }
      const add = (parent: string, depth: number) => {
        for (const c of (byParent.get(parent) ?? []).sort((a, b) =>
          a.data.name.localeCompare(b.data.name),
        )) {
          side.append(sideItem(c.data.name, c.key, depth));
          add(c.key, depth + 1);
        }
      };
      add("", 0);
    })
    .catch(() => undefined);

  void load();
}
