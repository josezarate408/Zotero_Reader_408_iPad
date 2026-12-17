/** Settings: your Zotero API key and the AI service for Explain, Define and Quiz me. */
import { testAI } from "../ai";
import { button, errorText, h } from "../dom";
import { PROVIDERS, providerById, type ProviderId } from "../shared/providers";
import {
  aiKey,
  aiModel,
  aiProvider,
  saveZoteroAccount,
  setAIKey,
  setAIModel,
  setAIProvider,
  pencilSelects,
  railOn,
  setPencilSelects,
  setRailOn,
  fromHomeScreen,
  storageWorks,
  zoteroAccount,
  batterySaver,
  setBatterySaver,
} from "../store";
import { checkKey } from "../zotero";
import { driveSection } from "./driveSettings";
import { forgetAllPDFs, savedSummary } from "../pdfStore";

/** A labelled on/off switch saved straight away. */
function toggle(
  label: string,
  detail: string,
  on: boolean,
  save: (on: boolean) => void,
): HTMLElement {
  const box = h("input", { type: "checkbox" });
  box.checked = on;
  box.addEventListener("change", () => save(box.checked));
  return h(
    "label",
    { class: "toggle" },
    box,
    h("span", {}, h("b", {}, label), h("small", {}, detail)),
  );
}

/** Why keys might not be remembered, shown at the top of Settings. */
function storageNotice(): HTMLElement | null {
  if (!storageWorks())
    return h(
      "p",
      { class: "storage-note bad", role: "alert" },
      h("b", {}, "Safari isn't letting this app save anything, "),
      "so your keys will be forgotten when you close it. This happens in a Private tab, or when Settings → Apps → Safari → “Block All Cookies” is on. Use a normal tab (or the Home Screen icon) and switch that setting off.",
    );
  if (!fromHomeScreen())
    return h(
      "p",
      { class: "storage-note", role: "note" },
      h("b", {}, "You're in a Safari tab. "),
      "Keys saved here aren't shared with the Home Screen icon, and Safari may clear them if you don't visit for a while. For keys that stay put: Share → Add to Home Screen, open the app from that icon, and enter your keys there once.",
    );
  return null;
}

export function renderSettings(root: HTMLElement, done: () => void): void {
  const account = zoteroAccount();

  // ---- PDFs kept on this iPad ----
  const savedText = h("span", {}, "PDFs kept on this iPad: …");
  const forgetAll = button("Remove them", async () => {
    if (
      !confirm(
        "Remove every PDF kept on this iPad? Your highlights stay in Zotero; you'll choose each PDF from Files again next time.",
      )
    )
      return;
    await forgetAllPDFs();
    void showSaved();
  });
  const savedLine = h("p", { class: "saved-pdfs" }, savedText, " ", forgetAll);
  const showSaved = async () => {
    const { count, bytes } = await savedSummary();
    savedText.textContent = count
      ? `PDFs kept on this iPad: ${count} (${(bytes / 1048576).toFixed(1)} MB). Each one was picked from Files once.`
      : "No PDFs kept on this iPad yet. When you pick a paper's PDF from Files, it is kept here so you only pick it once.";
    forgetAll.hidden = !count;
  };
  void showSaved();

  // ---- Zotero ----
  const zKey = h("input", {
    type: "password",
    autocomplete: "off",
    placeholder: account
      ? "Key saved. Paste a new one to replace it"
      : "Paste your Zotero API key",
    "aria-label": "Zotero API key",
  });
  const zStatus = h("p", { class: "status", role: "status" });
  const showAccount = () => {
    const a = zoteroAccount();
    zStatus.textContent = a
      ? `✓ Connected to ${a.username || "your library"}${a.canWrite ? " · can save highlights" : " · read only (highlights cannot be saved)"}`
      : "Not connected yet.";
  };
  showAccount();
  const connect = button(
    "Connect",
    async () => {
      if (!zKey.value.trim()) return;
      connect.disabled = true;
      zStatus.textContent = "Checking the key…";
      try {
        saveZoteroAccount(await checkKey(zKey.value));
        zKey.value = "";
        // Draw again so the Library button appears; keep any AI key typed.
        const typed = key.value;
        renderSettings(root, done);
        const again = root.querySelector<HTMLInputElement>(
          'input[aria-label="AI API key"]',
        );
        if (again) again.value = typed;
        return;
      } catch (error) {
        zStatus.textContent = errorText(error);
      } finally {
        connect.disabled = false;
      }
    },
    { class: "primary" },
  );
  const disconnect = button("Disconnect", () => {
    saveZoteroAccount(undefined);
    showAccount();
  });

  // ---- AI ----
  const select = h("select", { "aria-label": "AI provider" });
  for (const p of PROVIDERS.filter((p) => p.id !== "custom"))
    select.append(h("option", { value: p.id }, p.label));
  const model = h("input", {
    type: "text",
    autocomplete: "off",
    "aria-label": "Model",
  });
  const hint = h("p", { class: "hint" });
  const key = h("input", {
    type: "password",
    autocomplete: "off",
    "aria-label": "AI API key",
  });
  const aiStatus = h("p", { class: "status", role: "status" });
  const showAI = () => {
    const p = aiProvider();
    select.value = p.id;
    model.value = aiModel(p);
    model.placeholder = p.defaultModel;
    hint.textContent = `Suggested for ${p.name}: ${p.defaultModel}. Type any model name your account offers.`;
    key.value = "";
    key.placeholder = aiKey(p.id)
      ? "Key saved. Paste a new one to replace it"
      : `Paste your ${p.name} API key`;
    aiStatus.textContent = aiKey(p.id)
      ? `✓ A ${p.name} key is saved on this iPad.`
      : `No ${p.name} key saved yet.`;
  };
  select.addEventListener("change", () => {
    setAIProvider(providerById(select.value).id as ProviderId);
    showAI();
  });
  const saveAI = () => {
    const p = aiProvider();
    setAIModel(model.value || p.defaultModel, p);
    if (key.value.trim()) setAIKey(key.value, p.id);
    showAI();
  };
  const test = button(
    "Save and test",
    async () => {
      saveAI();
      test.disabled = true;
      aiStatus.textContent = "Testing…";
      try {
        await testAI();
        aiStatus.textContent = `✓ Connected: ${aiModel()} answered.`;
      } catch (error) {
        aiStatus.textContent = errorText(error);
      } finally {
        test.disabled = false;
      }
    },
    { class: "primary" },
  );
  const removeKey = button("Remove key", () => {
    setAIKey("", aiProvider().id);
    showAI();
  });
  showAI();

  root.replaceChildren(
    h(
      "header",
      { class: "top" },
      account ? button("‹ Library", done, { class: "back" }) : h("span"),
      h(
        "div",
        { class: "title-block" },
        h("b", { class: "paper-title" }, "Settings"),
      ),
    ),
    h(
      "main",
      { class: "settings" },
      storageNotice(),
      h(
        "section",
        {},
        h("h2", {}, "1. Your Zotero library"),
        h(
          "p",
          {},
          "Create a key at ",
          h(
            "a",
            {
              href: "https://www.zotero.org/settings/keys/new",
              target: "_blank",
              rel: "noopener",
            },
            "zotero.org/settings/keys/new",
          ),
          ". Turn on “Allow library access” and, to save highlights, “Allow write access”. Then paste it here.",
        ),
        h("div", { class: "row" }, zKey, connect, account ? disconnect : null),
        zStatus,
      ),
      h(
        "section",
        {},
        h("h2", {}, "2. AI for Explain, Define and Quiz me"),
        h(
          "p",
          {},
          "Use the same provider and key as on your Mac, or another one. Usage is billed by that service.",
        ),
        h("label", {}, "AI provider ", select),
        h("label", {}, "Model ", model),
        hint,
        h("label", {}, "API key ", key),
        h("div", { class: "row" }, test, removeKey),
        aiStatus,
      ),
      h(
        "section",
        {},
        h("h2", {}, "3. Reading"),
        toggle(
          "Strip on the right",
          "Sections, your highlights and where you are, for the whole paper. Drag it to move through the paper.",
          railOn(),
          setRailOn,
        ),
        toggle(
          "Apple Pencil selects text",
          "Sweep the Pencil over words to select them at once. Drag the Pencil in a margin or between paragraphs to scroll. Turn off to let the Pencil always scroll (then press and hold to select, as with a finger).",
          pencilSelects(),
          setPencilSelects,
        ),
        toggle(
          "Battery saver",
          "Draws pages at a slightly lower sharpness, which takes much less work for each page. Text stays readable; small print looks a little softer.",
          batterySaver(),
          setBatterySaver,
        ),
        savedLine,
      ),
      driveSection(),
      h(
        "section",
        { class: "privacy" },
        h("h2", {}, "Privacy"),
        h(
          "p",
          {},
          "Your keys are saved only in this browser on this iPad. They are sent only to Zotero and to the AI service you chose, never anywhere else. If you connect Google Drive, the app only reads your Drive, straight from Google. Explain and Define send the selected passage and its page; Quiz me sends the paper's text.",
        ),
      ),
      account ? button("Done", done, { class: "primary wide" }) : null,
    ),
  );
}
