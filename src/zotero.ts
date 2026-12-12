/**
 * The Zotero Web API (v3), called straight from the browser with the
 * reader's own API key. Only the personal library ("My Library") is used.
 */
import { zoteroAccount, type ZoteroAccount } from "./store";

const API = "https://api.zotero.org";

export class ZoteroError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export type ItemData = {
  key: string;
  version: number;
  itemType: string;
  parentItem?: string;
  title?: string;
  creators?: { firstName?: string; lastName?: string; name?: string }[];
  date?: string;
  contentType?: string;
  linkMode?: string;
  filename?: string;
  note?: string;
  collections?: string[];
  annotationType?: string;
  annotationText?: string;
  annotationComment?: string;
  annotationColor?: string;
  annotationPageLabel?: string;
  annotationSortIndex?: string;
  annotationPosition?: string;
  dateModified?: string;
  [field: string]: unknown;
};
export type Item = { key: string; version: number; data: ItemData };
export type Collection = {
  key: string;
  data: { key: string; name: string; parentCollection: string | false };
};

function account(): ZoteroAccount {
  const a = zoteroAccount();
  if (!a) throw new ZoteroError("Add your Zotero API key in Settings first.");
  return a;
}

function describe(status: number): string {
  if (status === 403)
    return "Zotero refused the request. Check that your API key allows access to your library (and writing, for highlights).";
  if (status === 404) return "Zotero could not find that item.";
  if (status === 412)
    return "This item changed in Zotero since it was loaded. Reload the paper and try again.";
  if (status === 429)
    return "Zotero asks to slow down. Wait a minute and try again.";
  if (status >= 500) return "Zotero's server had a problem. Try again shortly.";
  return `Zotero answered with an error (${status}).`;
}

async function request(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    key?: string;
  } = {},
): Promise<Response> {
  const key = options.key ?? account().key;
  let response: Response;
  try {
    response = await fetch(API + path, {
      method: options.method ?? "GET",
      headers: {
        "Zotero-API-Key": key,
        "Zotero-API-Version": "3",
        ...(options.body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
        ...options.headers,
      },
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ZoteroError(
      "Could not reach Zotero. Check your internet connection.",
    );
  }
  if (!response.ok)
    throw new ZoteroError(describe(response.status), response.status);
  return response;
}

const user = () => `/users/${account().userID}`;

/** Checks a key and returns the account it belongs to. */
export async function checkKey(key: string): Promise<ZoteroAccount> {
  const response = await request("/keys/current", { key: key.trim() });
  const info = (await response.json()) as {
    userID?: number;
    username?: string;
    access?: { user?: { library?: boolean; write?: boolean } };
  };
  if (!info.userID)
    throw new ZoteroError("That is not a valid Zotero API key.");
  if (!info.access?.user?.library)
    throw new ZoteroError(
      "This key cannot read your library. Create a key with “Allow library access” turned on.",
    );
  return {
    key: key.trim(),
    userID: info.userID,
    username: info.username ?? "",
    canWrite: !!info.access.user.write,
  };
}

/** All pages of a list request (Zotero returns at most 100 at a time). */
async function all<T>(path: string, max = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let start = 0; start < max; start += 100) {
    const sep = path.includes("?") ? "&" : "?";
    const response = await request(`${path}${sep}limit=100&start=${start}`);
    const page = (await response.json()) as T[];
    out.push(...page);
    const total = Number(response.headers.get("Total-Results"));
    if (page.length < 100 || (total && out.length >= total)) break;
  }
  return out;
}

export function collections(): Promise<Collection[]> {
  return all<Collection>(`${user()}/collections`);
}

/** Papers (top-level items, newest change first), optionally in one collection or matching a search. */
export async function papers(
  options: { collection?: string; search?: string; limit?: number } = {},
): Promise<Item[]> {
  const base = options.collection
    ? `${user()}/collections/${options.collection}/items/top`
    : `${user()}/items/top`;
  const query = new URLSearchParams({
    sort: "dateModified",
    direction: "desc",
    // Standalone notes are not papers; standalone PDFs are.
    itemType: "-note",
    limit: String(options.limit ?? 50),
  });
  if (options.search) query.set("q", options.search);
  const response = await request(`${base}?${query}`);
  return (await response.json()) as Item[];
}

export async function itemsByKey(keys: string[]): Promise<Item[]> {
  if (!keys.length) return [];
  const response = await request(
    `${user()}/items?itemKey=${keys.slice(0, 50).join(",")}`,
  );
  return (await response.json()) as Item[];
}

export function children(key: string): Promise<Item[]> {
  return all<Item>(`${user()}/items/${key}/children`);
}

/** The PDF file of an attachment, from Zotero's storage. */
/**
 * Downloads an attachment's PDF from Zotero's file storage. Zotero answers
 * with a link to its storage server; browsers are fussy about following it,
 * so three ways are tried in turn:
 * 1. ask Zotero for the storage link (as the Zotero web library does) and
 *    download it without any Zotero headers;
 * 2. the plain download with the key in the address, so the browser sends
 *    a simple request that may follow the redirect;
 * 3. the plain download with the key in a header.
 */
export async function pdfFile(attachmentKey: string): Promise<ArrayBuffer> {
  const path = `${user()}/items/${attachmentKey}/file`;
  const problems: string[] = [];
  const isPDF = (data: ArrayBuffer) =>
    new TextDecoder().decode(new Uint8Array(data, 0, 5)) === "%PDF-";
  let missing = false;
  const attempt = async (label: string, get: () => Promise<Response>) => {
    try {
      const response = await get();
      if (!response.ok) {
        problems.push(`${label}: ${response.status}`);
        return undefined;
      }
      const data = await response.arrayBuffer();
      if (data.byteLength > 5 && isPDF(data)) return data;
      problems.push(`${label}: not a PDF`);
    } catch (error) {
      if (error instanceof ZoteroError && error.status) {
        if (error.status === 404 && label === "header") missing = true;
        problems.push(`${label}: ${error.status}`);
      } else problems.push(`${label}: blocked`);
    }
    return undefined;
  };
  const key = account().key;
  const viaLink = await attempt("link", async () => {
    const r = await request(`${path}/view/url`);
    const url = (await r.text()).trim();
    if (!/^https:\/\//.test(url)) throw new Error("no link");
    return fetch(url);
  });
  if (viaLink) return viaLink;
  const viaQuery = await attempt("simple", () =>
    fetch(`${API}${path}?key=${encodeURIComponent(key)}`),
  );
  if (viaQuery) return viaQuery;
  const viaHeader = await attempt("header", () => request(path));
  if (viaHeader) return viaHeader;
  if (missing)
    throw new ZoteroError(
      "This PDF is not in Zotero's online storage. Turn on file syncing in Zotero on your Mac (Settings → Sync → File Syncing) so it uploads, or open it from Files instead.",
      404,
    );
  throw new ZoteroError(
    `Safari could not download this PDF from Zotero's file storage (${problems.join(", ")}). You can open it from Files instead; highlights still save to Zotero.`,
  );
}

function writeToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Creates one item and returns it as Zotero saved it. */
export async function createItem(data: Partial<ItemData>): Promise<Item> {
  if (!account().canWrite)
    throw new ZoteroError(
      "Your Zotero API key is read-only. Create a key with “Allow write access” to save highlights.",
    );
  const response = await request(`${user()}/items`, {
    method: "POST",
    body: [data],
    headers: { "Zotero-Write-Token": writeToken() },
  });
  const result = (await response.json()) as {
    successful?: Record<string, Item>;
    failed?: Record<string, { message?: string }>;
  };
  const saved = result.successful?.["0"];
  if (!saved)
    throw new ZoteroError(
      result.failed?.["0"]?.message || "Zotero did not save the item.",
    );
  return saved;
}

/** Changes some fields of an item; returns its new version. */
export async function updateItem(
  key: string,
  version: number,
  changes: Partial<ItemData>,
): Promise<number> {
  const response = await request(`${user()}/items/${key}`, {
    method: "PATCH",
    body: changes,
    headers: { "If-Unmodified-Since-Version": String(version) },
  });
  return Number(response.headers.get("Last-Modified-Version")) || version + 1;
}

/** "Rivera & Cho 2024", as Zotero shows a paper. */
export function shortCitation(data: ItemData): string {
  const names = (data.creators ?? [])
    .map((c) => c.lastName || c.name || "")
    .filter(Boolean);
  const who =
    names.length > 2
      ? `${names[0]} et al.`
      : names.length === 2
        ? `${names[0]} & ${names[1]}`
        : (names[0] ?? "");
  const year = /\d{4}/.exec(data.date ?? "")?.[0] ?? "";
  return [who, year].filter(Boolean).join(" ");
}

export async function deleteItem(key: string, version: number): Promise<void> {
  await request(`${user()}/items/${key}`, {
    method: "DELETE",
    headers: { "If-Unmodified-Since-Version": String(version) },
  });
}

/**
 * Where you stopped reading, as Zotero syncs it between your devices: the
 * setting lastPageIndex_u_<attachment key> (a page index). Undefined when
 * the paper was never opened in Zotero's reader.
 */
export async function syncedPage(
  attachmentKey: string,
): Promise<{ page: number; version: number } | undefined> {
  try {
    const response = await request(
      `${user()}/settings/lastPageIndex_u_${attachmentKey}`,
    );
    const body = (await response.json()) as {
      value?: unknown;
      version?: number;
    };
    const page = Number(body.value);
    if (!Number.isFinite(page) || page < 0) return undefined;
    return { page: Math.floor(page), version: Number(body.version) || 0 };
  } catch (error) {
    if (error instanceof ZoteroError && error.status === 404) return undefined;
    throw error;
  }
}

/** Saves where you stopped reading, so the Mac opens there too. */
export async function saveSyncedPage(
  attachmentKey: string,
  page: number,
): Promise<number | undefined> {
  if (!account().canWrite) return undefined;
  const path = `${user()}/settings/lastPageIndex_u_${attachmentKey}`;
  const put = async () => {
    const current = await syncedPage(attachmentKey);
    if (current?.page === page) return current.version;
    const response = await request(path, {
      method: "PUT",
      body: { value: page },
      headers: {
        "If-Unmodified-Since-Version": String(current?.version ?? 0),
      },
    });
    return Number(response.headers.get("Last-Modified-Version")) || undefined;
  };
  try {
    return await put();
  } catch (error) {
    // Changed on another device in between: read it again and retry once.
    if (error instanceof ZoteroError && error.status === 412) return put();
    throw error;
  }
}
