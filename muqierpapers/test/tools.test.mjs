import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLibrary } from "./library.mjs";

const root = mkdtempSync(join(tmpdir(), "mq-"));
const zdir = join(root, "Zotero"); await buildLibrary(zdir);
process.env.MUQIERPAPERS_ZOTERO_DIR = zdir; process.env.MUQIERPAPERS_CACHE = join(root, "cache"); process.env.MUQIERPAPERS_NO_STDIO = "1"; process.env.HOME = join(root, "home");
let fetched = 0; globalThis.fetch = async () => { fetched++; throw new Error("network is not allowed"); };
const { callTool } = await import("../server/index.mjs");

test("search: one line per paper with a handle, the Zotero key and a PDF flag", async () => {
  const out = await callTool("search", { query: "knowledge graphs maintenance" });
  const lines = out.split("\n");
  assert.match(lines[0], /1 items/);
  assert.match(lines[1], /^P1 Knowledge graphs for maintenance decision support \| Kang & de la Pena 2024 \| Journal of Examples/);
  assert.match(lines[1], /zot:AAAA1111 PDF/);
  assert.ok(out.length < 400, "short");
});

test("search again: papers already shown collapse to a stub", async () => {
  const out = await callTool("search", { query: "knowledge graphs" });
  assert.match(out, /P1 \(seen\) Knowledge graphs for maintenance/);
});

test("search narrows by collection (with subcollections), tag, year and PDF", async () => {
  assert.match(await callTool("search", { collection: "Maintenance" }), /2 items/);
  assert.match(await callTool("search", { tag: "to-read" }), /Active learning/);
  assert.match(await callTool("search", { year: "2024" }), /1 items/);
  assert.doesNotMatch(await callTool("search", { has_pdf: true }), /no attachment/);
  const tree = await callTool("search", { collections: true });
  assert.match(tree, /Library folder: .*Zotero \(the folder set in the extension's settings\)/);
  assert.match(tree, /Maintenance \(2\)/);
});

test("paper: abstract, meta, notes and your own highlights", async () => {
  assert.match(await callTool("paper", { ids: ["P1"] }), /support fault diagnosis and decision making/);
  const meta = await callTool("paper", { ids: ["P1"], detail: "meta" });
  assert.match(meta, /doi 10\.1000\/kg\.1/); assert.match(meta, /collections Knowledge/); assert.match(meta, /tags maintenance/);
  assert.match(await callTool("paper", { ids: ["zot:AAAA1111"], detail: "notes" }), /Good review of KG methods\. Check section 3\./);
  const an = await callTool("paper", { ids: ["P1"], detail: "annotations" });
  assert.match(an, /p\.3 highlight: "Diagnosis accuracy improved from 61 percent to 78 percent" \(your comment: Key number for my intro\)/);
  assert.match(an, /p\.4 note \(your comment: Compare with Kulkarni\)/);
  assert.match(await callTool("paper", { ids: ["P99"] }), /not in this session/);
});

test("read: the section map first, then a section, then matching passages", async () => {
  const map = await callTool("read", { id: "P1", map: true });
  assert.match(map, /\[pdf from Zotero PDF\]/);
  assert.match(map, /§1 1 Introduction/); assert.match(map, /§3 3 Results/);
  const sec = await callTool("read", { id: "P1", sections: ["Results"] });
  assert.match(sec, /## §3 3 Results/); assert.match(sec, /61 percent to 78 percent/);
  assert.doesNotMatch(sec, /Maintenance teams increasingly/, "only the section asked for");
  const hit = await callTool("read", { id: "zot:AAAA1111", query: "rare faults per year" });
  assert.match(hit, /§3/); assert.match(hit, /rare faults/);
});

test("read: parsed once, then served from the cache", async () => {
  const dir = join(root, "cache", "text");
  const before = readdirSync(dir);
  assert.equal(before.length, 1);
  const t0 = readFileSync(join(dir, before[0]), "utf8");
  await callTool("read", { id: "P1", sections: ["1"] });
  assert.deepEqual(readdirSync(dir), before);
  assert.equal(readFileSync(join(dir, before[0]), "utf8"), t0);
});

test("read: an item without an attachment says so and points to the abstract", async () => {
  await callTool("search", { query: "no attachment" });
  await assert.rejects(() => callTool("read", { id: "zot:CCCC3333" }), /no PDF or text attached.*abstract/);
});

test("bibtex: writes a file, never pastes it into the chat", async () => {
  const path = join(root, "out", "refs.bib");
  const out = await callTool("bibtex", { ids: ["P1", "zot:BBBB2222"], path });
  assert.match(out, /Wrote 2 BibTeX entries to .*refs\.bib\. Keys: /);
  assert.ok(out.length < 250);
  const bib = readFileSync(path, "utf8");
  assert.match(bib, /@article\{kang2024knowledge,/); assert.match(bib, /author = \{Kang, Rui and de la Pena, Ana\}/); assert.match(bib, /doi = \{10\.1000\/kg\.1\}/);
  const byCollection = await callTool("bibtex", { collection: "Maintenance", path: join(root, "out", "c.bib") });
  assert.match(byCollection, /Wrote 2 BibTeX entries/);
});

test("it never uses the network and never writes to Zotero", () => {
  assert.equal(fetched, 0);
  const src = ["index.mjs", "reader.mjs", "zotero.mjs", "ledger.mjs"].map((f) => readFileSync(fileURLToPath(new URL(`../server/${f}`, import.meta.url)), "utf8")).join("\n");
  assert.doesNotMatch(src, /\bfetch\(|node:https?|node:net|XMLHttpRequest|WebSocket/);
  assert.doesNotMatch(src, /\b(?:INSERT INTO|UPDATE \w+ SET|DELETE FROM|DROP TABLE|ALTER TABLE)\b/);
});

test("the library itself is only read: zotero.sqlite is byte for byte unchanged", async () => {
  const f = join(zdir, "zotero.sqlite");
  const a = readFileSync(f);
  await callTool("search", { query: "cats" }); await callTool("paper", { ids: ["P1"], detail: "meta" });
  assert.ok(a.equals(readFileSync(f)));
  assert.ok(!existsSync(f + "-wal") && !existsSync(f + "-journal"));
});

test("the tool definitions are small: about a third of the full Paper Scout's", async () => {
  const { TOOLS } = await import("../server/index.mjs");
  const tokens = Math.round(JSON.stringify(TOOLS.map((x) => ({ name: x.name, description: x.description, inputSchema: x.inputSchema }))).length / 4);
  assert.ok(tokens < 1000, `${tokens} tokens`);
  assert.deepEqual(TOOLS.map((x) => x.name), ["search", "paper", "read", "bibtex"]);
});

test("it speaks MCP over stdio the way Claude Desktop will use it", async () => {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server/index.mjs", import.meta.url))], { env: { ...process.env, MUQIERPAPERS_NO_STDIO: "" }, stdio: ["pipe", "pipe", "pipe"] });
  const replies = new Map(); let buf = "";
  child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.set(m.id, m); } });
  const ask = async (id, method, params) => { child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); for (let i = 0; i < 100 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 50)); return replies.get(id); };
  try {
    assert.equal((await ask(1, "initialize", {})).result.serverInfo.name, "muqierpapers");
    assert.equal((await ask(2, "tools/list", {})).result.tools.length, 4);
    const r = await ask(3, "tools/call", { name: "search", arguments: { query: "cats" } });
    assert.match(r.result.content[0].text, /Cats and dogs in image datasets/);
    const e = await ask(4, "tools/call", { name: "read", arguments: { id: "P77" } });
    assert.equal(e.result.isError, true);
  } finally { child.kill(); }
});

test("read whole=true: the entire paper in order, headings kept, reference list left out", async () => {
  const w = await callTool("read", { id: "P1" });
  assert.match(w, /whole paper, 4 sections/);
  assert.match(w, /reference list left out/);
  const order = ["Maintenance teams increasingly", "We built a knowledge graph", "improved from 61 percent", "Validated knowledge should be curated"].map((x) => w.indexOf(x));
  assert.ok(order.every((x) => x > 0) && order.every((x, i) => i === 0 || x > order[i - 1]), "every section, in order");
  assert.match(w, /## §3 3 Results/);
  assert.doesNotMatch(w, /Kulkarni A\. Leveraging/);
  assert.match(w, /\[End of the paper\.\]/);
  assert.match(await callTool("read", { id: "P1", whole: true, references: true }), /Kulkarni A\. Leveraging/);
});

test("read whole=true: a long paper comes in parts that join up exactly", async () => {
  const one = await callTool("read", { id: "P1", whole: true, max_tokens: 30000 });
  const body = (t) => t.replace(/^[^\n]*\n\n/, "").replace(/\n\n\[(?:Part \d+ ends here\.[^\]]*|End of the paper\.)\]$/, "");
  let joined = "", offset = 0, parts = 0, guard = 0;
  while (guard++ < 50) {
    const t = await callTool("read", { id: "P1", whole: true, max_tokens: 2000, offset });
    joined += (joined ? "" : "") + body(t); parts++;
    const m = t.match(/offset=(\d+)\)/); if (!m) break; offset = Number(m[1]);
    joined += "";
  }
  assert.ok(parts >= 1);
  assert.equal(joined.replace(/\s+/g, " ").trim(), body(one).replace(/\s+/g, " ").trim());
});

test("a genuinely long paper is split into several parts at paragraph breaks, with nothing lost or repeated", async () => {
  const { readWhole } = await import("../server/reader.mjs");
  const para = (n) => `Paragraph ${n}. ` + "The theory holds that concepts are defined by their relations to other concepts. ".repeat(12);
  const doc = { title: "A long theory paper", sections: [1, 2, 3, 4, 5, 6].map((i) => ({ level: 1, title: `${i} Section ${i}`, text: [1, 2, 3, 4, 5, 6].map((j) => para(i * 10 + j)).join("\n\n") })).concat([{ level: 1, title: "7 References", text: "Ref one.\n\nRef two." }]) };
  const full = readWhole(doc, { max_tokens: 30000 });
  const strip = (t) => t.replace(/^[^\n]*\n\n/, "").replace(/\n\n\[(?:Part \d+ ends here\.[^\]]*|End of the paper\.)\]$/, "");
  let joined = [], offset = 0, parts = 0;
  for (let g = 0; g < 50; g++) {
    const t = readWhole(doc, { max_tokens: 2000, offset }); parts++;
    joined.push(strip(t));
    assert.match(t, /Part \d+ of about \d+/);
    const m = t.match(/offset=(\d+)\)/); if (!m) break; offset = Number(m[1]);
  }
  assert.ok(parts >= 3, `${parts} parts`);
  assert.equal(joined.join("\n\n").replace(/\s+/g, " ").trim(), strip(full).replace(/\s+/g, " ").trim());
  for (let n = 11; n <= 66; n += 1) if ((n % 10) >= 1 && (n % 10) <= 6) assert.equal(full.split(`Paragraph ${n}.`).length - 1, 1, `paragraph ${n} once`);
  assert.doesNotMatch(full, /Ref one/);
});

test("reading a paper reads the whole paper by default; the cheaper ways in must be asked for", async () => {
  const dflt = await callTool("read", { id: "P1" });
  assert.match(dflt, /whole paper, 4 sections/);
  assert.match(dflt, /Maintenance teams increasingly/); assert.match(dflt, /Validated knowledge should be curated/);
  assert.doesNotMatch(await callTool("read", { id: "P1", map: true }), /Maintenance teams increasingly/, "the map is only the map");
  assert.doesNotMatch(await callTool("read", { id: "P1", sections: ["Results"] }), /Maintenance teams increasingly/);
  assert.ok((await callTool("read", { id: "P1", query: "rare faults" })).length < dflt.length + 200);
  const { TOOLS } = await import("../server/index.mjs");
  assert.match(TOOLS.find((t) => t.name === "read").description, /ENTIRE paper/);
});
