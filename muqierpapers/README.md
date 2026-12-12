# MuqierPapers

A small version of Paper Scout that does one thing: it lets Claude search and read **your own Zotero library**, cheaply.

- **Read only, and offline.** It reads your Zotero library from disk and never changes it. It has no code that connects to the internet, so nothing leaves your computer.
- **Finds Zotero by itself.** It looks in the folder Zotero's own settings name, then in the usual places (`~/Zotero`). You do not need to set anything up unless Zotero keeps its data somewhere unusual.
- **Cheap in tokens.** One short line per paper, papers you have already seen collapse to a stub, abstracts and full text only when asked, and a PDF is read by section or by searching for passages. Every PDF is parsed once and cached, so asking again costs almost nothing. The four tool definitions come to about 600 tokens.
- **No lock-in to Paper Scout.** It is a separate extension in its own folder (`muqierpapers/`); the full Paper Scout in `extension/` is untouched.

## What Claude can do with it

| Tool | What it does |
| --- | --- |
| `search` | Search your library by words, collection (with subcollections), tag, year, or whether it has a PDF. `fulltext=true` also searches the text of your PDFs using Zotero's own index. `collections=true` shows your collection tree and which library folder was found. |
| `paper` | Abstract, details, your Zotero notes, or **your own highlights and comments** on the PDF, for up to 30 papers at once. |
| `read` | **The whole paper, in order, by default**, with its section headings (a long paper comes in parts that join up exactly, and the reference list is left out unless asked for). For a quick lookup Claude uses a cheaper way in instead: the passages that best match a question, single sections, or the section map. Tables come back as rows. |
| `bibtex` | Writes a `.bib` file from papers, a collection or a tag, using your own Better BibTeX keys where you have them. |

You can simply talk to Claude: "what do I have on active learning?", "what did I highlight in the Kang paper?", "read the methods of P3", "make a .bib of my Maintenance collection".

## How to use it

There is nothing to learn: once it is installed, just talk to Claude in a normal chat, and Claude uses the tools when they help. Some things to say:

- **To find papers:** "What do I have on institutional logics?", "Show me what I added to my Theory collection this year", "Which of my papers on legitimacy are tagged to-read?"
- **To understand a paper properly:** "Read the whole of the Suddaby paper and reconstruct its argument: how it defines its concepts, what it takes for granted, and where the argument is weakest." Claude reads it in full and in order, not from the abstract.
- **To work across papers:** "Read these three papers in full and tell me where their definitions of legitimacy conflict." Each paper costs the tokens of its full text once; reading it again later in the same chat is cheap.
- **To use what you already marked:** "What did I highlight in P4, and what did my comments say?"
- **To look something up:** "Where does the Kang paper report the 78 percent figure?" (this reads only the matching passage).
- **For your writing:** "Make a .bib file of my Theory collection." It uses your own citation keys.

Reading a whole paper costs roughly 8,000 to 25,000 tokens of context, depending on its length; that is the price of reading it properly. Searching, abstracts and looking up a passage are much cheaper, and Claude uses those when you are only looking something up. Reading a paper means reading all of it unless Claude is only looking something up.

**What a PDF reading cannot give:** equations and figures are not part of the text (Claude says so when an argument depends on one), scanned PDFs without a text layer cannot be read, and in a few two-column or heavily formatted layouts the order of a paragraph or two can be off. Tables come through as rows.

## Install

You need the [Claude desktop app](https://claude.ai/download). If you were sent a file called `muqierpapers.mcpb`, just open it with the Claude desktop app and accept. Nothing else is needed.

To build it yourself you also need Node.js 18 or newer:

```bash
cd muqierpapers
npm install
npm run pack
```

Then open the resulting `muqierpapers.mcpb` with the Claude desktop app. The package contains only the extension and two small libraries (`sql.js` to read Zotero's database, `unpdf` to read PDFs), about 1.4 MB. It works on macOS, Windows and Linux.

Zotero can stay open while you use it.

## If it cannot find your library

Claude will say so, and where it looked. In Zotero open Settings, Advanced, Files and Folders, copy the **Data Directory Location**, and paste it into this extension's settings as the Zotero data folder (the folder that contains `zotero.sqlite`).

## Papers that do not read

- **No PDF attached in Zotero.** `read` says so and points to the abstract.
- **A PDF in cloud storage that is not on this computer.** Open it once in Zotero so it downloads, then ask again.
- **Scanned PDFs without text.** There is no text to read; use the abstract and your own notes.

## Turning it off

Claude only uses it when you ask about your own papers, library, reading or citations. To stop it altogether, use the on/off switch for the extension: for one conversation, in the chat's tools menu, or for everything, in Settings, then Extensions. Switching it back on takes a couple of seconds; nothing is uninstalled or forgotten.

## Where things are kept

Parsed papers and the short handles (`P12`) live in a cache folder on your computer (`~/Library/Caches/muqierpapers` on macOS). Deleting it is harmless; it is rebuilt as needed.

## Tests

```bash
npm test
```

The tests build a small fake Zotero folder (a real `zotero.sqlite` and a PDF) and check search, details, annotations, reading, caching, the `.bib` export, that the library file is never modified, that no network code exists, and that the extension speaks the protocol Claude uses.

Made by [Guillermo Gil de Avalle](https://github.com/guille-gil). MIT licence, see the main [LICENSE](../LICENSE).
