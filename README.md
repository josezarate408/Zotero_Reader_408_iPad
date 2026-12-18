# Zotero Reader 408 for iPad

A reading companion for your Zotero library, made for the iPad. Open your papers, highlight in your own colors, and use **Explain**, **Define** and **Quiz me** while you read. Everything you highlight syncs to Zotero, so the desktop plugin [Zotero Reader 408](https://github.com/josezarate408/Zotero_Reader_408) picks it up on your Mac.

It is a web app: open it in Safari and add it to your Home Screen. It does not run inside the Zotero iPad app (that app has no plugins); it works beside it, on the same library.

## What it does

|                        |                                                                                                                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Library**            | Your papers and collections from Zotero, plus the papers you read recently on this iPad.                                                                                                                                                                                                                 |
| **Read**               | The PDF, with all your highlights. Select text with your finger (press and hold) or sweep the Apple Pencil over it, and a color ring appears.                                                                                                                                                            |
| **Strip on the right** | The whole paper on one strip: section ticks, your highlights as colored marks, and a band for where you are. Drag it to move through the paper; tap a mark to list its highlights and jump to one; hold the Pencil above it (or press and hold with a finger) to see section titles.                     |
| **Your colors**        | Red = question, green = evidence, yellow = key point, blue = general info, purple = word I looked up, orange = sticky note. Each color's meaning is written under it in the ring. Saved to Zotero right away.                                                                                            |
| **Explain**            | A card under the passage: _In short_, _What it means_, _Why it matters_.                                                                                                                                                                                                                                 |
| **Define**             | Highlight a word in purple and its definition appears and is saved on the highlight, as on the Mac.                                                                                                                                                                                                      |
| **Notes**              | Your handwritten summaries, then the paper's notes from Zotero (including the plugin's “Notes by section”), view only.                                                                                                                                                                                   |
| **Quiz**               | One question per section of the paper, plus questions on your purple words. Books are quizzed one chapter at a time, with a score for each chapter and a short summary of the chapter (with your highlights in it) before its quiz. Each answer shows why, with the passage and a link to it in the PDF. |

Tap a highlight (finger or Pencil) to explain it again, see its definition or delete it.

With the Pencil, sweep over words to select them; drag it in a margin or between paragraphs to scroll. Both the strip and Pencil selecting can be turned off in **Settings → Reading**. Showing titles by hovering the Pencil needs an iPad with Pencil hover (recent iPad Pro and iPad Air); press and hold works on every iPad.

**Write a summary by hand.** Tap **✎ Write** at the top while reading. A sheet of lined paper opens beside the page (below it when the iPad is upright), so you can look back at the text while you write.

- Write with the Apple Pencil, resting your hand on the screen as on paper. While you write, and for a moment after the Pencil lifts, other touches are ignored: your hand doesn't scroll the paper or the PDF, or press a button. A contact as broad as a palm is always ignored on the paper and the PDF while the pad is open. A fingertip scrolls the paper and the PDF once you stop writing, and buttons always answer a tap at once. Turn on **✋ Finger writes** if you have no Pencil.
- Choose black, blue or red ink, and a pen size: fine, medium, bold or marker. The size is remembered, and the eraser gets bigger with it. With the eraser on, rub out just the part you want with the Pencil, like a real eraser: the rest of the line stays. A circle under the Pencil shows how much it rubs out. ↶ undoes. The paper never runs out: there is always at least a screenful of empty lines below your writing, and when you pause on the last lines you can see, the paper moves up so the next lines are under your Pencil. Scroll down with a finger any time, or tap **＋ More paper** at the bottom.
- More paper is added as you get near the bottom.
- **Aa Type** has a text box instead. Writing in it with the Pencil turns into typed text (Apple's Scribble).
- Everything is kept on the iPad as you write. **Save** sends it to Zotero and lets you keep writing (it turns green, “Saved ✓”, until you write more); **Save & close** saves and closes the pad. You don't have to tap Save: the summary also goes to Zotero by itself about 20 seconds after you stop writing, and straight away when you leave the app. Your Zotero key needs “Allow notes access” (and write access) for this; the app tells you if it is missing. Each paper or book gets **one** note in Zotero, “My summaries · …”, holding every summary you wrote for it in reading order, each under its own heading (or, for a PDF with no parent item, that note goes in the PDF's collection). It is updated each time; deleting a summary takes it out of the note. Summaries that went to Zotero as separate notes with an older version of the app are gathered into the one note the next time any of them is sent: “Summary · Chapter 3 (p. 57)”, with your handwriting as a picture and anything you typed. It shows on the Mac like any other note, once Zotero there has synced (Settings → Sync → “Sync automatically”, or the sync button).
- At the last page of a chapter (or of a paper), a small prompt offers to write a summary. Tap **Not now** to dismiss it.
- If you already wrote about this chapter, **Write** lets you carry on with that summary or start a new one.
- Your summaries are at the top of the **Notes** tab, with a preview of the writing; tap one to open it again. A chapter's summary also shows on the “Before the quiz” page.
- The pad works without internet: once the app has been opened online, you can open a paper, write and press Save offline. The summary is kept on the iPad (even if you close the app) and sent to Zotero by itself when you're back online.

**Search.** The magnifier (or ⌘F on a keyboard) finds a word or phrase in the whole PDF; matches are marked on the pages, with ‹ › to move between them.

**Text size.** The **Aa** button has A− / A+ (100% to 300%), or pinch the pages with two fingers. Pages are drawn again sharply at the new size; the size is remembered.

**Where you left off.** Zotero syncs the page you stopped on. If you read further on the Mac, the iPad opens the PDF on that page (and says so); pages read on the iPad are saved back, so the Mac opens there too.

**Without internet.** Once the app has been opened online, it opens offline too, with your library and highlights as Zotero last sent them and the PDFs kept on the iPad. Highlights made offline are kept and sent to Zotero automatically when the iPad is back online; a small chip at the bottom shows “Offline” and how many changes are waiting. Explain, Define and Quiz need the internet (they ask the AI).

**Page color.** The round button next to Read / Notes / Quiz switches the pages to **Sepia** (warm cream, easiest for long reading by day) or **Dark** (soft dark gray with warm light text, for night), or back to the original. Your highlights stay visible in each; the choice is remembered.

**Battery.** The app does nothing in the background: no polling, and pages stop drawing when you switch apps. Only pages near the screen are drawn, and a book's sections and chapters are found once and kept. **Settings → Reading → Battery saver** draws pages at a lower resolution (about a third of the pixels), for long reading sessions.

### Only in the desktop plugin

Mind maps and project maps, writing “Notes by section”, Focus mode, the eraser, trimming highlights and image boxes stay in the desktop plugin.

### PDFs straight from Google Drive

If a Zotero plugin on your Mac keeps your PDFs in a Google Drive folder (and the iPad's Files window doesn't show it), connect Google Drive in **Settings → 4. Google Drive**. It needs a free client ID from your own Google Cloud project, made once; the steps are on that page. Then a paper whose PDF isn't on the iPad yet opens straight from Drive: the app looks for the file with the name Zotero has for it, and if it can't tell which one, it lists the PDFs in your Zotero folder (and the folders inside it), closest names first, with a search box. The app only reads your Drive. Signing in lasts about an hour; after that, one tap signs in again. Each PDF is kept on the iPad once opened.

**Can't see your folder?** Tap **Browse Drive…** (in that list, or in Settings → 4. Google Drive) to go through your Drive folder by folder, like the Drive app: My Drive and Shared with me, shared folders and shortcuts included. Tap a PDF to open it, or open your books' folder and tap **Use this folder** so the app always looks there. Settings also shows which Google account you're signed in with, in case it isn't the one your folder is in.

### PDFs from Google Drive (or anywhere in Files)

Zotero's file storage only lets zotero.org itself download PDFs, so the first time you open a paper the app asks you to pick its PDF in the Files app: Google Drive (install the Google Drive app and turn on **Drive** under Files → Browse → ⋯ → Edit), iCloud Drive, OneDrive or On My iPad. Pick the same file you have in Zotero. The app keeps it on this iPad, so you only pick each paper once. Highlights are saved in Zotero, not in the file, so they appear on your Mac as usual. **Wrong PDF? Choose another** under the title replaces it, and **Settings → Reading** shows how many PDFs are kept and can remove them.

Add the app to your Home Screen: Safari may clear what a website keeps after a few weeks without a visit, but not for Home Screen apps.

## Set up (once)

1. **Open the app** in Safari on your iPad: `https://josezarate408.github.io/Zotero_Reader_408_iPad/`
2. **Add to Home Screen:** tap the Share button, then _Add to Home Screen_. It then opens full screen like an app.
3. **Zotero key:** create one at [zotero.org/settings/keys/new](https://www.zotero.org/settings/keys/new). Turn on _Allow library access_ and _Allow write access_ (needed to save highlights). Paste it in the app's Settings and tap _Connect_.
4. **AI key:** choose your AI provider (DeepSeek, OpenAI, Claude, Gemini or OpenRouter), paste your API key and tap _Save and test_.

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
