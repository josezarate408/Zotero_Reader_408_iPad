/**
 * Settings kept on this iPad only (the browser's storage for this site).
 * Keys never leave the device except in requests to Zotero and the AI
 * service the reader chose.
 */
import {
  providerById,
  type Provider,
  type ProviderId,
} from "./shared/providers";

const PREFIX = "zr408ipad.";

function read(name: string): string {
  try {
    return localStorage.getItem(PREFIX + name) ?? "";
  } catch {
    return "";
  }
}
function write(name: string, value: string): void {
  try {
    if (value) localStorage.setItem(PREFIX + name, value);
    else localStorage.removeItem(PREFIX + name);
  } catch {
    /* Private browsing or storage turned off: settings last this visit. */
    memory.set(name, value);
  }
}
const memory = new Map<string, string>();
const get = (name: string) => read(name) || memory.get(name) || "";

export type ZoteroAccount = {
  key: string;
  userID: number;
  username: string;
  canWrite: boolean;
};

export function zoteroAccount(): ZoteroAccount | undefined {
  const key = get("zoteroKey");
  const userID = Number(get("zoteroUser"));
  if (!key || !userID) return undefined;
  return {
    key,
    userID,
    username: get("zoteroName"),
    canWrite: get("zoteroWrite") === "1",
  };
}
export function saveZoteroAccount(account: ZoteroAccount | undefined): void {
  if (account) keepStorage();
  write("zoteroKey", account?.key ?? "");
  write("zoteroUser", account ? String(account.userID) : "");
  write("zoteroName", account?.username ?? "");
  write("zoteroWrite", account?.canWrite ? "1" : "");
}

export function aiProvider(): Provider {
  return providerById(get("aiProvider") || "deepseek");
}
export function setAIProvider(id: ProviderId): void {
  write("aiProvider", id);
}
export function aiKey(id: ProviderId = aiProvider().id): string {
  return get(`aiKey.${id}`);
}
export function setAIKey(key: string, id: ProviderId = aiProvider().id): void {
  write(`aiKey.${id}`, key.trim());
}
export function aiModel(provider: Provider = aiProvider()): string {
  return get(`aiModel.${provider.id}`) || provider.defaultModel;
}
export function setAIModel(
  model: string,
  provider: Provider = aiProvider(),
): void {
  write(`aiModel.${provider.id}`, model.trim());
}

/** Where the reader was in each PDF, so it opens there next time. */
export function lastPage(attachmentKey: string): number {
  return Number(get(`page.${attachmentKey}`)) || 0;
}
export function setLastPage(attachmentKey: string, pageIndex: number): void {
  write(`page.${attachmentKey}`, String(pageIndex));
}

/** Quiz scores for each chapter of a book, keyed "start-end" (page indexes). */
export type ChapterScore = { right: number; total: number; at: number };
export function chapterScores(
  attachmentKey: string,
): Record<string, ChapterScore> {
  try {
    const parsed = JSON.parse(get(`chapters.${attachmentKey}`) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
export function setChapterScore(
  attachmentKey: string,
  chapter: string,
  score: ChapterScore,
): void {
  const all = chapterScores(attachmentKey);
  all[chapter] = score;
  write(`chapters.${attachmentKey}`, JSON.stringify(all));
}

/** Chapters found by reading a book without a table of contents. */
const CHAPTERS_VERSION = 1;
export function foundChapters(
  attachmentKey: string,
): { title: string; start: number; end: number }[] | undefined {
  try {
    const saved = JSON.parse(get(`found.${attachmentKey}`) || "null");
    return saved?.v === CHAPTERS_VERSION ? saved.chapters : undefined;
  } catch {
    return undefined;
  }
}
export function setFoundChapters(
  attachmentKey: string,
  chapters: { title: string; start: number; end: number }[],
): void {
  write(
    `found.${attachmentKey}`,
    JSON.stringify({ v: CHAPTERS_VERSION, chapters }),
  );
}

/** The version of Zotero's synced reading position last seen for a PDF. */
export function pageVersion(attachmentKey: string): number | undefined {
  const v = get(`pageVer.${attachmentKey}`);
  return v ? Number(v) : undefined;
}
export function setPageVersion(attachmentKey: string, version: number): void {
  write(`pageVer.${attachmentKey}`, String(version));
}

/** Chapter summaries, written once each (keyed "start-end"). */
export function keptSummary<T>(
  attachmentKey: string,
  chapter: string,
): T | undefined {
  try {
    return JSON.parse(get(`summaries.${attachmentKey}`) || "{}")[chapter];
  } catch {
    return undefined;
  }
}
export function keepSummary<T>(
  attachmentKey: string,
  chapter: string,
  summary: T,
): void {
  let all: Record<string, T> = {};
  try {
    all = JSON.parse(get(`summaries.${attachmentKey}`) || "{}");
  } catch {
    /* Start again. */
  }
  all[chapter] = summary;
  write(`summaries.${attachmentKey}`, JSON.stringify(all));
}

/** Changes to Zotero made offline, waiting to be sent (oldest first). */
export function outboxText(): string {
  return get("outbox");
}
export function setOutboxText(text: string): void {
  write("outbox", text);
}

/** Papers opened on this iPad, newest first (keys of parent items). */
export function recentPapers(): string[] {
  try {
    const list = JSON.parse(get("recent") || "[]");
    return Array.isArray(list) ? list.filter((k) => typeof k === "string") : [];
  } catch {
    return [];
  }
}
export function addRecentPaper(key: string): void {
  const list = [key, ...recentPapers().filter((k) => k !== key)].slice(0, 20);
  write("recent", JSON.stringify(list));
}

/** Reading options: the strip on the right, and Pencil sweeps selecting text. */
export function railOn(): boolean {
  return get("rail") !== "off";
}
export function setRailOn(on: boolean): void {
  write("rail", on ? "" : "off");
}
export function pencilSelects(): boolean {
  return get("pencilSelect") !== "off";
}
export function setPencilSelects(on: boolean): void {
  write("pencilSelect", on ? "" : "off");
}
/** Page color for reading: original, sepia or dark. */
export function pageColor(): "original" | "sepia" | "dark" {
  const saved = get("pageColor");
  return saved === "sepia" || saved === "dark" ? saved : "original";
}
export function setPageColor(color: "original" | "sepia" | "dark"): void {
  write("pageColor", color === "original" ? "" : color);
}
/** Text size: 1 fits pages to the screen's width. */
export function textSize(): number {
  const n = Number(get("textSize"));
  return n >= 1 && n <= 3 ? n : 1;
}
export function setTextSize(n: number): void {
  write("textSize", n === 1 ? "" : String(n));
}
/** The writing pad's pen size (fine, medium, bold or marker). */
export function penSize(): string {
  return get("penSize") || "medium";
}
export function setPenSize(id: string): void {
  write("penSize", id === "medium" ? "" : id);
}
/** Battery saver: pages drawn at a lower resolution. */
export function batterySaver(): boolean {
  return get("batterySaver") === "on";
}
export function setBatterySaver(on: boolean): void {
  write("batterySaver", on ? "on" : "");
}

/** Sections found in a PDF, kept so they aren't searched for again. */
const HEADINGS_VERSION = 1;
export function keptHeadings<T>(attachmentKey: string): T[] | undefined {
  try {
    const saved = JSON.parse(get(`heads.${attachmentKey}`) || "null");
    return saved?.v === HEADINGS_VERSION ? saved.list : undefined;
  } catch {
    return undefined;
  }
}
export function keepHeadings<T>(attachmentKey: string, list: T[]): void {
  write(
    `heads.${attachmentKey}`,
    JSON.stringify({ v: HEADINGS_VERSION, list }),
  );
}

/** Whether this browser lets the app keep anything between visits. */
export function storageWorks(): boolean {
  try {
    const probe = `${PREFIX}probe`;
    localStorage.setItem(probe, "1");
    const ok = localStorage.getItem(probe) === "1";
    localStorage.removeItem(probe);
    return ok;
  } catch {
    return false;
  }
}

/** True when opened from the Home Screen icon rather than a Safari tab. */
export function fromHomeScreen(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.("(display-mode: standalone)").matches === true
  );
}

/** Asks Safari to keep this app's saved data instead of clearing it. */
export function keepStorage(): void {
  void navigator.storage?.persist?.().catch(() => false);
}

/**
 * Whether Zotero's file storage has refused this browser before. If so,
 * papers go straight to "Open the PDF from Files" instead of waiting for
 * downloads that will fail.
 */
export function storageBlocked(): boolean {
  return get("storageBlocked") === "1";
}
export function setStorageBlocked(blocked: boolean): void {
  write("storageBlocked", blocked ? "1" : "");
}

/** Google Drive: your own Google Cloud client ID (not secret). */
export function googleClientId(): string {
  return get("googleClientId");
}
export function setGoogleClientId(id: string): void {
  write("googleClientId", id.trim());
}
/** The Drive folder your Zotero plugin keeps PDFs in. */
export function driveFolderName(): string {
  return get("driveFolder") || "Zotero";
}
export function setDriveFolderName(name: string): void {
  const n = name.trim();
  write("driveFolder", n === "Zotero" ? "" : n);
}
/** The folder you tapped in “Browse Drive”, if any: used before the name. */
export function driveFolderId(): string {
  return get("driveFolderId");
}
export function setDriveFolderId(id: string): void {
  write("driveFolderId", id);
}
/** Google's sign-in, good for about an hour (then a tap signs in again). */
export function driveToken(): { token: string; expires: number } | undefined {
  try {
    const t = JSON.parse(get("driveToken") || "null") as {
      token: string;
      expires: number;
    } | null;
    return t?.token ? t : undefined;
  } catch {
    return undefined;
  }
}
export function setDriveToken(
  t: { token: string; expires: number } | undefined,
): void {
  write("driveToken", t ? JSON.stringify(t) : "");
}
