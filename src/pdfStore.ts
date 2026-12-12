/**
 * PDFs picked from Files (Google Drive, iCloud Drive…), kept on this iPad
 * so each paper is picked only once. Stored in the browser's IndexedDB for
 * this site, keyed by the Zotero attachment. Nothing here leaves the iPad.
 */
const DB = "zr408ipad-pdfs";
const STORE = "pdfs";

export type SavedPDF = {
  key: string;
  name: string;
  size: number;
  saved: number;
  data: ArrayBuffer;
};

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE, { keyPath: "key" });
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

/** The PDF remembered for a Zotero attachment, if any. */
export async function savedPDF(key: string): Promise<SavedPDF | undefined> {
  try {
    return (await run("readonly", (s) => s.get(key))) as SavedPDF | undefined;
  } catch {
    return undefined;
  }
}

/** Remembers a picked PDF. Returns false if the iPad refused to store it. */
export async function savePDF(
  key: string,
  name: string,
  data: ArrayBuffer,
): Promise<boolean> {
  try {
    // Ask Safari to keep these files rather than clear them when space is short.
    await navigator.storage?.persist?.().catch(() => false);
    await run("readwrite", (s) =>
      s.put({ key, name, size: data.byteLength, saved: Date.now(), data }),
    );
    return true;
  } catch {
    return false;
  }
}

export async function forgetPDF(key: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(key));
  } catch {
    /* Nothing stored. */
  }
}

/** How many PDFs are kept and how much space they use. */
export async function savedSummary(): Promise<{
  count: number;
  bytes: number;
}> {
  try {
    const all = (await run("readonly", (s) => s.getAll())) as SavedPDF[];
    return {
      count: all.length,
      bytes: all.reduce((sum, p) => sum + (p.size || 0), 0),
    };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export async function forgetAllPDFs(): Promise<void> {
  try {
    await run("readwrite", (s) => s.clear());
  } catch {
    /* Nothing stored. */
  }
}
