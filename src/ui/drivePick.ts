/**
 * Opening a paper's PDF straight from Google Drive: found by its Zotero
 * file name, or chosen from your Zotero folder in Drive.
 */
import { button, h } from "../dom";
import {
  DriveError,
  MY_DRIVE,
  SHARED_WITH_ME,
  downloadPDF,
  driveSignedIn,
  findPDF,
  listFolder,
  signInToDrive,
  zoteroFolderPDFs,
  type DriveFile,
  type DriveFolder,
} from "../drive";
import { driveFolderName, setDriveFolderId, setDriveFolderName } from "../store";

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
    let all: DriveFile[] | undefined;
    try {
      all = await zoteroFolderPDFs(token);
    } catch (error) {
      // No folder by that name in this account: let you find it yourself.
      if (!(error instanceof DriveError) || error.signIn) throw error;
    }
    say("");
    const picked = all
      ? await chooseFile(all, zoteroName, title)
      : { browse: true as const };
    if (picked && "browse" in picked) {
      const got = await browseDrive("pdf", token);
      file = got && "pdf" in got ? got.pdf : undefined;
    } else file = picked;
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
): Promise<DriveFile | { browse: true } | undefined> {
  return new Promise((resolve) => {
    const finish = (f: DriveFile | { browse: true } | undefined) => {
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
        list.append(
          h(
            "li",
            { class: "drive-empty" },
            files.length
              ? "No PDFs match."
              : `No PDFs in your “${driveFolderName()}” folder. Tap “Browse Drive” to look elsewhere.`,
          ),
        );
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
          button("Browse Drive…", () => finish({ browse: true })),
          button("Cancel", () => finish(undefined)),
        ),
      ),
    );
    document.body.append(sheet);
    show();
  });
}

export type Browsed = { pdf: DriveFile } | { folder: DriveFolder };

/**
 * Your Drive, folder by folder, the way the Drive app shows it: My Drive
 * and Shared with me at the top, shared folders and shortcuts included.
 * In "pdf" mode you tap a PDF to open it; in either mode “Use this folder”
 * makes the app list your books from the folder you're in from now on.
 */
export function browseDrive(
  mode: "pdf" | "folder",
  token?: string,
): Promise<Browsed | undefined> {
  return new Promise((resolve) => {
    const finish = (got: Browsed | undefined) => {
      sheet.remove();
      resolve(got);
    };
    const top: DriveFolder[] = [
      { id: MY_DRIVE, name: "My Drive" },
      { id: SHARED_WITH_ME, name: "Shared with me" },
    ];
    const path: DriveFolder[] = [];
    const crumbs = h("p", { class: "drive-path" });
    const list = h("ul", { class: "drive-list" });
    const use = button("Use this folder", () => {
      const here = path.at(-1);
      if (!here || here.id === MY_DRIVE || here.id === SHARED_WITH_ME) return;
      setDriveFolderId(here.id);
      setDriveFolderName(here.name);
      finish({ folder: here });
    });
    const back = button("‹ Back", () => {
      path.pop();
      void show();
    });
    const row = (label: string, sub: string, act: () => void, cls: string) => {
      const b = button("", act, { class: `drive-file ${cls}` });
      b.replaceChildren(h("b", {}, label), sub ? h("small", {}, sub) : "");
      return h("li", {}, b);
    };
    let showing = 0;
    const show = async () => {
      const now = ++showing;
      const here = path.at(-1);
      crumbs.textContent = path.length
        ? path.map((f) => f.name).join(" / ")
        : "Google Drive";
      back.hidden = !path.length;
      use.hidden =
        !here || here.id === MY_DRIVE || here.id === SHARED_WITH_ME;
      if (!here) {
        list.replaceChildren(
          ...top.map((f) =>
            row(`📁 ${f.name}`, "", () => open(f), "drive-folder"),
          ),
        );
        return;
      }
      list.replaceChildren(h("li", { class: "drive-empty" }, "Loading…"));
      try {
        const { folders, pdfs } = await listFolder(here.id, token);
        if (now !== showing) return;
        list.replaceChildren(
          ...folders.map((f) =>
            row(
              `📁 ${f.name}`,
              f.shared ? "Shared" : "",
              () => open(f),
              "drive-folder",
            ),
          ),
          ...pdfs.map((f) =>
            row(
              `📄 ${f.name}`,
              mb(f.size),
              () => mode === "pdf" && finish({ pdf: f }),
              mode === "pdf" ? "" : "drive-dim",
            ),
          ),
        );
        if (!folders.length && !pdfs.length)
          list.append(
            h("li", { class: "drive-empty" }, "No folders or PDFs here."),
          );
      } catch (error) {
        if (now !== showing) return;
        list.replaceChildren(
          h("li", { class: "drive-empty" }, driveProblem(error)),
        );
      }
    };
    const open = (f: DriveFolder) => {
      path.push(f);
      void show();
    };
    const sheet = h(
      "div",
      { class: "sheet-backdrop" },
      h(
        "div",
        {
          class: "sheet drive-sheet",
          role: "dialog",
          "aria-label": "Browse Google Drive",
        },
        h(
          "h3",
          {},
          mode === "pdf" ? "Find the PDF in Google Drive" : "Choose your folder",
        ),
        h(
          "p",
          { class: "hint" },
          mode === "pdf"
            ? "Tap folders to open them, then tap the PDF. “Use this folder” makes the app look here for your books from now on."
            : "Open the folder your books are in (for example Zotero), then tap “Use this folder”.",
        ),
        crumbs,
        list,
        h(
          "div",
          { class: "sheet-actions" },
          back,
          use,
          button("Cancel", () => finish(undefined)),
        ),
      ),
    );
    document.body.append(sheet);
    void show();
  });
}

export const driveProblem = (error: unknown) =>
  error instanceof DriveError
    ? error.message
    : `Google Drive didn't work: ${(error as Error)?.message ?? error}`;
