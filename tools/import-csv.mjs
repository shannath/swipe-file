// Brings exported X bookmarks or YouTube videos into the library. Skips anything already there.
//   npm run import -- x <file.csv> [--dry-run]
//   npm run import -- youtube <file.csv> --as-of 2026-12-24 [--dry-run]
// YouTube doesn't say when you liked something, so videos are dated to the day of the list, in its order.
import { existsSync, readFileSync } from "node:fs";
import { fromX, fromYouTube, ownWords, parseCsv } from "../src/csv.mjs";
import { extract } from "../src/extract.mjs";
import { copyLedger } from "../src/ledger.mjs";
import * as db from "../src/notion.mjs";

const env = new URL("../.env", import.meta.url);
if (existsSync(env)) process.loadEnvFile(env);
const [kind, file] = process.argv.slice(2);
const make = { x: fromX, youtube: fromYouTube }[kind];
if (!make || !file) throw new Error("Say x or youtube, then the file.");
const flag = process.argv.indexOf("--as-of");
const end = Date.parse(`${flag > 0 ? process.argv[flag + 1] : new Date().toISOString().slice(0, 10)}T18:00:00Z`);

const seen = new Set();
const rows = parseCsv(readFileSync(file, "utf8")).map(make);
const items = rows.filter((i) => (i.text || i.title) && !seen.has(i.ext) && seen.add(i.ext))
  .map((i, n) => ({ ...i, saved: i.saved || new Date(end - n * 60_000).toISOString() }));

const have = new Set();
let cursor;
do {
  const page = await db.listItems({ cursor });
  for (const i of page.items) if (i.type !== "Highlight") have.add(i.ext).add(i.url);
  cursor = page.next;
} while (cursor);
const todo = items.filter((i) => !have.has(i.ext) && !(i.url && have.has(i.url)));
if (kind === "x") {
  const queue = [...todo];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i; (i = queue.shift()); ) {
      const post = await extract(i.url).catch((e) => {
        if (/returned (403|404|410)$/.test(e.message)) return {}; // deleted or private
        throw new Error(`X stopped answering (${e.message}). Nothing was saved; try again in an hour.`);
      });
      i.text = ownWords(post.text);
    }
  }));
}
const count = (f) => todo.filter(f).length;
console.log(`${rows.length} rows, ${rows.length - items.length} empty or repeated, ${items.length - todo.length} saved before. No link: ${count((i) => !i.url)}. No text: ${count((i) => !i.text)}. With notes: ${count((i) => i.note)}.`);
if (process.argv.includes("--dry-run")) {
  for (const i of todo.slice(0, 3)) console.log(JSON.stringify({ ...i, image: Boolean(i.image) }).slice(0, 420));
  process.exit(0);
}
const { SWIPE_SITE, LIBRARY_KEY } = process.env;
const classify = SWIPE_SITE && (async (batch) => {
  const body = JSON.stringify({ items: batch.map((i) => ({ title: i.title, author: i.author, text: [i.text, i.topic && `Topic: ${i.topic}`].filter(Boolean).join("\n") })) });
  for (let n = 0; ; n++) {
    const res = await fetch(`${new URL(SWIPE_SITE).origin}/api/classify`, { method: "POST", headers: { Authorization: `Bearer ${LIBRARY_KEY}`, "Content-Type": "application/json" }, body }).catch((e) => ({ status: e.message }));
    if (res.ok) return (await res.json()).results;
    if (n === 3) throw new Error(`The library answered ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * (n + 1)));
  }
});
const { saved, skipped } = await copyLedger(todo, { ...(classify && { classify }), onSaved: (n, of) => (n % 50 === 0 || n === of) && console.log(`Copied ${n} of ${of}`) });
console.log(`Done. ${saved} copied, ${skipped} already there.`);
