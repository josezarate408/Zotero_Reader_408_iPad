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
  inReadingOrder,
  md5,
  paperNoteHTML,
  type Stroke,
} from "./shared/ink";
import {
  ZoteroError,
  checkNotesAccess,
  collectionsOf,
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

/**
 * Forgets a summary here. In Zotero it leaves the paper's one note: the
 * note is written again without it, or deleted when it was the last one.
 */
export async function removeSummary(summary: Summary): Promise<void> {
  await run("readwrite", (s) => s.delete(summary.id));
  changed();
  if (!summary.noteKey) return;
  const rest = (await summariesFor(summary.attachmentKey)).filter(hasWriting);
  if (rest.length) {
    await queue(() => sendPaper(summary.attachmentKey, undefined, true)).catch(
      () => undefined,
    );
    if (summary.imageKey)
      await deleteNow(summary.imageKey).catch(() => undefined);
  } else {
    if (summary.imageKey)
      await deleteNow(summary.imageKey).catch(() => undefined);
    await deleteNow(summary.noteKey).catch(() => undefined);
  }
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

let busy: Promise<unknown> = Promise.resolve();
/** Zotero work runs one job at a time, so two sends never race. */
function queue<T>(work: () => Promise<T>): Promise<T> {
  const job = busy.then(work);
  busy = job.catch(() => undefined);
  return job;
}

/**
 * Sends a summary to Zotero. Each paper or book has ONE note holding all
 * its summaries, so this writes that whole note again with this one in it.
 */
export function sendSummary(summary: Summary): Promise<Summary> {
  return queue(async () => {
    const all = await sendPaper(summary.attachmentKey, summary);
    return all.find((x) => x.id === summary.id) ?? summary;
  });
}

/** Merges fields into the stored copy (written on meanwhile? that stays). */
async function store(
  id: string,
  attachmentKey: string,
  fields: Partial<Summary>,
): Promise<Summary | undefined> {
  const latest = (await summariesFor(attachmentKey)).find((x) => x.id === id);
  if (!latest) return undefined; // deleted meanwhile: it stays deleted
  const merged = { ...latest, ...fields };
  await keepSummaryInk(merged);
  return merged;
}

const inkOf = (s: Summary) =>
  s.strokes.some((k) => k.points.length)
    ? md5(new TextEncoder().encode(JSON.stringify(s.strokes)))
    : "";

/**
 * Writes the paper's one note: creates it if needed, uploads the pictures
 * whose ink changed, then the note's text with every summary in reading
 * order. Summaries that each had their own note before are moved into it,
 * and their old notes deleted.
 */
async function sendPaper(
  attachmentKey: string,
  given?: Summary,
  force = false,
): Promise<Summary[]> {
  let list = await summariesFor(attachmentKey);
  if (given) {
    const i = list.findIndex((x) => x.id === given.id);
    if (i >= 0 && given.updated > list.at(i)!.updated) list[i] = given;
  }
  const written = inReadingOrder(list.filter(hasWriting));
  if (!written.length) return list;
  // The note: the one the first-written summary is in.
  const owner = [...written]
    .filter((x) => x.noteKey)
    .sort((a, b) => a.created - b.created)
    .at(0);
  let noteKey = owner?.noteKey;
  let noteVersion = owner?.noteVersion ?? 0;
  const strays = new Set(
    list.map((x) => x.noteKey).filter((k): k is string => !!k && k !== noteKey),
  );
  if (
    !force &&
    !strays.size &&
    !written.some((x) => x.sent !== x.updated || x.noteKey !== noteKey)
  )
    return list;
  const versions = new Map(written.map((x) => [x.id, x.updated]));
  const first = written.at(0)!;
  try {
    await checkNotesAccess();
    // Written before summaries knew the PDF's collections: look them up.
    if (!first.parentKey && !first.collections?.length)
      first.collections = await collectionsOf(attachmentKey).catch(
        () => undefined,
      );
    if (!noteKey) {
      const note = await createNote(
        first.parentKey,
        paperNoteHTML({ paper: first.paper, sections: [] }),
        first.collections,
      );
      noteKey = note.key;
      noteVersion = note.version;
    }
    const oldImages: string[] = [];
    // Every summary now belongs to this note (kept at once: no second note
    // is made if something below fails).
    for (const x of written) {
      if (x.noteKey === noteKey) continue;
      // Its picture belonged to an old note: it is uploaded again here.
      if (x.imageKey) oldImages.push(x.imageKey);
      x.noteKey = noteKey;
      x.imageKey = undefined;
      x.imageInk = undefined;
      await store(x.id, attachmentKey, {
        noteKey,
        noteVersion,
        imageKey: undefined,
        imageInk: undefined,
      });
    }
    // A summary rubbed out entirely leaves the note with its picture.
    for (const x of list)
      if (!hasWriting(x) && x.imageKey) {
        oldImages.push(x.imageKey);
        await store(x.id, attachmentKey, {
          imageKey: undefined,
          imageInk: undefined,
        });
      }
    const sections = [];
    for (const x of written) {
      const ink = inkOf(x);
      if (ink && ink !== x.imageInk) {
        const picture = await inkPicture(x.strokes);
        if (x.imageKey) oldImages.push(x.imageKey);
        x.imageKey = await uploadNoteImage(
          noteKey,
          picture.png,
          md5(picture.png),
        );
        x.imageInk = ink;
        await store(x.id, attachmentKey, {
          imageKey: x.imageKey,
          imageInk: ink,
        });
      } else if (!ink && x.imageKey) {
        oldImages.push(x.imageKey);
        x.imageKey = undefined;
        x.imageInk = undefined;
      }
      const size = pictureSize(x.strokes);
      sections.push({
        title: x.title,
        text: x.text,
        imageKey: x.imageKey,
        // Shown at a comfortable reading size in Zotero's notes.
        imageWidth: x.imageKey ? 640 : undefined,
        imageHeight: x.imageKey ? (640 * size.height) / size.width : undefined,
        day: day(x.created),
      });
    }
    const html = paperNoteHTML({ paper: first.paper, sections });
    try {
      noteVersion = await updateNote(
        noteKey,
        noteVersion,
        html,
        first.parentKey ? undefined : first.collections,
      );
    } catch (error) {
      // The note was deleted in Zotero: write it again from here.
      if (error instanceof ZoteroError && error.status === 404 && !force) {
        for (const x of list)
          await store(x.id, attachmentKey, {
            noteKey: undefined,
            noteVersion: undefined,
            imageKey: undefined,
            imageInk: undefined,
          });
        return sendPaper(attachmentKey, undefined, true);
      }
      throw error;
    }
    for (const key of oldImages) void deleteNow(key).catch(() => undefined);
    for (const key of strays) void deleteNow(key).catch(() => undefined);
    const out: Summary[] = [];
    for (const x of list) {
      const done = hasWriting(x)
        ? await store(x.id, attachmentKey, {
            noteKey,
            noteVersion,
            imageKey: x.imageKey,
            imageInk: x.imageInk,
            sent: versions.get(x.id),
            problem: undefined,
          })
        : x;
      if (done) out.push(done);
    }
    return out;
  } catch (error) {
    const offline = error instanceof ZoteroError && error.offline;
    if (!offline)
      for (const x of written)
        await store(x.id, attachmentKey, {
          problem: String((error as Error)?.message ?? error),
        }).catch(() => undefined);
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
  const waiting = (await allSummaries()).filter(isWaiting);
  const papers = new Map<string, Summary>();
  for (const s of waiting) papers.set(s.attachmentKey, s);
  for (const s of papers.values()) {
    try {
      await sendSummary(s);
    } catch (error) {
      if (error instanceof ZoteroError && error.offline) return 0;
    }
  }
  const left = (await allSummaries()).filter(isWaiting).length;
  return waiting.length - left;
}
