/** Settings → Google Drive: your client ID, the folder, signing in. */
import { button, h } from "../dom";
import {
  driveAccount,
  driveSignedIn,
  signInToDrive,
  signOutOfDrive,
  zoteroFolderPDFs,
} from "../drive";
import {
  driveFolderName,
  googleClientId,
  setDriveFolderId,
  setDriveFolderName,
  setGoogleClientId,
} from "../store";
import { browseDrive, driveProblem } from "./drivePick";

const link = (href: string, text: string) =>
  h("a", { href, target: "_blank", rel: "noopener" }, text);

export function driveSection(): HTMLElement {
  const origin = location.origin;
  const clientId = h("input", {
    type: "text",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "….apps.googleusercontent.com",
    "aria-label": "Google client ID",
  });
  clientId.value = googleClientId();
  const folder = h("input", {
    type: "text",
    autocomplete: "off",
    "aria-label": "Drive folder",
  });
  folder.value = driveFolderName();
  folder.addEventListener("change", () => {
    // A typed name replaces a folder chosen by browsing.
    setDriveFolderId("");
    setDriveFolderName(folder.value);
  });
  const status = h("p", { class: "status", role: "status" });
  const showState = () => {
    status.className = "status";
    status.textContent = !googleClientId()
      ? "Not set up yet."
      : driveSignedIn()
        ? "Signed in: the app can open PDFs from your Drive."
        : "Set up. Tap Connect (or “Open from Google Drive” on a paper) to sign in.";
    disconnect.hidden = !googleClientId();
    choose.hidden = !googleClientId();
  };
  const connect = button(
    "Connect",
    async () => {
      const id = clientId.value.trim();
      if (!/\.apps\.googleusercontent\.com$/.test(id)) {
        status.className = "status error";
        status.textContent =
          "That doesn't look like a client ID. It ends in “.apps.googleusercontent.com”.";
        return;
      }
      setGoogleClientId(id);
      if (folder.value.trim() !== driveFolderName()) {
        setDriveFolderId("");
        setDriveFolderName(folder.value);
      }
      connect.disabled = true;
      status.className = "status";
      status.textContent = "Signing in with Google…";
      try {
        await signInToDrive();
        const who = await driveAccount().catch(() => "");
        const as = who ? ` as ${who}` : "";
        status.textContent = `Signed in${as}. Looking for your “${driveFolderName()}” folder…`;
        const pdfs = await zoteroFolderPDFs();
        status.className = "status ok";
        status.textContent = `Connected${as}: ${pdfs.length} PDF${pdfs.length === 1 ? "" : "s"} in your “${driveFolderName()}” folder.`;
      } catch (error) {
        status.className = "status error";
        status.textContent = driveProblem(error);
      } finally {
        connect.disabled = false;
        disconnect.hidden = false;
      }
    },
    { class: "primary" },
  );
  const choose = button("Browse Drive…", async () => {
    status.className = "status";
    try {
      const token = driveSignedIn() ? undefined : await signInToDrive();
      const got = await browseDrive("folder", token);
      if (!got || !("folder" in got)) return;
      folder.value = got.folder.name;
      status.textContent = `Looking in “${got.folder.name}”…`;
      const pdfs = await zoteroFolderPDFs(token);
      status.className = "status ok";
      status.textContent = `Using “${got.folder.name}”: ${pdfs.length} PDF${pdfs.length === 1 ? "" : "s"} found.`;
    } catch (error) {
      status.className = "status error";
      status.textContent = driveProblem(error);
    }
  });
  const disconnect = button("Disconnect", async () => {
    await signOutOfDrive();
    setGoogleClientId("");
    clientId.value = "";
    showState();
  });
  showState();
  return h(
    "section",
    { class: "drive-settings" },
    h("h2", {}, "4. Google Drive (optional)"),
    h(
      "p",
      {},
      "If a Zotero plugin on your Mac keeps your PDFs in Google Drive, the app can open them straight from there. It only reads your Drive; it never changes anything in it. This needs a free “client ID” from Google, made once:",
    ),
    h(
      "ol",
      { class: "steps" },
      h(
        "li",
        {},
        "Open ",
        link(
          "https://console.cloud.google.com/projectcreate",
          "console.cloud.google.com",
        ),
        " (sign in with the Google account your Drive is in) and create a project, for example “Zotero Reader”.",
      ),
      h(
        "li",
        {},
        "Turn on the Drive API: ",
        link(
          "https://console.cloud.google.com/apis/library/drive.googleapis.com",
          "Google Drive API",
        ),
        " → Enable.",
      ),
      h(
        "li",
        {},
        "Open ",
        link(
          "https://console.cloud.google.com/auth/overview",
          "Google Auth Platform",
        ),
        " → Get started. App name: Zotero Reader; support email: yours; Audience: External; contact email: yours. Then Audience → Test users → Add users → your Gmail address.",
      ),
      h(
        "li",
        {},
        "Open ",
        link("https://console.cloud.google.com/auth/clients", "Clients"),
        " → Create client → Application type: Web application. Under “Authorized JavaScript origins” add ",
        h("code", {}, origin),
        " → Create, and copy the Client ID.",
      ),
      h(
        "li",
        {},
        "Paste it below and tap Connect. Google will say it “hasn't verified this app”: that's your own project, so tap Continue, then allow it to see your Drive files.",
      ),
    ),
    h("label", {}, "Client ID ", clientId),
    h("label", {}, "Folder your PDFs are in ", folder),
    h("div", { class: "row" }, connect, choose, disconnect),
    status,
    h(
      "p",
      { class: "hint" },
      "Signing in lasts about an hour; after that, opening a new PDF from Drive asks for one tap. PDFs you've opened are kept on this iPad, so they don't need Drive again.",
    ),
  );
}
