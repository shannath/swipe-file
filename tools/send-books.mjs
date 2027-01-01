// Sends books to the library: covers first, then every highlight it doesn't have yet.
import { createInterface } from "node:readline/promises";

/**
 * shelf: [{ ext: "book:…", source, title, author, category? }]   source is what ties highlights to their book
 * highlights: [{ ext, text, note, source, author, saved }]
 * cover: (book) => JPEG bytes, or null
 */
export async function sendBooks({ from, shelf, highlights, cover }) {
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

  const covered = new Set();
  const filed = new Map(shelf.filter((b) => b.category).map((b) => [b.source, b.category])); // a book you've already filed keeps its category
  /** The highlights the library doesn't have yet. Asked again after a dropped connection, so nothing is saved twice. */
  async function missing() {
    const have = new Set();
    let cursor = "";
    do {
      const page = await api(`/items${cursor && `?cursor=${encodeURIComponent(cursor)}`}`);
      for (const i of page.items) {
        if (i.type === "Book") {
          if (i.image) covered.add(i.source);
          continue;
        }
        if (i.ext) have.add(i.ext);
        if (i.from === from && i.category) filed.set(i.source, i.category);
      }
      cursor = page.next;
    } while (cursor);
    return highlights.filter((h) => !have.has(h.ext));
  }
  let fresh = await missing();

  // Covers first, so a new book never shows up bare.
  const bare = [];
  let added = 0;
  for (const b of shelf.filter((b) => !covered.has(b.source))) {
    const jpeg = cover(b);
    if (!jpeg) bare.push(b.title);
    else {
      await api("/book", { from, ext: b.ext, title: b.title, source: b.source, author: b.author, image: `data:image/jpeg;base64,${jpeg.toString("base64")}` });
      process.stdout.write(`\rAdded ${++added} covers`);
    }
  }
  if (added) console.log("");
  if (bare.length) console.log(`No cover found for: ${bare.join(", ")}. The app shows the title instead.`);

  if (!fresh.length) return console.log("Everything is already in your library.");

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

  const total = fresh.length;
  for (let tries = 0; fresh.length; tries++) {
    const batches = [];
    for (let i = 0; i < fresh.length; i += 5) batches.push(fresh.slice(i, i + 5).map((h) => ({ ...h, category: filed.get(h.source) || "" })));
    let done = total - fresh.length;
    let problem;
    // Three at a time is as fast as Notion allows.
    await Promise.all([0, 1, 2].map(async () => {
      for (let items; !problem && (items = batches.shift()); ) {
        try {
          const { saved } = await api("/import", { from, items });
          done += saved;
          process.stdout.write(`\rImported ${done} of ${total}`);
        } catch (e) {
          problem = e;
        }
      }
    }));
    if (!problem) break;
    if (tries === 20) throw problem;
    // A batch may have been cut off halfway. Let it settle, then look at what really arrived.
    console.log(`\nPaused (${problem.message}). Checking what arrived, then carrying on.`);
    await new Promise((r) => setTimeout(r, Number(process.env.SWIPE_PAUSE ?? 15_000)));
    fresh = await missing();
  }
  console.log("\nDone. Run this again any time; it only adds what's new.");
}
