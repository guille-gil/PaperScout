// Builds a small Zotero data folder (a real zotero.sqlite plus a storage folder) for the tests.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));

export async function buildLibrary(dir) {
  const initSqlJs = require("sql.js");
  const SQL = await initSqlJs({ locateFile: (f) => join(dirname(require.resolve("sql.js/dist/sql-wasm.wasm")), f) });
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE items (itemID INTEGER PRIMARY KEY, key TEXT, dateAdded TEXT, itemTypeID INT, libraryID INT);
    CREATE TABLE itemTypes (itemTypeID INT, typeName TEXT);
    CREATE TABLE fields (fieldID INT, fieldName TEXT);
    CREATE TABLE itemData (itemID INT, fieldID INT, valueID INT);
    CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
    CREATE TABLE creatorTypes (creatorTypeID INT, creatorType TEXT);
    CREATE TABLE itemCreators (itemID INT, creatorID INT, creatorTypeID INT, orderIndex INT);
    CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE itemTags (itemID INT, tagID INT);
    CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, parentCollectionID INT, key TEXT, libraryID INT);
    CREATE TABLE collectionItems (collectionID INT, itemID INT);
    CREATE TABLE itemAttachments (itemID INT, parentItemID INT, contentType TEXT, path TEXT, linkMode INT);
    CREATE TABLE itemNotes (itemID INT, parentItemID INT, note TEXT);
    CREATE TABLE itemAnnotations (itemID INT, parentItemID INT, type INT, text TEXT, comment TEXT, pageLabel TEXT, sortIndex TEXT);
    CREATE TABLE deletedItems (itemID INT);
    INSERT INTO itemTypes VALUES (1,'journalArticle'),(2,'attachment'),(3,'note');
    INSERT INTO fields VALUES (1,'title'),(2,'date'),(3,'publicationTitle'),(4,'DOI'),(5,'abstractNote'),(6,'volume'),(7,'pages');
    INSERT INTO creatorTypes VALUES (1,'author');
    INSERT INTO items VALUES (1,'AAAA1111','2026-01-05',1,1),(2,'ATT00001','2026-01-05',2,1),(3,'NOTE0001','2026-01-06',3,1),(4,'BBBB2222','2026-02-01',1,1),(5,'CCCC3333','2025-12-01',1,1),(6,'DDDD4444','2026-03-01',1,1);
  `);
  const val = (id, v) => db.run("INSERT INTO itemDataValues VALUES (?,?)", [id, v]);
  const data = (item, field, id, v) => { val(id, v); db.run("INSERT INTO itemData VALUES (?,?,?)", [item, field, id]); };
  data(1, 1, 1, "Knowledge graphs for maintenance decision support"); data(1, 2, 2, "2024-03-01"); data(1, 3, 3, "Journal of Examples"); data(1, 4, 4, "10.1000/kg.1");
  data(1, 5, 5, "We study how knowledge graphs support fault diagnosis and decision making in industrial maintenance."); data(1, 6, 6, "12"); data(1, 7, 7, "10-20");
  data(4, 1, 10, "Active learning for failure mode acquisition"); data(4, 2, 11, "2023"); data(4, 3, 12, "Sensors"); data(4, 5, 13, "Active learning selects records for expert labelling.");
  data(5, 1, 20, "A paper with no attachment at all"); data(5, 2, 21, "2022");
  data(6, 1, 30, "Cats and dogs in image datasets"); data(6, 2, 31, "2019");
  db.run("INSERT INTO creators VALUES (1,'Rui','Kang'),(2,'Ana','de la Pena'),(3,'Amol','Kulkarni')");
  db.run("INSERT INTO itemCreators VALUES (1,1,1,0),(1,2,1,1),(4,3,1,0),(5,3,1,0),(6,3,1,0)");
  db.run("INSERT INTO tags VALUES (1,'maintenance'),(2,'to-read')");
  db.run("INSERT INTO itemTags VALUES (1,1),(4,2)");
  db.run("INSERT INTO collections VALUES (1,'Maintenance',NULL,'COLL0001',1),(2,'Knowledge',1,'COLL0002',1)");
  db.run("INSERT INTO collectionItems VALUES (2,1),(1,4)");
  db.run("INSERT INTO itemAttachments VALUES (2,1,'application/pdf','storage:paper.pdf',1)");
  db.run("INSERT INTO itemNotes VALUES (3,1,'<p>Good review of <b>KG</b> methods. Check section 3.</p>')");
  db.run("INSERT INTO itemAnnotations VALUES (7,2,1,'Diagnosis accuracy improved from 61 percent to 78 percent','Key number for my intro','3','00001'),(8,2,2,'','Compare with Kulkarni','4','00002')");
  mkdirSync(join(dir, "storage", "ATT00001"), { recursive: true });
  copyFileSync(join(HERE, "fixtures", "paper.pdf"), join(dir, "storage", "ATT00001", "paper.pdf"));
  writeFileSync(join(dir, "zotero.sqlite"), Buffer.from(db.export()));
  db.close();
}
