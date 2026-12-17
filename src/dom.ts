/** Small helpers for building the page without a framework. */

type Attrs = Record<string, string | number | boolean | undefined | null>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === "class") el.className = String(value);
    else if (value === true) el.setAttribute(name, "");
    else el.setAttribute(name, String(value));
  }
  for (const child of children)
    if (child !== null && child !== undefined && child !== false)
      el.append(child);
  return el;
}

export function button(
  label: string,
  onClick: (event: MouseEvent) => void,
  attrs: Attrs = {},
): HTMLButtonElement {
  const b = h("button", { type: "button", ...attrs }, label);
  b.addEventListener("click", onClick);
  return b;
}

/** Text with **bold** marks turned into <strong>, everything else as text. */
export function richText(text: string): DocumentFragment {
  const out = document.createDocumentFragment();
  text.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
    if (/^\*\*[^*]+\*\*$/.test(part))
      out.append(h("strong", {}, part.slice(2, -2)));
    else if (part) out.append(part);
  });
  return out;
}

export function errorText(
  error: unknown,
  fallback = "Something went wrong.",
): string {
  const message =
    typeof error === "string"
      ? error
      : (error as { message?: unknown })?.message;
  return typeof message === "string" && message.trim()
    ? message.trim()
    : fallback;
}

/** A short message at the bottom of the screen. */
let toastTimer: number | undefined;
export function toast(message: string, ms = 3500): void {
  let el = document.getElementById("toast");
  if (!el) {
    el = h("div", { id: "toast", role: "status" });
    document.body.append(el);
  }
  el.textContent = message;
  el.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove("show"), ms);
}

/** Children for replaceChildren, leaving out the empty ones. */
export function nodes(...children: Child[]): (Node | string)[] {
  return children.filter((c): c is Node | string => !!c);
}
