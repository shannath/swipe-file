// Brings Kindle highlights into the library, one page per book, the same way as Apple Books.
//
//   npm run kindle -- books.json --dry-run     count what would be imported, send nothing
//   npm run kindle -- books.json               import what isn't there yet
//
// books.json: [{ id, title, author, category?, cover?, highlights: [{ id, text, note?, saved }] }]
// Ids have to stay the same between runs: they're how it knows what you already have. "cover" is a path to a JPEG.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { sendBooks } from "./send-books.mjs";

const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!file) throw new Error("Which file? Run: npm run kindle -- books.json");
const books = JSON.parse(readFileSync(file, "utf8"));
const highlights = books.flatMap((b) => b.highlights.map((h) => ({ ext: `kindle:${b.id}:${h.id}`, text: h.text, note: h.note || "", source: b.title, author: b.author || "", saved: h.saved })));
console.log(`Found ${highlights.length} highlights in ${books.length} books.`);

if (!process.argv.includes("--dry-run")) {
  await sendBooks({
    from: "Kindle",
    shelf: books.map((b) => ({ ext: `book:kindle-${b.id}`, source: b.title, title: b.title, author: b.author || "", category: b.category, cover: b.cover })),
    highlights,
    cover: (b) => (b.cover ? readFileSync(resolve(dirname(file), b.cover)) : null),
  });
}
