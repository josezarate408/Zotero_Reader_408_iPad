/** Sorting out what Google Drive lists: folders, PDFs and shortcuts. */

export type DriveFile = {
  id: string;
  name: string;
  size?: string;
  /** The folder it is in, for the list ("Zotero", "Zotero / Books"). */
  where?: string;
};

/** A folder in Drive, as the folder browser lists it. */
export type DriveFolder = { id: string; name: string; shared?: boolean };

/** One entry as Drive's API sends it. */
export type RawFile = DriveFile & {
  mimeType?: string;
  shared?: boolean;
  shortcutDetails?: { targetId?: string; targetMimeType?: string };
};

export const PDF_TYPE = "application/pdf";
export const FOLDER_TYPE = "application/vnd.google-apps.folder";
export const SHORTCUT_TYPE = "application/vnd.google-apps.shortcut";

/**
 * Splits what Drive listed into folders and PDFs, following shortcuts to
 * what they point to (a shared folder added to My Drive is often one).
 */
export function sortOut(files: RawFile[]): {
  folders: DriveFolder[];
  pdfs: DriveFile[];
} {
  const folders: DriveFolder[] = [];
  const pdfs: DriveFile[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    const link = f.mimeType === SHORTCUT_TYPE ? f.shortcutDetails : undefined;
    const id = link?.targetId ?? f.id;
    const type = link ? link.targetMimeType : f.mimeType;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (type === FOLDER_TYPE)
      folders.push({ id, name: f.name, shared: !!f.shared || !!link });
    else if (type === PDF_TYPE || (!type && /\.pdf$/i.test(f.name)))
      pdfs.push({ id, name: f.name, size: link ? undefined : f.size });
  }
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name);
  return { folders: folders.sort(byName), pdfs: pdfs.sort(byName) };
}
