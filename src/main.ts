/** Zotero Reader 408 for iPad: which screen is showing. */
import { h, toast } from "./dom";
import { zoteroAccount } from "./store";
import { sendWaitingChanges, waitingChanges } from "./zotero";
import { sendWaitingSummaries } from "./summaries";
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

// ---- Working without internet ----
// The app's own files are kept on the iPad by a service worker; Zotero's
// answers and highlights made offline are kept by zotero.ts.
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("./sw.js").catch(() => {
    /* Not available (private browsing): the app still works online. */
  });

const chip = h("div", { class: "net-chip", role: "status", hidden: true });
document.body.append(chip);
let lastWaiting = waitingChanges();
let servedKept = false;
const showNet = () => {
  const waiting = waitingChanges();
  const off = !navigator.onLine || servedKept;
  if (waiting > lastWaiting && off)
    toast(
      "No internet: kept on this iPad. It goes to Zotero when you're back online.",
    );
  lastWaiting = waiting;
  const parts = [
    off ? "Offline" : "",
    waiting
      ? `${waiting} change${waiting > 1 ? "s" : ""} waiting for Zotero`
      : "",
  ].filter(Boolean);
  chip.hidden = !parts.length;
  chip.textContent = parts.join(" · ");
  chip.classList.toggle("off", off);
};
/** Handwritten summaries written offline go once Zotero can be reached. */
let sendingSummaries = false;
const sendSummaries = async () => {
  if (sendingSummaries || !navigator.onLine || !zoteroAccount()) return;
  sendingSummaries = true;
  try {
    const sent = await sendWaitingSummaries();
    if (sent)
      toast(
        `${sent} summar${sent > 1 ? "ies" : "y"} written offline ${sent > 1 ? "were" : "was"} saved to Zotero.`,
      );
  } finally {
    sendingSummaries = false;
  }
};
const send = async () => {
  void sendSummaries();
  if (!navigator.onLine || !waitingChanges()) return;
  const sent = await sendWaitingChanges();
  if (sent) {
    servedKept = false;
    toast(
      `Back online: ${sent} change${sent > 1 ? "s" : ""} made offline ${sent > 1 ? "were" : "was"} sent to Zotero.`,
    );
  }
  showNet();
};
window.addEventListener("zotero-offline", () => {
  servedKept = true;
  showNet();
});
window.addEventListener("zotero-outbox", showNet);
window.addEventListener("offline", showNet);
window.addEventListener("online", () => {
  servedKept = false;
  showNet();
  void send();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void send();
});
showNet();
void send();
