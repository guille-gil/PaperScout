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
| `read` | A paper's section map, then only the sections you need, or the passages that best match a question. Tables come back as rows. |
| `bibtex` | Writes a `.bib` file from papers, a collection or a tag, using your own Better BibTeX keys where you have them. |

You can simply talk to Claude: "what do I have on active learning?", "what did I highlight in the Kang paper?", "read the methods of P3", "make a .bib of my Maintenance collection".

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

## Where things are kept

Parsed papers and the short handles (`P12`) live in a cache folder on your computer (`~/Library/Caches/muqierpapers` on macOS). Deleting it is harmless; it is rebuilt as needed.

## Tests

```bash
npm test
```

The tests build a small fake Zotero folder (a real `zotero.sqlite` and a PDF) and check search, details, annotations, reading, caching, the `.bib` export, that the library file is never modified, that no network code exists, and that the extension speaks the protocol Claude uses.

Made by [Guillermo Gil de Avalle](https://github.com/guille-gil). MIT licence, see the main [LICENSE](../LICENSE).
