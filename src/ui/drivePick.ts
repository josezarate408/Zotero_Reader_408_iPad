/**
 * Opening a paper's PDF straight from Google Drive: found by its Zotero
 * file name, or chosen from your Zotero folder in Drive.
 */
import { button, h } from "../dom";
import {
  DriveError,
  downloadPDF,
  driveSignedIn,
  findPDF,
  signInToDrive,
  zoteroFolderPDFs,
  type DriveFile,
} from "../drive";
import { driveFolderName } from "../store";

export type Picked = { name: string; data: ArrayBuffer };

const mb = (size?: string) =>
  size ? `${(Number(size) / 1048576).toFixed(1)} MB` : "";

/**
 * Without a tap: if you're signed in to Drive and a PDF there has this
 * paper's exact file name, download it. Otherwise nothing.
 */
export async function quietlyFromDrive(
  zoteroName: string,
  say: (text: string) => void,
): Promise<Picked | undefined> {
  if (!zoteroName || !driveSignedIn()) return undefined;
  try {
    say("Looking in Google Drive…");
    const found = (await findPDF(zoteroName)).filter(
      (f) => f.name.toLowerCase() === zoteroName.toLowerCase(),
    );
    const file = found.at(0);
    if (!file) return undefined;
    return {
      name: file.name,
      data: await downloadPDF(file, (p) =>
        say(`Opening from Google Drive… ${Math.round(p * 100)}%`),
      ),
    };
  } catch {
    return undefined;
  }
}

/**
 * From a tap: signs in if needed, then opens the PDF with this paper's
 * name, or lets you choose one from your Zotero folder.
 */
export async function chooseFromDrive(
  zoteroName: string,
  say: (text: string) => void,
  /** The paper's title: names closest to it are listed first. */
  title = "",
): Promise<Picked | undefined> {
  // The sign-in window has to open straight from the tap.
  const token = driveSignedIn() ? undefined : await signInToDrive();
  say("Looking in Google Drive…");
  const same = (await findPDF(zoteroName, token)).filter(
    (f) => f.name.toLowerCase() === zoteroName.toLowerCase(),
  );
  let file = same.length === 1 ? same.at(0) : undefined;
  if (!file) {
    say(`Listing your “${driveFolderName()}” folder…`);
    const all = await zoteroFolderPDFs(token);
    say("");
    file = await chooseFile(all, zoteroName, title);
    if (!file) return undefined;
  }
  const data = await downloadPDF(
    file,
    (p) => say(`Downloading ${file!.name}… ${Math.round(p * 100)}%`),
    token,
  );
  return { name: file.name, data };
}

/** The list of PDFs in your Zotero folder, with a search box. */
function chooseFile(
  files: DriveFile[],
  zoteroName: string,
  title: string,
): Promise<DriveFile | undefined> {
  return new Promise((resolve) => {
    const finish = (f: DriveFile | undefined) => {
      sheet.remove();
      resolve(f);
    };
    const words = (s: string) =>
      s
        .toLowerCase()
        .replace(/\.pdf$/, "")
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2);
    const want = new Set([...words(zoteroName), ...words(title)]);
    // Closest names to the paper's first.
    const score = (f: DriveFile) =>
      words(f.name).filter((w) => want.has(w)).length;
    const sorted = [...files].sort((a, b) => score(b) - score(a));
    const find = h("input", {
      type: "search",
      placeholder: "Search your Drive folder",
      "aria-label": "Search",
    });
    const list = h("ul", { class: "drive-list" });
    const show = () => {
      const q = find.value.trim().toLowerCase();
      const shown = sorted.filter(
        (f) => !q || f.name.toLowerCase().includes(q),
      );
      list.replaceChildren(
        ...shown.slice(0, 300).map((f) => {
          const b = button("", () => finish(f), { class: "drive-file" });
          b.replaceChildren(
            h("b", {}, f.name),
            h("small", {}, [f.where, mb(f.size)].filter(Boolean).join(" · ")),
          );
          return h("li", {}, b);
        }),
      );
      if (!shown.length)
        list.append(h("li", { class: "drive-empty" }, "No PDFs match."));
    };
    find.addEventListener("input", show);
    const sheet = h(
      "div",
      { class: "sheet-backdrop" },
      h(
        "div",
        {
          class: "sheet drive-sheet",
          role: "dialog",
          "aria-label": "Google Drive",
        },
        h("h3", {}, "Choose the PDF from Google Drive"),
        zoteroName
          ? h(
              "p",
              { class: "hint" },
              `In Zotero this paper's file is “${zoteroName}”.`,
            )
          : null,
        find,
        list,
        h(
          "div",
          { class: "sheet-actions" },
          button("Cancel", () => finish(undefined)),
        ),
      ),
    );
    document.body.append(sheet);
    show();
  });
}

export const driveProblem = (error: unknown) =>
  error instanceof DriveError
    ? error.message
    : `Google Drive didn't work: ${(error as Error)?.message ?? error}`;
