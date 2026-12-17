/**
 * Google Drive, read straight from the app: for PDFs that a Zotero plugin
 * on the Mac moved to Google Drive (and that the iPad's Files window may
 * not list). You sign in with Google once; the app may then only READ your
 * Drive. Nothing is written there.
 *
 * Google's sign-in needs a "client ID" made in your own Google Cloud
 * project (Settings explains how); it is not secret, and it is kept only
 * in this browser.
 */
import {
  driveFolderName,
  driveToken,
  googleClientId,
  setDriveToken,
} from "./store";

const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const API = "https://www.googleapis.com/drive/v3";

export type DriveFile = {
  id: string;
  name: string;
  size?: string;
  /** The folder it is in, for the list ("Zotero", "Zotero / Books"). */
  where?: string;
};

export class DriveError extends Error {
  constructor(
    message: string,
    /** Signing in again (a tap) would fix it. */
    readonly signIn = false,
  ) {
    super(message);
  }
}

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};
type TokenClient = {
  requestAccessToken: (options?: { prompt?: string }) => void;
};
type GoogleAccounts = {
  oauth2: {
    initTokenClient: (config: {
      client_id: string;
      scope: string;
      callback: (response: TokenResponse) => void;
      error_callback?: (error: { type?: string; message?: string }) => void;
    }) => TokenClient;
    revoke: (token: string, done?: () => void) => void;
  };
};
declare global {
  interface Window {
    google?: { accounts?: GoogleAccounts };
  }
}

/** Set up in Settings? */
export const driveReady = () => !!googleClientId();

let script: Promise<GoogleAccounts> | undefined;
/** Google's sign-in script, loaded the first time it is needed. */
function accounts(): Promise<GoogleAccounts> {
  script ??= new Promise<GoogleAccounts>((resolve, reject) => {
    if (window.google?.accounts) return resolve(window.google.accounts);
    const tag = document.createElement("script");
    tag.src = "https://accounts.google.com/gsi/client";
    tag.async = true;
    tag.onload = () =>
      window.google?.accounts
        ? resolve(window.google.accounts)
        : reject(new DriveError("Google's sign-in did not load."));
    tag.onerror = () =>
      reject(
        new DriveError(
          "Couldn't reach Google to sign in. Check your internet connection.",
        ),
      );
    document.head.append(tag);
  }).catch((error) => {
    script = undefined;
    throw error;
  });
  return script;
}

/** A token still good for a minute or more, without asking. */
function savedToken(): string | undefined {
  const t = driveToken();
  return t && t.expires > Date.now() + 60_000 ? t.token : undefined;
}

/** Signed in already (no tap needed to read Drive now)? */
export const driveSignedIn = () => !!savedToken();

/**
 * Signs in with Google (a window from Google opens the first time; later
 * it closes by itself). Must run from a tap: Safari blocks it otherwise.
 */
export async function signInToDrive(): Promise<string> {
  const id = googleClientId();
  if (!id)
    throw new DriveError(
      "Set up Google Drive in Settings first (it takes a few minutes, once).",
    );
  const google = await accounts();
  return new Promise<string>((resolve, reject) => {
    const client = google.oauth2.initTokenClient({
      client_id: id,
      scope: SCOPE,
      callback: (response) => {
        if (!response.access_token) {
          reject(
            new DriveError(
              response.error === "access_denied"
                ? "Google sign-in was cancelled, or reading Drive wasn't allowed."
                : `Google sign-in didn't work: ${response.error_description || response.error || "no answer"}.`,
              true,
            ),
          );
          return;
        }
        setDriveToken({
          token: response.access_token,
          expires: Date.now() + (response.expires_in ?? 3600) * 1000,
        });
        resolve(response.access_token);
      },
      error_callback: (error) =>
        reject(
          new DriveError(
            error.type === "popup_closed"
              ? "The Google window was closed before signing in."
              : error.type === "popup_failed_to_open"
                ? "Safari blocked Google's sign-in window. Tap the button again."
                : `Google sign-in didn't work${error.message ? `: ${error.message}` : "."}`,
            true,
          ),
        ),
    });
    client.requestAccessToken({ prompt: driveToken() ? "" : "consent" });
  });
}

/** Forgets the sign-in on this iPad (and tells Google). */
export async function signOutOfDrive(): Promise<void> {
  const t = driveToken();
  setDriveToken(undefined);
  if (t)
    await accounts()
      .then((g) => new Promise<void>((done) => g.oauth2.revoke(t.token, done)))
      .catch(() => undefined);
}

async function call(path: string, token?: string): Promise<Response> {
  const bearer = token ?? savedToken();
  if (!bearer) throw new DriveError("Sign in to Google Drive.", true);
  let response: Response;
  try {
    response = await fetch(API + path, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
  } catch {
    throw new DriveError(
      "Couldn't reach Google Drive. Check your internet connection.",
    );
  }
  if (response.status === 401) {
    setDriveToken(undefined);
    throw new DriveError("Sign in to Google Drive again.", true);
  }
  if (response.status === 403)
    throw new DriveError(
      "Google Drive refused. In Google Cloud, check that the Google Drive API is turned on for your project.",
    );
  if (!response.ok)
    throw new DriveError(
      `Google Drive answered with an error (${response.status}).`,
    );
  return response;
}

const quote = (s: string) =>
  `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

async function search(q: string, token?: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let page = "";
  for (let i = 0; i < 10; i++) {
    const params = new URLSearchParams({
      q,
      fields: "nextPageToken,files(id,name,size)",
      pageSize: "200",
      orderBy: "name",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    if (page) params.set("pageToken", page);
    const body = (await (await call(`/files?${params}`, token)).json()) as {
      files?: DriveFile[];
      nextPageToken?: string;
    };
    out.push(...(body.files ?? []));
    if (!body.nextPageToken) break;
    page = body.nextPageToken;
  }
  return out;
}

const PDF = "mimeType = 'application/pdf' and trashed = false";
const FOLDER =
  "mimeType = 'application/vnd.google-apps.folder' and trashed = false";

/**
 * The PDF with this name (as Zotero has it), anywhere in your Drive.
 * Several with the same name: the ones in your Zotero folder come first.
 */
export async function findPDF(
  name: string,
  token?: string,
): Promise<DriveFile[]> {
  if (!name) return [];
  const exact = await search(`name = ${quote(name)} and ${PDF}`, token);
  if (exact.length) return exact;
  // Renamed a little (a plugin may shorten long names): the start of it.
  const start = name
    .replace(/\.pdf$/i, "")
    .slice(0, 40)
    .trim();
  return start.length >= 8
    ? search(`name contains ${quote(start)} and ${PDF}`, token)
    : [];
}

/** Every PDF in your Zotero folder (and the folders inside it). */
export async function zoteroFolderPDFs(token?: string): Promise<DriveFile[]> {
  const folderName = driveFolderName();
  const roots = await search(
    `name = ${quote(folderName)} and ${FOLDER}`,
    token,
  );
  if (!roots.length)
    throw new DriveError(
      `There is no folder called “${folderName}” in your Google Drive. Change the folder name in Settings → Google Drive.`,
    );
  const files: DriveFile[] = [];
  const queue = roots.map((r) => ({ id: r.id, where: r.name, depth: 0 }));
  for (let i = 0; i < queue.length && i < 60; i++) {
    const folder = queue.at(i)!;
    const inside = `${quote(folder.id)} in parents`;
    for (const f of await search(`${inside} and ${PDF}`, token))
      files.push({ ...f, where: folder.where });
    if (folder.depth < 3)
      for (const sub of await search(`${inside} and ${FOLDER}`, token))
        queue.push({
          id: sub.id,
          where: `${folder.where} / ${sub.name}`,
          depth: folder.depth + 1,
        });
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

/** Downloads a PDF from Drive, telling how far it got (0 to 1). */
export async function downloadPDF(
  file: DriveFile,
  progress?: (done: number) => void,
  token?: string,
): Promise<ArrayBuffer> {
  const response = await call(
    `/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
    token,
  );
  const total = Number(file.size) || 0;
  if (!response.body || !total || !progress) return response.arrayBuffer();
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    progress(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out.buffer;
}
