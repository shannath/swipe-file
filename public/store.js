// The whole library lives on the device, so opening and searching are instant and work offline.
// Notion stays the source of truth: we pull what changed since last time, and everything once a day.
const open = new Promise((resolve, reject) => {
  const r = indexedDB.open("swipe-file", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const run = async (mode, fn) => {
  const db = await open;
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction("kv", mode).objectStore("kv"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
};
export const kv = {
  get: (k) => run("readonly", (s) => s.get(k)).catch(() => undefined),
  set: (k, v) => run("readwrite", (s) => s.put(v, k)).catch(() => {}),
  clear: () => run("readwrite", (s) => s.clear()).catch(() => {}),
};

export class SignedOut extends Error {}
export class Gone extends Error {}
export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("You're offline. Try again when you're connected.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/login") throw new SignedOut(data.message);
  if (res.status === 404) throw new Gone("That was deleted in Notion, so it's gone from here too.");
  if (!res.ok) throw new Error(data.message || `Something went wrong (${res.status}).`);
  return data;
}

const DAY = 86_400_000;
export const lib = { items: new Map(), categories: [], ai: false, lastFull: 0 };
const persist = () => kv.set("library", { items: [...lib.items.values()], categories: lib.categories, ai: lib.ai, lastFull: lib.lastFull });

export async function load() {
  const saved = await kv.get("library");
  if (!saved) return false;
  Object.assign(lib, saved, { items: new Map(saved.items.map((i) => [i.id, i])) });
  return true;
}

let syncing;
/** `arriving` hears how many things have come in so far, for a first visit, when everything has to. */
export const sync = (full = false, arriving) => (syncing ??= pull(full, arriving).finally(() => (syncing = null)));
async function pull(full, arriving) {
  full ||= Date.now() - lib.lastFull > DAY;
  let newest = "";
  for (const i of lib.items.values()) if (i.edited > newest) newest = i.edited;
  // Notion rounds edit times to the minute, so overlap a little.
  const since = !full && newest ? new Date(Date.parse(newest) - 2 * 60_000).toISOString() : "";
  const seen = new Map();
  let cursor = "";
  do {
    const q = new URLSearchParams({ ...(since && { since }), ...(cursor && { cursor }) });
    const page = await api("GET", `/items?${q}`);
    for (const i of page.items) seen.set(i.id, i);
    cursor = page.next;
    if (cursor) arriving?.(seen.size);
  } while (cursor);
  if (since) for (const [id, i] of seen) lib.items.set(id, i);
  else {
    lib.items = seen;
    lib.lastFull = Date.now();
  }
  Object.assign(lib, await api("GET", "/config"));
  await persist();
}

export const put = (item) => (lib.items.set(item.id, item), persist(), item);
export const drop = (id) => (lib.items.delete(id), persist());
export const all = () => [...lib.items.values()].filter((i) => i.status !== "Binned" && i.type !== "Book").sort((a, b) => b.saved.localeCompare(a.saved));
export const binned = () => [...lib.items.values()].filter((i) => i.status === "Binned" && i.type !== "Book");

const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const words = (q) => fold(q).split(/\s+/).filter(Boolean);
export function search(items, q) {
  const terms = words(q);
  if (!terms.length) return items;
  const hits = [];
  for (const i of items) {
    const strong = fold(`${i.title} ${i.note} ${i.tags.map((t) => `#${t}`).join(" ")} ${i.category} ${i.meaning || ""} ${i.instead || ""}`);
    const rest = fold(`${i.text} ${i.source} ${i.author} ${i.url}`);
    let score = i.star ? 1 : 0;
    if (terms.every((t) => (strong.includes(t) ? (score += 3) : rest.includes(t) && (score += 1)))) hits.push([score, i]);
  }
  return hits.sort((a, b) => b[0] - a[0]).map(([, i]) => i);
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
export const stealList = () => all().filter((i) => i.star);
export const ideas = () => all().filter((i) => i.idea);
export const lexicon = () => all().filter((i) => i.type === "Word");
export const isBook = (i) => i.from === "Apple Books" || i.from === "Kindle";
const coverUrl = (b) => (b?.image ? `${b.image}${b.image.startsWith("/") ? `?v=${Date.parse(b.edited) || 0}` : ""}` : "");
/** Every book with highlights, the one you highlighted most recently first. */
export function books() {
  const shelf = new Map();
  // A Book entry only carries the cover and the exact title. The highlights make the shelf.
  const covers = new Map([...lib.items.values()].filter((i) => i.type === "Book").map((i) => [i.source, i]));
  for (const i of all().filter(isBook)) {
    if (!shelf.has(i.source)) shelf.set(i.source, { key: i.source, title: covers.get(i.source)?.title || i.source, author: i.author, cover: coverUrl(covers.get(i.source)), items: [] });
    shelf.get(i.source).items.push(i);
  }
  // Oldest first, which is close to the order you read it in. Kindle keeps each passage's place in the book instead.
  const place = (i) => Number(i.ext.match(/^kindle:\w+:(\d+)-/)?.[1]) || 0;
  for (const b of shelf.values()) b.items.reverse().sort((a, b) => place(a) - place(b));
  return [...shelf.values()];
}

/** Today's picks: the same on every device, new each day. The steal list and annotated ones come up more, one per source. */
export function todays(count, turn = 0, from) {
  const day = new Date().toLocaleDateString("en-CA");
  const ranked = from
    .map((i) => [hash(`${day}/${turn}/${i.id}`) ** (1 / ((i.star ? 4 : 1) + (i.note ? 2 : 0))), i])
    .sort((a, b) => b[0] - a[0]).map(([, i]) => i);
  const sources = new Set();
  const first = ranked.filter((i) => !i.source || (!sources.has(i.source) && sources.add(i.source)));
  return [...first, ...ranked.filter((i) => !first.includes(i))].slice(0, count);
}

/** Old, not on the steal list or an idea, never annotated, and not already kept in the last six months. Book highlights stay put. */
export const stale = () => all().filter((i) => i.type !== "Word" && !i.star && !i.idea && !i.note && i.status !== "Read later" && !isBook(i)
  && Date.now() - Date.parse(i.saved) > 60 * DAY && (!i.reviewed || Date.now() - Date.parse(i.reviewed) > 180 * DAY)).reverse();
