// Reading a paper from your own Zotero library: the PDF (or Zotero's own text index) is parsed into sections on this
// computer, cached on disk, and then read by section or by searching for passages. Nothing here uses the network.

import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { extname, join } from "node:path";

export const PARSER_VERSION = "3";
const oneLine = (s) => (s || "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (!s ? "" : s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "\u2026");
const tok = (chars) => (chars < 1000 ? `${Math.max(1, Math.round(chars / 4))}` : `${(chars / 4000).toFixed(1)}k`);
const sha = (s) => createHash("sha1").update(s).digest("hex");

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", times: "×", minus: "−" };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ENT[e.toLowerCase()] ?? m;
  });
}

function htmlToSections(html) {
  let h = html;
  const docTitle = oneLine(decodeEntities(((h.match(/<h1[^>]*ltx_title_document[^>]*>([\s\S]*?)<\/h1>/i) || h.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/<[^>]+>/g, " ")));
  h = h.replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<(script|style|nav|header|footer|button|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<math[^>]*alttext="([^"]*)"[\s\S]*?<\/math>/gi, (_, t) => ` $${decodeEntities(t)}$ `)
    .replace(/<math[\s\S]*?<\/math>/gi, " [math] ")
    .replace(/<div[^>]*ltx_page_footer[\s\S]*$/i, " ");
  h = h.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => `\n\n\u0001${lvl}${oneLine(decodeEntities(inner.replace(/<[^>]+>/g, " ")))}\n\n`);
  h = h.replace(/<\/(p|div|li|tr|figcaption|table|section|blockquote|dd|dt)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ").replace(/<li[^>]*>/gi, "\n- ").replace(/<[^>]+>/g, " ");
  const text = decodeEntities(h).replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n");
  const sections = [];
  let cur = { level: 1, title: "Front matter", text: "" };
  for (const part of text.split("\n")) {
    if (part.startsWith("\u0001")) {
      if (cur.text.trim() || cur.title !== "Front matter") sections.push(cur);
      const lvl = Number(part[1]);
      const title = part.slice(2).trim() || "(untitled)";
      cur = { level: /^abstract$/i.test(title) ? 1 : Math.min(4, Math.max(1, lvl - 1)), title, text: "" };
      if (lvl === 1 && docTitle && part.slice(2).trim() === docTitle) cur.title = "Title";
    } else cur.text += part + "\n";
  }
  sections.push(cur);
  return { title: docTitle, sections: sections.map((s) => ({ ...s, text: s.text.replace(/\n{3,}/g, "\n\n").trim() })).filter((s) => s.text || s.title !== "Front matter") };
}

const NAMED_HEAD = /^(abstract|introduction|background|related work|literature review|methodology|methods?|materials and methods|approach|experiments?|experimental (setup|results)|evaluation|results( and discussion)?|discussion|limitations|conclusions?( and future work)?|future work|references|bibliography|acknowledge?ments?|appendix( [a-z])?|keywords|declaration of competing interest|data availability)$/i;
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

function pdfTextToSections(pages) {
  const norm = (l) => l.trim().replace(/\d+/g, "#").toLowerCase();
  const edgeCount = {};
  const pageLines = pages.map((pg) => pg.replace(/\r/g, "").split("\n"));
  for (const ls of pageLines) {
    const edges = new Set([...ls.slice(0, 3), ...ls.slice(-3)].map(norm).filter((x) => x.length > 3));
    for (const e of edges) edgeCount[e] = (edgeCount[e] || 0) + 1;
  }
  const minRep = Math.max(3, Math.ceil(pages.length * 0.3));
  const cleaned = pageLines.map((ls) => ls.filter((l, i) => !((i < 3 || i >= ls.length - 3) && (edgeCount[norm(l)] || 0) >= minRep)).join("\n"));
  let text = cleaned.join("\n\n").replace(/-\n(?=[a-z])/g, "");
  const lines = text.split("\n").map((l) => l.trim());
  const sections = [];
  let cur = { level: 1, title: "Front matter", text: "" };
  let lastTop = 0;
  const push = () => { if (cur.text.trim() || cur.title !== "Front matter") sections.push(cur); };
  for (const line of lines) {
    let head = null;
    const m = line.match(/^(\d{1,2})((?:\.\d{1,2}){0,2})\.?\s+([A-Z][^]{2,90})$/);
    const r = line.match(/^([IVX]{1,4})\.\s+([A-Z][^]{2,90})$/);
    const words = line.split(/\s+/).length;
    const affiliation = /,.*,|;|@|universit|institut|department|school of|laborator|college|e-?mail|correspond/i;
    if (m && words <= 14 && !/[.:;,]$/.test(m[3]) && !/\d{2,}\s*$/.test(m[3]) && !affiliation.test(m[3])) {
      const top = Number(m[1]);
      const sub = m[2];
      if ((!sub && (top === lastTop + 1 || (lastTop === 0 && top <= 2))) || (sub && top === lastTop)) {
        head = { level: 1 + (sub ? sub.split(".").length - 1 : 0), title: line };
        if (!sub) lastTop = top;
      }
    } else if (r && words <= 14 && !/[.:;,]$/.test(r[2])) {
      const top = ROMAN.indexOf(r[1]) + 1;
      if (top === lastTop + 1) { head = { level: 1, title: line }; lastTop = top; }
    } else if (/^[A-Z]/.test(line) && NAMED_HEAD.test(line.replace(/[:.]$/, ""))) {
      head = { level: 1, title: line.replace(/[:.]$/, "") };
      if (/^abstract/i.test(head.title)) lastTop = 0;
    }
    if (head) { push(); cur = { ...head, text: "" }; }
    else cur.text += line + "\n";
  }
  push();
  const front = sections[0]?.title === "Front matter" ? sections[0].text.trim().split("\n")[0] : "";
  pdfTextToSections.lastTitle = front && front.length < 200 && !/editor|journal|received|accepted|doi|copyright|http|licen[cs]e|citation:|vol\.|volume/i.test(front) ? front : "";
  // Join wrapped prose lines, but keep table rows (lines with " | ") on their own lines as a block.
  const joinLines = (text) => {
    const out = [];
    for (const l of text.split("\n")) {
      const isRow = (l.match(/ \| /g) || []).length >= 1;
      const prev = out[out.length - 1];
      if (!l.trim()) { out.push(""); continue; }
      if (isRow) { if (prev !== undefined && prev !== "" && !prev.startsWith("\u0002")) out.push(""); out.push("\u0002" + l); continue; }
      const caption = /^(Table|Tab\.|TABLE)\s*[0-9IVX]+/.test(l);
      if (caption && prev !== undefined && prev !== "") { out.push(""); out.push(l); continue; }
      if (prev === undefined || prev === "" || prev.startsWith("\u0002")) { if (prev?.startsWith("\u0002")) out.push(""); out.push(l); }
      else out[out.length - 1] = prev + " " + l;
    }
    return out.join("\n").replace(/\u0002/g, "").replace(/\n{3,}/g, "\n\n").replace(/ {2,}/g, " ").trim();
  };
  return sections.map((s) => ({ ...s, text: joinLines(s.text) }));
}

// Rebuild lines from positioned text items in content-stream order (safe for two-column layouts).
// A wide horizontal gap on the same line becomes " | ", so table rows survive as rows.
function pageLines(items) {
  const lines = [];
  let cur = "", lastY = null, lastEnd = null, lastH = 10;
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const x = it.transform[4], y = it.transform[5];
    const h = Math.abs(it.transform[3]) || it.height || lastH;
    if (lastY !== null && Math.abs(y - lastY) > Math.max(2, h * 0.4)) { lines.push(cur); cur = ""; lastEnd = null; }
    if (it.str.trim()) {
      if (lastEnd !== null) {
        const gap = x - lastEnd;
        if (gap > h * 1.6) cur += " | ";
        else if (gap > h * 0.15 && !cur.endsWith(" ") && !it.str.startsWith(" ")) cur += " ";
      }
      cur += it.str;
      lastEnd = x + (it.width || 0);
      lastY = y; lastH = h;
    }
    if (it.hasEOL) { lines.push(cur); cur = ""; lastEnd = null; lastY = null; }
  }
  if (cur) lines.push(cur);
  return lines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

async function pdfToSections(buf) {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    pages.push(pageLines(tc.items));
  }
  if (pages.join("").replace(/\s/g, "").length < 200) throw new Error("the PDF has no extractable text (probably scanned)");
  return pdfTextToSections(pages);
}

function looksLikeHtml(buf) { return /^\s*(<!doctype html|<html)/i.test(buf.subarray(0, 500).toString("utf8")); }

async function pdfToSectionsWrapped(buf) { const sections = await pdfToSections(buf); return { title: pdfTextToSections.lastTitle || "", sections }; }

// ---------- from a file in Zotero to sections, cached by file, size and modification time ----------
export async function loadDoc(p, cacheDir) {
  // p: { path } for a PDF, HTML or text file, or { ftcache, title } for Zotero's own text index.
  const file = p.path || p.ftcache;
  const st = statSync(file);
  const key = sha(`${PARSER_VERSION}|${p.path ? "file" : "ft"}|${file}|${st.size}|${Math.round(st.mtimeMs)}`);
  const dir = join(cacheDir, "text");
  const cpath = join(dir, key + ".json");
  if (existsSync(cpath)) { try { return JSON.parse(readFileSync(cpath, "utf8")); } catch {} }
  let doc;
  if (!p.path) doc = { format: "zotero-text", title: p.title || "", sections: [{ level: 1, title: "Full text (Zotero index, no section headings)", text: readFileSync(file, "utf8").replace(/\n{3,}/g, "\n\n") }], source: "Zotero text index" };
  else {
    const buf = readFileSync(file);
    const ext = extname(file).toLowerCase();
    if (ext === ".pdf" || buf.subarray(0, 5).toString() === "%PDF-") doc = { format: "pdf", ...(await pdfToSectionsWrapped(buf)), source: "Zotero PDF" };
    else if (ext === ".html" || ext === ".htm") doc = { format: "html", ...htmlToSections(buf.toString("utf8")), source: "Zotero snapshot" };
    else doc = { format: "text", title: "", sections: [{ level: 1, title: "Text", text: buf.toString("utf8") }], source: "Zotero file" };
  }
  if (p.title && !doc.title) doc.title = p.title;
  doc.sections = doc.sections.filter((s) => s.text.length > 0 || s.level <= 2);
  try { mkdirSync(dir, { recursive: true }); writeFileSync(cpath, JSON.stringify(doc)); } catch {}
  return doc;
}

export function outline(doc) {
  const total = doc.sections.reduce((n, s) => n + s.text.length, 0);
  const lines = doc.sections.map((s, i) => `§${i + 1} ${"  ".repeat(Math.max(0, s.level - 1))}${clip(s.title, 90)} (~${tok(s.text.length)})`);
  return [`${doc.title ? clip(oneLine(doc.title), 150) + " " : ""}[${doc.format} from ${doc.source}] ~${tok(total)} tokens in ${doc.sections.length} sections`, ...lines,
    "Next: read with sections=[...] or query=..."].join("\n");
}

function pickSections(doc, specs) {
  if (!specs || !specs.length) return doc.sections.map((_, i) => i);
  const out = new Set();
  for (const raw of specs) {
    const s = String(raw).trim().replace(/^§/, "");
    let m;
    if ((m = s.match(/^(\d+)\s*-\s*(\d+)$/))) { for (let i = +m[1]; i <= +m[2]; i++) if (doc.sections[i - 1]) out.add(i - 1); continue; }
    if (/^\d+$/.test(s) && doc.sections[+s - 1]) { out.add(+s - 1); continue; }
    const needle = s.toLowerCase();
    doc.sections.forEach((sec, i) => { if (sec.title.toLowerCase().includes(needle)) out.add(i); });
  }
  return [...out].sort((x, y) => x - y);
}

export function readSections(doc, a, onRead) {
  const idx = pickSections(doc, Array.isArray(a.sections) ? a.sections : a.sections ? [a.sections] : []);
  if (!idx.length) return `No section matches ${JSON.stringify(a.sections)}. Call outline first.`;
  const maxChars = Math.max(500, Math.min(Number(a.max_tokens) || 3000, 20000)) * 4;
  const full = idx.map((i) => `## §${i + 1} ${doc.sections[i].title}\n${doc.sections[i].text}`).join("\n\n");
  if (onRead) onRead(idx.map((i) => `§${i + 1}`));
  const offset = Math.max(0, Number(a.offset) || 0);
  const chunk = full.slice(offset, offset + maxChars);
  const more = offset + maxChars < full.length ? `\n[truncated at char ${offset + maxChars} of ${full.length}; continue with offset=${offset + maxChars}]` : "";
  return chunk + more;
}

const STOP = new Set("a an the of and or in on for to with by from as at is are was were be been this that these those it its we our their which using use based via into than then also can may how what when where why does do".split(" "));
function terms(s) { return (s.toLowerCase().match(/[a-z0-9][a-z0-9\-]*/g) || []).filter((w) => !STOP.has(w) && w.length > 1); }

function passages(doc) {
  const out = [];
  doc.sections.forEach((sec, si) => {
    const paras = sec.text.split(/\n{2,}/);
    // Merge a table caption with the table block that follows it.
    for (let i = 0; i < paras.length - 1; i++) {
      if (/^(Table|Tab\.|TABLE)\s*[0-9IVX]+/.test(paras[i].trim()) && (paras[i + 1].match(/ \| /g) || []).length >= 2) { paras[i] = paras[i] + "\n" + paras[i + 1]; paras.splice(i + 1, 1); }
    }
    for (const para of paras) {
      const p = para.trim();
      if ((p.match(/ \| /g) || []).length >= 2) { out.push({ si, text: p.slice(0, 2500), table: true }); continue; }
      if (p.length < 40) continue;
      if (p.length <= 1200) { out.push({ si, text: p }); continue; }
      const sentences = p.split(/(?<=[.!?])\s+/).map((x) => x + " ");
      let buf = "";
      for (const s of sentences) { if ((buf + s).length > 900 && buf) { out.push({ si, text: buf.trim() }); buf = ""; } buf += s; }
      if (buf.trim()) out.push({ si, text: buf.trim() });
    }
  });
  return out;
}
export function findPassages(doc, a) {
  const q = String(a.query || "").trim();
  if (!q) throw new Error("query is required");
  const qt = [...new Set(terms(q))];
  const ps = passages(doc);
  const N = ps.length || 1;
  const df = Object.fromEntries(qt.map((t) => [t, ps.filter((p) => p.text.toLowerCase().includes(t)).length]));
  const phrase = q.toLowerCase();
  const scored = ps.map((p) => {
    const low = p.text.toLowerCase();
    let score = 0, hit = 0;
    for (const t of qt) {
      const c = low.split(t).length - 1;
      if (c) { hit++; score += (1 + Math.log(c)) * Math.log(1 + N / (1 + df[t])); }
    }
    if (qt.length > 1) score *= 0.5 + hit / qt.length;
    if (phrase.length > 6 && low.includes(phrase)) score *= 2;
    if (/^(references|bibliography)/i.test(doc.sections[p.si].title)) score *= 0.3;
    if (p.table && /\b(table|result|score|accuracy|recall|precision|f1|ndcg|mrr|bleu|rouge|%|compar|baseline)/i.test(q)) score *= 2;
    return { ...p, score };
  }).filter((p) => p.score > 0).sort((x, y) => y.score - x.score);
  const k = Math.max(1, Math.min(Number(a.max_hits) || 5, 20));
  if (!scored.length) return `No passage matches "${q}". Try other terms or outline.`;
  return [`${scored.length} matching passages for "${q}", top ${Math.min(k, scored.length)}:`,
    ...scored.slice(0, k).map((p, i) => `[${i + 1}] §${p.si + 1} ${clip(doc.sections[p.si].title, 60)}${p.table ? " (table)" : ""}\n${p.table ? p.text.slice(0, 2000) : clip(p.text, 1000)}`)].join("\n\n");
}

// The whole paper, in order, for reading closely rather than skimming. The reference list is left out unless asked for
// (it is long and she can read it as its own section), and a long paper comes in parts that join up exactly: each part
// ends at a paragraph break and says where the next begins.
const REFS = /^(?:\d+\s+)?(references|bibliography|works cited|literature cited)\b/i;
export function readWhole(doc, a, onRead) {
  const keep = doc.sections.map((s, i) => ({ s, i })).filter(({ s }) => a.references || !REFS.test(s.title));
  const full = keep.map(({ s, i }) => `${"#".repeat(Math.min(4, Math.max(1, s.level)) + 1)} \u00a7${i + 1} ${s.title}\n${s.text}`).join("\n\n");
  const max = Math.max(2000, Math.min(Number(a.max_tokens) || 12000, 30000)) * 4;
  const offset = Math.max(0, Number(a.offset) || 0);
  let end = Math.min(full.length, offset + max);
  if (end < full.length) { const cut = full.lastIndexOf("\n\n", end); if (cut > offset + max * 0.5) end = cut; }
  const parts = Math.max(1, Math.ceil(full.length / max)), part = Math.min(parts, Math.floor(offset / max) + 1);
  const skipped = doc.sections.length - keep.length;
  const head = `${doc.title ? clip(oneLine(doc.title), 150) + " \u2014 " : ""}whole paper, ${keep.length} sections, ~${tok(full.length)} tokens${skipped ? " (reference list left out; read it with sections=[\"references\"] or references=true)" : ""}. Part ${part} of about ${parts}.`;
  if (onRead && offset === 0) onRead(keep.map(({ i }) => `\u00a7${i + 1}`));
  const more = end < full.length ? `\n\n[Part ${part} ends here. Continue with read(whole=true, offset=${end}).]` : "\n\n[End of the paper.]";
  return `${head}\n\n${full.slice(offset, end)}${more}`;
}
