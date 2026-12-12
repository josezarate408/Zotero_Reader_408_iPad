/** Zotero Reader 408 for iPad: which screen is showing. */
import { zoteroAccount } from "./store";
import { renderLibrary } from "./ui/library";
import { openReader, type Paper } from "./ui/reader";
import { renderSettings } from "./ui/settings";

const root = document.getElementById("app")!;

function library(): void {
  renderLibrary(root, reader, settings);
}
function settings(): void {
  renderSettings(root, library);
}
function reader(paper: Paper): void {
  void openReader(root, paper, library, settings);
}

if (zoteroAccount()) library();
else settings();
