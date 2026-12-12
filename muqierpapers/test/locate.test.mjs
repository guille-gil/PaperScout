import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLibrary } from "./library.mjs";

const home = mkdtempSync(join(tmpdir(), "mq-home-"));
process.env.HOME = home; process.env.USERPROFILE = home; process.env.APPDATA = join(home, "AppData");
const z = await import("../server/zotero.mjs");

test("nothing found: says where it looked and how to fix it, in plain words", () => {
  z.resetZoteroCache();
  assert.equal(z.findZotero("").dir, "");
  assert.throws(() => z.zoteroDir(""), /could not find your Zotero library.*Data Directory Location/s);
});

test("the usual place, ~/Zotero, is found without any setting", async () => {
  await buildLibrary(join(home, "Zotero"));
  z.resetZoteroCache();
  const f = z.findZotero("");
  assert.equal(f.dir, join(home, "Zotero")); assert.match(f.how, /usual place/);
});

test("a setting beats everything else", async () => {
  const other = join(home, "elsewhere"); await buildLibrary(other);
  z.resetZoteroCache();
  assert.equal(z.findZotero(other).dir, other);
  assert.equal(z.findZotero("~/elsewhere").dir, other, "~ is understood");
});

test("a library moved in Zotero's own settings is found through the Zotero profile", async () => {
  const moved = join(home, "My Papers", "zotero data"); await buildLibrary(moved);
  const profile = join(home, ".zotero", "zotero", "abc123.default"); mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "prefs.js"), `// Mozilla User Preferences\nuser_pref("extensions.zotero.dataDir", "${moved}");\nuser_pref("extensions.zotero.useDataDir", true);\n`);
  mkdirSync(join(home, "Zotero"), { recursive: true });
  const fs = await import("node:fs"); fs.rmSync(join(home, "Zotero"), { recursive: true, force: true });
  z.resetZoteroCache();
  const f = z.findZotero("");
  if (process.platform === "linux") { assert.equal(f.dir, moved); assert.match(f.how, /Zotero's own settings/); }
});

test("a custom data folder that Zotero has switched off is ignored", async () => {
  const profile = join(home, ".zotero", "zotero", "abc123.default");
  writeFileSync(join(profile, "prefs.js"), `user_pref("extensions.zotero.dataDir", "${join(home, "My Papers", "zotero data")}");\nuser_pref("extensions.zotero.useDataDir", false);\n`);
  z.resetZoteroCache();
  assert.notEqual(z.findZotero("").how, "the folder named in Zotero's own settings");
});
