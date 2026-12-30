// Copies highlights out of the older Ledger extension's database. Ledger itself is only ever read.
import { categorize } from "./categorize.mjs";
import * as db from "./notion.mjs";

const plain = (rich = []) => rich.map((t) => t.plain_text).join("");
// Ledger's categories say what a thing was, not what it's for, so they become tags here.
const KINDS = new Set(["article", "book", "tweet", "video", "paper", "idea"]);

export async function findLedger() {
  const found = [];
  let cursor;
  do {
    const page = await db.notion("/search", { method: "POST", body: { filter: { property: "object", value: "data_source" }, page_size: 100, ...(cursor && { start_cursor: cursor }) } });
    found.push(...page.results.filter((d) => ["Highlight", "Source Title", "Next Review"].every((c) => d.properties?.[c])));
    cursor = page.has_more ? page.next_cursor : null;
  } while (cursor);
  return found.map((d) => ({ id: d.id, name: plain(d.title) || "Untitled" }));
}

export function fromLedger(page) {
  const p = page.properties;
  const kind = p.Category?.select?.name || "";
  const isKind = KINDS.has(kind.toLowerCase());
  const url = p.Source?.url || "";
  const source = plain(p["Source Title"]?.rich_text);
  const text = plain(p.Highlight?.title).trim();
  return {
    title: source || text.slice(0, 90), type: "Highlight", text, note: plain(p.Note?.rich_text), url, source: source || url.split("/")[2] || "Ledger",
    category: isKind ? "" : kind, tags: db.cleanTags([...(p.Tags?.multi_select || []).map((t) => t.name), isKind ? kind : ""]),
    status: "Kept", star: false, saved: page.created_time, from: "Ledger", ext: `ledger:${page.id}`,
  };
}

export async function readLedger(id) {
  const rows = [];
  let cursor;
  do {
    const page = await db.notion(`/data_sources/${id}/query`, { method: "POST", body: { page_size: 100, ...(cursor && { start_cursor: cursor }) } });
    rows.push(...page.results);
    cursor = page.has_more ? page.next_cursor : null;
  } while (cursor);
  return rows.map(fromLedger).filter((i) => i.text);
}

export async function copyLedger(items, { classify = categorize, onSaved = () => {} } = {}) {
  const have = new Set();
  let cursor;
  do {
    const page = await db.listItems({ cursor });
    page.items.forEach((i) => i.ext && have.add(i.ext));
    cursor = page.next;
  } while (cursor);
  const fresh = items.filter((i) => !have.has(i.ext));
  const names = await db.categories();
  let saved = 0;
  for (let i = 0; i < fresh.length; i += 20) {
    const batch = fresh.slice(i, i + 20);
    const guesses = batch.every((i) => i.category) ? [] : await classify(batch, names);
    const queue = [...batch.entries()];
    // Three at a time is about what Notion allows; it answers "slow down" beyond that and the client waits.
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let next; (next = queue.shift()); ) {
        const [n, item] = next;
        await db.createItem({ ...item, category: item.category || guesses[n]?.category || "", tags: item.tags.length > 1 ? item.tags : [...item.tags, ...(guesses[n]?.tags || [])] });
        onSaved(++saved, fresh.length);
      }
    }));
  }
  return { saved, skipped: items.length - fresh.length };
}
