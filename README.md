# Zotero Reader 408 for iPad

A reading companion for your Zotero library, made for the iPad. Open your papers, highlight in your own colors, and use **Explain**, **Define** and **Quiz me** while you read. Everything you highlight syncs to Zotero, so the desktop plugin [Zotero Reader 408](https://github.com/josezarate408/Zotero_Reader_408) picks it up on your Mac.

It is a web app: open it in Safari and add it to your Home Screen. It does not run inside the Zotero iPad app (that app has no plugins); it works beside it, on the same library.

## What it does

| | |
|---|---|
| **Library** | Your papers and collections from Zotero, plus the papers you read recently on this iPad. |
| **Read** | The PDF, with all your highlights. Select text with your finger or Apple Pencil and a color ring appears. |
| **Your colors** | Red = question, green = evidence, yellow = key point, purple = word I looked up, orange = sticky note. Saved to Zotero right away. |
| **Explain** | A card under the passage: *In short*, *What it means*, *Why it matters*. |
| **Define** | Highlight a word in purple and its definition appears and is saved on the highlight, as on the Mac. |
| **Notes** | The paper's notes from Zotero, including the plugin's “Notes by section”. View only. |
| **Quiz** | One question per section of the paper, plus questions on your purple words. Each answer shows why, with the passage and a link to it in the PDF. |

Tap a highlight to explain it again, see its definition or delete it.

### Only in the desktop plugin

Mind maps and project maps, writing “Notes by section”, the right-side bar, Focus mode, the eraser, trimming highlights and image boxes stay in the desktop plugin.

## Set up (once)

1. **Open the app** in Safari on your iPad: `https://josezarate408.github.io/Zotero_Reader_408_iPad/`
2. **Add to Home Screen:** tap the Share button, then *Add to Home Screen*. It then opens full screen like an app.
3. **Zotero key:** create one at [zotero.org/settings/keys/new](https://www.zotero.org/settings/keys/new). Turn on *Allow library access* and *Allow write access* (needed to save highlights). Paste it in the app's Settings and tap *Connect*.
4. **AI key:** choose your AI provider (DeepSeek, OpenAI, Claude, Gemini or OpenRouter), paste your API key and tap *Save and test*.

Your PDFs need to be in Zotero's online storage, the same as for the Zotero iPad app. If a paper opens in the Zotero iPad app, it opens here.

## Privacy

- Your Zotero and AI keys are saved only in Safari on your iPad, for this site. They are sent only to Zotero and to the AI service you chose.
- There is no server of our own: the app talks to Zotero and the AI service directly from your iPad.
- Explain and Define send the selected passage and its page to the AI service; Quiz me sends the paper's text. Usage is billed by that service.
- This repository holds only the app's code: none of your library, keys or notes.

## For developers

```sh
npm install
npm run check   # type check
npm run build   # builds dist/
```

Pushing to `main` publishes the app to GitHub Pages (see `.github/workflows/pages.yml`). PDF rendering uses [PDF.js](https://mozilla.github.io/pdf.js/).
