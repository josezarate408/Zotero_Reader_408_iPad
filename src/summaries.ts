/**
 * Handwritten summaries, kept on this iPad (IndexedDB) the moment you write,
 * and sent to Zotero as a note under the paper with the handwriting as a
 * picture in it. Without internet they wait here and go later.
 */
import {
  PAPER_WIDTH,
  drawStroke,
  hasWriting,
  inkBottom,
  md5,
  summaryNoteHTML,
  type Stroke,
} from "./shared/ink";
import {
  ZoteroError,
  createNote,
  deleteNow,
  updateNote,
  uploadNoteImage,
} from "./zotero";

export type Summary = {
  id: string;
  attachmentKey: string;
  /** The paper the note goes under (none for a PDF on its own). */
  parentKey?: string;
  /** The PDF's collections: a summary of a PDF with no parent item goes
   * there, so it shows beside the PDF on the Mac. */
  collections?: string[];
  /** "Morgan 2021", for the note's last line. */
  paper: string;
  title: string;
  chapter?: string;
  chapterStart?: number;
  pageIndex: number;
  pageLabel: string;
  strokes: Stroke[];
  text: string;
  /** The paper's height in paper units (it grows as you write). */
  height: number;
  created: number;
  updated: number;
  noteKey?: string;
  noteVersion?: number;
  imageKey?: string;
  /** The ink that the picture in Zotero shows (its md5). */
  imageInk?: string;
  /** `updated` as it was when last sent; differs while a change waits. */
  sent?: number;
  /** Why Zotero refused it last time (not for "no internet"). */
  problem?: string;
};

const DB = "zr408ipad-summaries";
const STORE = "summaries";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "id" });
      store.createIndex("attachment", "attachmentKey");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const changed = () => window.dispatchEvent(new Event("zr-summaries"));

/** A paper's summaries, newest first. */
export async function summariesFor(attachmentKey: string): Promise<Summary[]> {
  try {
    const list = await run<Summary[]>("readonly", (s) =>
      s.index("attachment").getAll(attachmentKey),
    );
    return list.sort((a, b) => b.created - a.created);
  } catch {
    return [];
  }
}

async function allSummaries(): Promise<Summary[]> {
  try {
    return await run<Summary[]>("readonly", (s) => s.getAll());
  } catch {
    return [];
  }
}

export async function keepSummaryInk(summary: Summary): Promise<void> {
  await run("readwrite", (s) => s.put(summary));
  changed();
}

/** Forgets a summary here and deletes its note in Zotero. */
export async function removeSummary(summary: Summary): Promise<void> {
  await run("readwrite", (s) => s.delete(summary.id));
  changed();
  if (summary.noteKey)
    // Zotero deletes the note's picture with it.
    await deleteNow(summary.noteKey).catch(() => undefined);
}

export function newSummary(
  fields: Omit<
    Summary,
    "id" | "strokes" | "text" | "height" | "created" | "updated"
  >,
): Summary {
  const now = Date.now();
  return {
    id: `s${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    strokes: [],
    text: "",
    height: 1300,
    created: now,
    updated: now,
    ...fields,
  };
}

export const isWaiting = (s: Summary) => hasWriting(s) && s.sent !== s.updated;

/** How many summaries still have to reach Zotero. */
export async function waitingSummaries(): Promise<number> {
  return (await allSummaries()).filter(isWaiting).length;
}

/**
 * The handwriting as a PNG: dark ink on white (so it reads in Zotero's dark
 * mode too), cut off just below the last line written.
 */
export async function inkPicture(
  strokes: Stroke[],
): Promise<{ png: Uint8Array; width: number; height: number }> {
  const { width, height } = pictureSize(strokes);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, width, height);
  for (const stroke of strokes) drawStroke(pen, stroke, 1);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob)
    throw new Error("The handwriting could not be turned into a picture.");
  return { png: new Uint8Array(await blob.arrayBuffer()), width, height };
}

const day = (t: number) =>
  new Date(t).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

let busy = Promise.resolve();
/**
 * Sends one summary to Zotero: the note first (so the picture has a note to
 * belong to), then the picture if the ink changed, then the note's text
 * pointing at the picture. One at a time.
 */
export function sendSummary(summary: Summary): Promise<Summary> {
  const job = busy.then(() => send(summary));
  busy = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}

async function send(summary: Summary): Promise<Summary> {
  // Sends wait in line: one queued earlier may have sent this already, or
  // made its note. Start from what is stored, so no second note is made.
  const stored = (await summariesFor(summary.attachmentKey)).find(
    (x) => x.id === summary.id,
  );
  if (stored?.sent !== undefined && stored.sent >= summary.updated)
    return stored;
  const s = stored?.noteKey
    ? {
        ...summary,
        noteKey: stored.noteKey,
        noteVersion: stored.noteVersion,
        imageKey: stored.imageKey,
        imageInk: stored.imageInk,
      }
    : { ...summary };
  const version = s.updated;
  const ink = s.strokes.some((k) => k.points.length)
    ? md5(new TextEncoder().encode(JSON.stringify(s.strokes)))
    : "";
  let size = { width: 0, height: 0 };
  const html = (imageKey?: string) =>
    summaryNoteHTML({
      title: s.title,
      text: s.text,
      imageKey,
      // Shown at a comfortable reading size in Zotero's notes.
      imageWidth: imageKey ? 640 : undefined,
      imageHeight:
        imageKey && size.width ? (640 * size.height) / size.width : undefined,
      day: day(s.created),
      paper: s.paper,
    });
  try {
    if (!s.noteKey) {
      const note = await createNote(s.parentKey, html(), s.collections);
      s.noteKey = note.key;
      s.noteVersion = note.version;
      s.imageKey = undefined;
      s.imageInk = undefined;
      await keepSummaryInk(s);
    }
    const old = s.imageKey;
    if (ink && ink !== s.imageInk) {
      const picture = await inkPicture(s.strokes);
      size = picture;
      s.imageKey = await uploadNoteImage(
        s.noteKey,
        picture.png,
        md5(picture.png),
      );
      s.imageInk = ink;
    } else if (!ink) {
      s.imageKey = undefined;
      s.imageInk = undefined;
    } else if (s.imageKey) {
      size = pictureSize(s.strokes);
    }
    try {
      s.noteVersion = await updateNote(
        s.noteKey,
        s.noteVersion ?? 0,
        html(s.imageKey),
      );
    } catch (error) {
      // The note was deleted in Zotero: write it again from here.
      if (error instanceof ZoteroError && error.status === 404) {
        s.noteKey = undefined;
        s.imageKey = undefined;
        s.imageInk = undefined;
        await keepSummaryInk(s);
        return send(s);
      }
      throw error;
    }
    if (old && old !== s.imageKey) void deleteNow(old).catch(() => undefined);
    // Written on since this send began? Then it still waits.
    const latest = (await summariesFor(s.attachmentKey)).find(
      (x) => x.id === s.id,
    );
    const merged: Summary = {
      ...(latest ?? s),
      noteKey: s.noteKey,
      noteVersion: s.noteVersion,
      imageKey: s.imageKey,
      imageInk: s.imageInk,
      sent: version,
      problem: undefined,
    };
    // Deleted meanwhile? Then it stays deleted here.
    if (latest) await keepSummaryInk(merged);
    return merged;
  } catch (error) {
    const offline = error instanceof ZoteroError && error.offline;
    // Keep the newest writing, and the note it already has in Zotero.
    const latest = await summariesFor(s.attachmentKey)
      .then((all) => all.find((x) => x.id === s.id))
      .catch(() => undefined);
    const kept = {
      ...(latest ?? s),
      noteKey: s.noteKey,
      noteVersion: s.noteVersion,
      imageKey: s.imageKey,
      imageInk: s.imageInk,
      problem: offline ? undefined : String((error as Error)?.message ?? error),
    };
    await keepSummaryInk(kept).catch(() => undefined);
    throw error;
  }
}

/** The picture's size for some ink: the page's width, down to the ink. */
function pictureSize(strokes: Stroke[]) {
  return {
    width: PAPER_WIDTH,
    height: Math.max(160, Math.ceil(inkBottom(strokes) + 40)),
  };
}

/** Sends every summary still waiting (after being offline). */
export async function sendWaitingSummaries(): Promise<number> {
  let sent = 0;
  for (const s of (await allSummaries()).filter(isWaiting)) {
    try {
      await sendSummary(s);
      sent++;
    } catch (error) {
      if (error instanceof ZoteroError && error.offline) break;
    }
  }
  return sent;
}
