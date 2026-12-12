#!/usr/bin/env node
// muqierpapers: a small, token-lean MCP server that reads your own Zotero library and nothing else.
// It never touches the network and never writes to Zotero. Your library is read from disk (read only), the papers'
// PDFs are parsed on this computer, and everything is cached, so asking again costs almost nothing.
// Design rules: one line per paper, short handles (P12), abstracts and full text only on request, full text read by
// section or by searching for passages.

import { existsSync, mkdirSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { findZotero, toolLibrary, zoteroResolve, zotBibData, zotAnnotations, zotKeysFor, setRenderer } from "./zotero.mjs";
import { Ledger } from "./ledger.mjs";
import { loadDoc, outline, readSections, readWhole, findPassages } from "./reader.mjs";

const VERSION = "0.1.3";

// ---------- configuration ----------
const env = (k) => (process.env[k] && !process.env[k].includes("${") ? process.env[k].trim() : "");
const CFG = {
  zoteroDir: env("MUQIERPAPERS_ZOTERO_DIR"),
  cacheDir: env("MUQIERPAPERS_CACHE") || (process.platform === "darwin" ? join(homedir(), "Library", "Caches", "muqierpapers")
    : process.platform === "win32" ? join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "muqierpapers", "Cache") : join(homedir(), ".cache", "muqierpapers")),
};
try { mkdirSync(join(CFG.cacheDir, "text"), { recursive: true }); } catch {}
const LEDGER = new Ledger(CFG.cacheDir);
setRenderer((rec, opts) => LEDGER.line(LEDGER.register(rec).h, opts));
const log = (...a) => process.stderr.write(`[muqierpapers] ${a.join(" ")}\n`);
const oneLine = (s) => (s || "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (!s ? "" : s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…");

// ---------- BibTeX ----------
const BIB_STOP = new Set("a an the of on in for and to with from towards toward via using".split(" "));
const asciiFold = (s) => (s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]/g, "");
function makeKey(last, year, title, used) {
  const w = (title || "").split(/\s+/).map((x) => asciiFold(x).toLowerCase()).find((x) => x && !BIB_STOP.has(x)) || "paper";
  const base = `${asciiFold(last).toLowerCase() || "anon"}${year || ""}${w}`;
  let k = base, n = 0;
  while (used.has(k)) k = base + String.fromCharCode(97 + n++);
  used.add(k);
  return k;
}
const bibEsc = (s) => String(s || "").replace(/([&%#_$])/g, "\\$1").replace(/\s+/g, " ").trim();
function bibEntry(type, key, fields) {
  const body = Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n");
  return `@${type}{${key},\n${body}\n}`;
}
function zotToBib(z, key) {
  const f = z.f;
  const names = (t) => z.cre.filter((c) => c.type === t).map((c) => (c.first ? `${bibEsc(c.last)}, ${bibEsc(c.first)}` : `{${bibEsc(c.last)}}`)).join(" and ");
  const common = { author: names("author") || names("editor") || "", title: `{${bibEsc(f.title)}}`, year: z.year, doi: f.DOI || "", url: f.DOI ? "" : f.url || "" };
  switch (z.type) {
    case "journalArticle": return bibEntry("article", key, { ...common, journal: bibEsc(f.publicationTitle), volume: f.volume, number: f.issue, pages: (f.pages || "").replace(/-+/g, "--") });
    case "conferencePaper": return bibEntry("inproceedings", key, { ...common, booktitle: bibEsc(f.proceedingsTitle || f.conferenceName), pages: (f.pages || "").replace(/-+/g, "--"), publisher: bibEsc(f.publisher) });
    case "bookSection": return bibEntry("incollection", key, { ...common, booktitle: bibEsc(f.bookTitle), editor: names("editor"), publisher: bibEsc(f.publisher), pages: (f.pages || "").replace(/-+/g, "--") });
    case "book": return bibEntry("book", key, { ...common, publisher: bibEsc(f.publisher), edition: f.edition, address: bibEsc(f.place) });
    case "thesis": return bibEntry("phdthesis", key, { ...common, school: bibEsc(f.university) });
    case "report": return bibEntry("techreport", key, { ...common, institution: bibEsc(f.institution || f.publisher), number: f.reportNumber });
    default: {
      const ax = z.arxiv;
      return bibEntry("misc", key, { ...common, ...(ax ? { eprint: ax, archivePrefix: "arXiv" } : {}), howpublished: bibEsc(f.repository || f.publicationTitle || f.publisher) });
    }
  }
}

// ---------- which Zotero item an id means ----------
// Accepts a handle (P12), zot:ABCD1234 or a bare 8-character Zotero key.
function zoteroKey(raw) {
  const s = String(raw || "").trim();
  if (!s) throw new Error("an id is required");
  let m;
  if ((m = s.match(/^P(\d+)$/i))) {
    const p = LEDGER.get(`P${m[1]}`);
    if (!p) throw new Error(`${s} is not in this session; search first`);
    if (!p.ids.zot) throw new Error(`${s} has no Zotero item`);
    return p.ids.zot.toUpperCase();
  }
  if ((m = s.match(/^zot(?:ero)?:([A-Z0-9]{8})$/i)) || (m = s.match(/^([A-Z0-9]{8})$/i))) return m[1].toUpperCase();
  throw new Error(`"${s}" is not a handle (P12) or a Zotero key (zot:ABCD1234)`);
}
const handleOf = (raw) => (/^P\d+$/i.test(String(raw).trim()) ? String(raw).trim().toUpperCase() : null);

// ---------- tools ----------
async function toolSearch(a) {
  const out = await toolLibrary(a, CFG.zoteroDir);
  if (a.collections) { const f = findZotero(CFG.zoteroDir); return `Library folder: ${f.dir} (${f.how})\n${out}`; }
  return out;
}

async function toolPaper(a) {
  const ids = (Array.isArray(a.ids) ? a.ids : [a.ids]).filter(Boolean).slice(0, 30);
  if (!ids.length) throw new Error("ids is required");
  const detail = ["abstract", "meta", "notes", "annotations"].includes(a.detail) ? a.detail : "abstract";
  const out = [];
  for (const raw of ids) {
    let key; try { key = zoteroKey(raw); } catch (e) { out.push(`${raw}: ${e.message}`); continue; }
    if (detail === "annotations") {
      const an = await zotAnnotations(key, CFG.zoteroDir);
      const head = await toolLibrary({ item: key, detail: "none" }, CFG.zoteroDir);
      if (!an) { out.push(head); continue; }
      const shown = an.filter((x) => x.text || x.comment).slice(0, 40);
      out.push([head, ...(shown.length ? shown.map((x) => `   ${x.page ? "p." + x.page + " " : ""}${x.type}${x.text ? `: "${clip(x.text, 300)}"` : ""}${x.comment ? ` (your comment: ${clip(x.comment, 300)})` : ""}`) : ["   (no highlights or comments in Zotero)"]),
        ...(an.length > shown.length ? [`   (${an.length - shown.length} more)`] : [])].join("\n"));
    } else out.push(await toolLibrary({ item: key, detail }, CFG.zoteroDir));
  }
  return out.join("\n");
}

async function toolRead(a) {
  const key = zoteroKey(a.id);
  const z = await zoteroResolve(key, CFG.zoteroDir);
  let src = null;
  if (z.path && existsSync(z.path)) src = { path: z.path, title: z.title };
  else if (z.ftcache) src = { ftcache: z.ftcache, title: z.title };
  if (!src) throw new Error(z.path ? `Zotero lists a file for this item, but it is not on this computer (${z.path}). If it lives in cloud storage, open it once in Zotero so it downloads, then ask again. For now use paper with detail=abstract.` : `This Zotero item has no PDF or text attached. Use paper with detail=abstract.`);
  const doc = await loadDoc(src, CFG.cacheDir);
  const h = handleOf(a.id);
  if (a.map) return outline(doc);
  if (a.query) return findPassages(doc, a);
  if ((Array.isArray(a.sections) && a.sections.length) || (a.sections && !Array.isArray(a.sections))) return readSections(doc, a, (secs) => h && LEDGER.markRead(h, secs));
  // Reading a paper means reading the paper: the whole text, in order, unless a cheaper way in was asked for.
  return readWhole(doc, a, (secs) => h && LEDGER.markRead(h, secs));
}

async function toolBibtex(a) {
  let keys = (Array.isArray(a.ids) ? a.ids : a.ids ? [a.ids] : []).map(zoteroKey);
  if (!keys.length && (a.collection || a.tag || a.query)) keys = await zotKeysFor({ collection: a.collection, tag: a.tag, query: a.query, limit: Math.min(Number(a.limit) || 50, 50) }, CFG.zoteroDir);
  if (!keys.length) throw new Error("give ids, or a collection, tag or query to export");
  const used = new Set(), entries = [], names = [], minimal = [];
  for (const k of [...new Set(keys)].slice(0, 200)) {
    const z = await zotBibData(k, CFG.zoteroDir);
    if (!z) { minimal.push(`${k} (not found)`); continue; }
    const first = z.cre.find((c) => c.type === "author") || z.cre[0];
    let key = z.citekey && !used.has(z.citekey) ? z.citekey : makeKey(first?.last, z.year, z.f.title, used);
    used.add(key);
    entries.push(zotToBib(z, key)); names.push(key);
  }
  const out = a.path ? (String(a.path).startsWith("~") ? join(homedir(), String(a.path).slice(1)) : a.path) : join(homedir(), "Downloads", "muqierpapers.bib");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, entries.join("\n\n") + "\n");
  return `Wrote ${entries.length} BibTeX entries to ${out}. Keys: ${names.join(", ")}${minimal.length ? `\nNot exported: ${minimal.join(", ")}` : ""}`;
}

// ---------- tool definitions ----------
const S = (props, required = []) => ({ type: "object", properties: props, required, additionalProperties: false });
export const TOOLS = [
  { name: "search", description: "Use only when the user asks about their own papers, reading, citations or Zotero library; never for general questions. Search your Zotero library (read only, nothing leaves this computer). One line per paper with a handle (P12); papers already shown collapse to a stub. Words are matched in title, authors, year, venue, tags and abstract; fulltext=true also searches the text of your PDFs. Narrow with collection (includes subcollections), tag, year (2019 or 2019-2023) or has_pdf. collections=true lists the collection tree. With no query: most recently added.",
    inputSchema: S({ query: { type: "string" }, collection: { type: "string" }, tag: { type: "string" }, year: { type: "string" }, has_pdf: { type: "boolean" }, fulltext: { type: "boolean" }, collections: { type: "boolean" }, sort: { type: "string", enum: ["added", "year", "title"] }, limit: { type: "integer" } }) },
  { name: "paper", description: "Details for up to 30 papers in one call (handles like P12, or zot:KEY). detail: abstract (default), meta (authors, venue, collections, tags), notes (your Zotero notes) or annotations (your highlights and comments on the PDF).",
    inputSchema: S({ ids: { type: "array", items: { type: "string" } }, detail: { type: "string", enum: ["abstract", "meta", "notes", "annotations"] } }, ["ids"]) },
  { name: "read", description: "Read a paper from its PDF in your Zotero library. By default this reads the ENTIRE paper, in order, as continuous text with its section headings (reference list left out unless references=true); a long paper comes in parts, continue with offset. That is the right way to understand a paper's theory and argument. Only for a quick lookup, use a cheaper way in: query = the best-matching passages (tables come back as rows); sections = just those sections (\"\u00a73\", \"4-6\", \"methods\"); map=true = the section map with sizes. Parsed once and cached.",
    inputSchema: S({ id: { type: "string" }, query: { type: "string" }, sections: { type: "array", items: { type: "string" } }, map: { type: "boolean" }, references: { type: "boolean" }, max_tokens: { type: "integer" }, offset: { type: "integer" }, max_hits: { type: "integer" } }, ["id"]) },
  { name: "bibtex", description: "Write a .bib file from papers in your library, using your own citation keys (Better BibTeX) where you have them. Give ids, or a collection, tag or query. Writes to path (default ~/Downloads/muqierpapers.bib); never paste BibTeX into the chat.",
    inputSchema: S({ ids: { type: "array", items: { type: "string" } }, collection: { type: "string" }, tag: { type: "string" }, query: { type: "string" }, path: { type: "string" }, limit: { type: "integer" } }) },
];
for (const t of TOOLS) t.annotations = t.name === "bibtex" ? { readOnlyHint: false } : { readOnlyHint: true };
const HANDLERS = { search: toolSearch, paper: toolPaper, read: toolRead, bibtex: toolBibtex };
const INSTRUCTIONS = "Reads the user's Zotero library only. Use these tools only when the user asks about their own papers, Zotero library, reading or citations; for general questions answer normally and do not search the library. search (one line per paper, no abstracts) -> paper abstract for the few that matter -> read. To understand a paper properly (its theory, its argument, how its concepts are defined and used), read it (read reads the whole paper by default), in order, and do not summarise from the abstract; read papers one at a time and note what matters before opening the next. To look something up, use query or sections instead. Equations and figures are not in the text; say so when an argument depends on one. Refer to papers by handle (P12). Nothing is fetched from the internet; say so if a paper is not in Zotero.";

export async function callTool(name, args) {
  const h = HANDLERS[name];
  if (!h) throw new Error(`unknown tool ${name}`);
  try { return await h(args || {}); } finally { LEDGER.save(); }
}

// ---------- MCP over stdio ----------
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\n"); }
async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) return;
  try {
    if (method === "initialize") return send({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "muqierpapers", version: VERSION }, instructions: INSTRUCTIONS } });
    if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    if (method === "resources/list") return send({ jsonrpc: "2.0", id, result: { resources: [] } });
    if (method === "prompts/list") return send({ jsonrpc: "2.0", id, result: { prompts: [] } });
    if (method === "tools/call") {
      try {
        const out = await callTool(params?.name, params?.arguments);
        return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out) }] } });
      } catch (e) { return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true } }); }
    }
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
  } catch (e) { send({ jsonrpc: "2.0", id, error: { code: -32603, message: e.message } }); }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain && !process.env.MUQIERPAPERS_NO_STDIO) {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg; try { msg = JSON.parse(line); } catch { return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); }
    handle(msg);
  });
  const f = findZotero(CFG.zoteroDir);
  log(`ready (${f.dir ? `Zotero library at ${f.dir}, found via ${f.how}` : "Zotero library not found yet"}; cache ${CFG.cacheDir})`);
}
