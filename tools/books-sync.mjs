// Brings your Apple Books highlights and notes into the library. Runs on the Mac, reads only.
// iPhone highlights are included once iCloud has synced them to Books on this Mac.
//
//   npm run books -- --dry-run     count what would be imported, send nothing
//   npm run books                  import what isn't there yet
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bookCover } from "./book-cover.mjs";
import { sendBooks } from "./send-books.mjs";

const dry = process.argv.includes("--dry-run");
const base = process.env.BOOKS_DIR || join(homedir(), "Library/Containers/com.apple.iBooksX/Data/Documents");
const covers = process.env.BOOKS_COVERS || join(base, "../Library/Caches/BCCoverCache-1/BICDiskDataStore");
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

const books = new Map(read("BKLibrary", "SELECT ZASSETID id, ZTITLE title, ZAUTHOR author, ZPATH path FROM ZBKLIBRARYASSET").map((b) => [b.id, b]));
const highlights = read("AEAnnotation", `SELECT ZANNOTATIONUUID uuid, ZANNOTATIONASSETID book, ZANNOTATIONSELECTEDTEXT text, ZANNOTATIONNOTE note, ZANNOTATIONCREATIONDATE created
  FROM ZAEANNOTATION WHERE ZANNOTATIONDELETED = 0 AND length(trim(coalesce(ZANNOTATIONSELECTEDTEXT, ''))) > 0`)
  .map((h) => {
    const book = books.get(h.book);
    return {
      book: h.book,
      ext: `books:${h.uuid || createHash("sha256").update(h.book + h.text).digest("hex").slice(0, 32)}`,
      text: h.text.trim(), note: h.note?.trim() || "", source: book?.title || "Apple Books", author: book?.author || "",
      saved: new Date((h.created + APPLE_EPOCH) * 1000).toISOString(),
    };
  });
const used = new Set(highlights.map((h) => h.book));
/** Books you've highlighted, each with its title as Books shows it. "_ " stands in for a colon in some file names. */
const shelf = [...new Map([...books.values()].filter((b) => used.has(b.id) && b.title).map((b) => [b.title, b])).values()]
  .map((b) => ({ ext: `book:${b.id}`, source: b.title, title: b.title.replace(/_ /g, ": "), author: b.author || "", id: b.id, path: b.path }));
const titles = new Set(highlights.map((h) => h.source));
console.log(`Found ${highlights.length} highlights in ${titles.size} books.`);
if (dry) process.exit(0);

await sendBooks({ from: "Apple Books", shelf, highlights: highlights.map(({ book, ...h }) => h), cover: (b) => bookCover(b, covers) });
