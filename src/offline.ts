/**
 * Zotero's answers kept on this iPad (your collections, papers and their
 * highlights), so the library and your highlights show without internet.
 * Stored in IndexedDB for this site; nothing here leaves the iPad.
 */
const DB = "zr408ipad-cache";
const STORE = "responses";

type Kept = { path: string; body: string; total: string; version: string };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE, { keyPath: "path" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  try {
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
  } catch {
    return undefined;
  }
}

/** Keeps a copy of a Zotero answer (fire and forget). */
export async function keepResponse(
  path: string,
  response: Response,
): Promise<void> {
  try {
    const body = await response.text();
    await run("readwrite", (s) =>
      s.put({
        path,
        body,
        total: response.headers.get("Total-Results") ?? "",
        version: response.headers.get("Last-Modified-Version") ?? "",
      } satisfies Kept),
    );
  } catch {
    /* Not kept: it will be fetched again next time. */
  }
}

/** The kept copy of a Zotero answer, as if it had just arrived. */
export async function keptResponse(
  path: string,
): Promise<Response | undefined> {
  const kept = (await run("readonly", (s) => s.get(path))) as Kept | undefined;
  if (!kept) return undefined;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (kept.total) headers["Total-Results"] = kept.total;
  if (kept.version) headers["Last-Modified-Version"] = kept.version;
  return new Response(kept.body, { status: 200, headers });
}

export async function forgetResponses(): Promise<void> {
  await run("readwrite", (s) => s.clear());
}
