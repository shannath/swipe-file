// Brings your Apple Books highlights and notes into the library. Runs on the Mac, reads only.
// iPhone highlights are included once iCloud has synced them to Books on this Mac.
//
//   npm run books -- --dry-run     count what would be imported, send nothing
//   npm run books                  import what isn't there yet
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";

const dry = process.argv.includes("--dry-run");
const base = process.env.BOOKS_DIR || join(homedir(), "Library/Containers/com.apple.iBooksX/Data/Documents");
const APPLE_EPOCH = 978_307_200; // Apple counts seconds from 2001

/** Books keeps its files open, so read a private copy (with its write-ahead log) instead. */
function read(folder, sql) {
  const dir = join(base, folder);
  const file = existsSync(dir) && readdirSync(dir).find((f) => f.endsWith(".sqlite"));
  if (!file) throw new Error(`No Apple Books data found in ${dir}. Open Books once, then try again.`);
  const tmp = mkdtempSync(join(tmpdir(), "books-"));
  try {
    for (const ext of ["", "-wal", "-shm"]) if (existsSync(join(dir, file + ext))) copyFileSync(join(dir, file + ext), join(tmp, file + ext));
    const db = new DatabaseSync(join(tmp, file));
    const rows = db.prepare(sql).all();
    db.close();
    return rows;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const books = new Map(read("BKLibrary", "SELECT ZASSETID id, ZTITLE title, ZAUTHOR author FROM ZBKLIBRARYASSET").map((b) => [b.id, b]));
const highlights = read("AEAnnotation", `SELECT ZANNOTATIONUUID uuid, ZANNOTATIONASSETID book, ZANNOTATIONSELECTEDTEXT text, ZANNOTATIONNOTE note, ZANNOTATIONCREATIONDATE created
  FROM ZAEANNOTATION WHERE ZANNOTATIONDELETED = 0 AND length(trim(coalesce(ZANNOTATIONSELECTEDTEXT, ''))) > 0`)
  .map((h) => {
    const book = books.get(h.book);
    return {
      ext: `books:${h.uuid || createHash("sha256").update(h.book + h.text).digest("hex").slice(0, 32)}`,
      text: h.text.trim(), note: h.note?.trim() || "", source: book?.title || "Apple Books", author: book?.author || "",
      saved: new Date((h.created + APPLE_EPOCH) * 1000).toISOString(),
    };
  });
const titles = new Set(highlights.map((h) => h.source));
console.log(`Found ${highlights.length} highlights in ${titles.size} books.`);
if (dry) process.exit(0);

let { SWIPE_SITE: site, SWIPE_KEY: key } = process.env;
if (!site || !key) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  site ||= await ask.question("Library address: ");
  key ||= await ask.question("Library key: ");
  ask.close();
}
site = new URL(site.trim()).origin;
if (!site.startsWith("https://") && !/^http:\/\/localhost(:|$)/.test(site)) throw new Error("The address has to start with https://");

async function api(path, body) {
  const res = await fetch(`${site}/api${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${key.trim()}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `The library answered ${res.status}`);
  return data;
}

const have = new Set();
const filed = new Map(); // a book you've already filed keeps its category
let cursor = "";
do {
  const page = await api(`/items${cursor && `?cursor=${encodeURIComponent(cursor)}`}`);
  for (const i of page.items) {
    if (i.ext) have.add(i.ext);
    if (i.from === "Apple Books" && i.category) filed.set(i.source, i.category);
  }
  cursor = page.next;
} while (cursor);

const fresh = highlights.filter((h) => !have.has(h.ext));
if (!fresh.length) {
  console.log("Everything is already in your library.");
  process.exit(0);
}

// One decision per book, not per highlight.
const unfiled = [...new Set(fresh.map((h) => h.source))].filter((t) => !filed.has(t));
for (let i = 0; i < unfiled.length; i += 25) {
  const batch = unfiled.slice(i, i + 25).map((title) => {
    const from = fresh.filter((h) => h.source === title);
    return { title, author: from[0].author, text: from.slice(0, 3).map((h) => h.text.slice(0, 400)).join("\n") };
  });
  const { results } = await api("/classify", { items: batch });
  batch.forEach((b, n) => filed.set(b.title, results[n].category));
}

let done = 0;
for (let i = 0; i < fresh.length; i += 8) {
  const items = fresh.slice(i, i + 8).map((h) => ({ ...h, category: filed.get(h.source) || "" }));
  done += (await api("/import", { items })).saved;
  process.stdout.write(`\rImported ${done} of ${fresh.length}`);
}
console.log("\nDone. Run this again any time; it only adds what's new.");
