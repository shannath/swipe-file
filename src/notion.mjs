// Notion is the only database. This file is the only place that knows its shapes.
const VERSION = "2025-09-03";
const api = () => process.env.NOTION_API_URL || "https://api.notion.com/v1";
const library = () => {
  if (!process.env.NOTION_LIBRARY) throw new Error("NOTION_LIBRARY is not set. Run `npm run setup`.");
  return process.env.NOTION_LIBRARY;
};

export class NotionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function notion(path, { method = "GET", body, form } = {}, attempt = 0) {
  const res = await fetch(`${api()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.NOTION_TOKEN}`,
      "Notion-Version": VERSION,
      ...(form ? {} : { "Content-Type": "application/json" }),
    },
    body: form || (body ? JSON.stringify(body) : undefined),
  });
  // 429 means Notion did not run the request, so any method can be retried. A 5xx might
  // have run, so only reads are: retrying a create could save the same thing twice.
  const canRetry = res.status === 429 || (res.status >= 500 && method === "GET");
  if (canRetry && attempt < 4) {
    const wait = Number(res.headers.get("retry-after")) || 2 ** attempt * 0.5;
    await new Promise((r) => setTimeout(r, wait * 1000));
    return notion(path, { method, body, form }, attempt + 1);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new NotionError(res.status, data.message || `Notion error ${res.status}`);
  return data;
}

// ---------- schema ----------

export const CATEGORIES = [
  ["Web design", "blue"], ["Presentations", "orange"], ["Writing", "yellow"], ["Psychology", "pink"],
  ["Philosophy", "purple"], ["Business", "brown"], ["Marketing", "red"], ["Money", "green"],
  ["Technology", "gray"], ["Productivity", "default"], ["Health", "green"], ["Life", "yellow"],
];
const options = (names) => ({ options: names.map(([name, color]) => ({ name, ...(color && { color }) })) });

export const SCHEMA = {
  Name: { title: {} },
  Type: { select: options([["Page"], ["Highlight"], ["Tweet"], ["Video"], ["Idea"], ["Image"], ["Word"], ["Book"]]) },
  Highlight: { rich_text: {} },
  Notes: { rich_text: {} },
  Category: { select: options(CATEGORIES) },
  Tags: { multi_select: {} },
  Status: { select: options([["Kept", "green"], ["Read later", "blue"], ["Binned", "gray"]]) },
  Star: { checkbox: {} },
  Idea: { select: options([["Mine", "yellow"], ["Stolen", "blue"]]) },
  // The lexicon. A Word keeps the sentence it was found in under Highlight and your own sentences under Notes.
  Meaning: { rich_text: {} },
  "Instead of": { rich_text: {} },
  "Goes with": { rich_text: {} },
  Example: { rich_text: {} },
  Uses: { number: {} },
  URL: { url: {} },
  Source: { rich_text: {} },
  Author: { rich_text: {} },
  Image: { files: {} },
  Saved: { date: {} },
  Reviewed: { date: {} },
  From: { select: options([["Chrome"], ["iPhone"], ["Mac"], ["Apple Books"], ["Kindle"], ["Web app"]]) },
  "External ID": { rich_text: {} },
};

// ---------- item <-> page ----------

export function richText(s, max = 20000) {
  const chars = String(s ?? "").slice(0, max);
  const out = [];
  for (let i = 0; i < chars.length; ) {
    let end = Math.min(i + 1900, chars.length);
    const code = chars.charCodeAt(end - 1); // never split an emoji across chunks
    if (end < chars.length && code >= 0xd800 && code <= 0xdbff) end--;
    out.push({ type: "text", text: { content: chars.slice(i, end) } });
    i = end;
  }
  return out;
}
const plain = (rich = []) => rich.map((t) => t.plain_text ?? t.text?.content ?? "").join("");
const select = (name) => ({ select: name ? { name: String(name).replace(/,/g, " ").trim().slice(0, 100) } : null });
const date = (d) => ({ date: d ? { start: d } : null });

const WRITERS = {
  title: (v) => ["Name", { title: richText(v || "Untitled", 1900) }],
  type: (v) => ["Type", select(v)],
  text: (v) => ["Highlight", { rich_text: richText(v) }],
  note: (v) => ["Notes", { rich_text: richText(v) }],
  category: (v) => ["Category", select(v)],
  tags: (v) => ["Tags", { multi_select: cleanTags(v).map((name) => ({ name })) }],
  status: (v) => ["Status", select(v)],
  star: (v) => ["Star", { checkbox: Boolean(v) }],
  idea: (v) => ["Idea", select(v)],
  meaning: (v) => ["Meaning", { rich_text: richText(v) }],
  instead: (v) => ["Instead of", { rich_text: richText(v) }],
  goes: (v) => ["Goes with", { rich_text: richText(v) }],
  example: (v) => ["Example", { rich_text: richText(v) }],
  uses: (v) => ["Uses", { number: v }],
  url: (v) => ["URL", { url: v ? String(v).slice(0, 2000) : null }],
  source: (v) => ["Source", { rich_text: richText(v, 1900) }],
  author: (v) => ["Author", { rich_text: richText(v, 1900) }],
  image: (v) => ["Image", { files: v ? [v] : [] }],
  saved: (v) => ["Saved", date(v)],
  reviewed: (v) => ["Reviewed", date(v)],
  from: (v) => ["From", select(v)],
  ext: (v) => ["External ID", { rich_text: richText(v, 1900) }],
};

export function cleanTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || "").split(",");
  const names = list.map((t) => String(t).replace(/[#,]/g, " ").trim().toLowerCase().slice(0, 60)).filter(Boolean);
  return [...new Set(names)].slice(0, 20);
}

export function toProperties(item) {
  const props = {};
  for (const [field, value] of Object.entries(item)) {
    if (value === undefined || !WRITERS[field]) continue;
    const [name, prop] = WRITERS[field](value);
    props[name] = prop;
  }
  return props;
}

export function toItem(page) {
  const p = page.properties || {};
  const file = p.Image?.files?.[0];
  return {
    id: page.id,
    title: plain(p.Name?.title),
    type: p.Type?.select?.name || "Page",
    text: plain(p.Highlight?.rich_text),
    note: plain(p.Notes?.rich_text),
    category: p.Category?.select?.name || "",
    tags: (p.Tags?.multi_select || []).map((t) => t.name),
    status: p.Status?.select?.name || "Kept",
    star: Boolean(p.Star?.checkbox),
    idea: p.Idea?.select?.name || "",
    ...(p.Type?.select?.name === "Word" && {
      meaning: plain(p.Meaning?.rich_text),
      instead: plain(p["Instead of"]?.rich_text),
      goes: plain(p["Goes with"]?.rich_text),
      example: plain(p.Example?.rich_text),
      uses: p.Uses?.number || 0,
    }),
    url: p.URL?.url || "",
    source: plain(p.Source?.rich_text),
    author: plain(p.Author?.rich_text),
    // Notion's own file links expire after an hour, so those go through /api/img.
    image: !file ? "" : file.type === "external" ? file.external.url : `/api/img/${page.id}`,
    saved: p.Saved?.date?.start || page.created_time,
    reviewed: p.Reviewed?.date?.start || "",
    from: p.From?.select?.name || "",
    ext: plain(p["External ID"]?.rich_text),
    edited: page.last_edited_time,
    notion: page.url || "",
  };
}

// ---------- queries ----------

const query = (body) => notion(`/data_sources/${library()}/query`, { method: "POST", body });

export async function listItems({ since, cursor } = {}) {
  const data = await query({
    page_size: 100,
    ...(cursor && { start_cursor: cursor }),
    ...(since && { filter: { timestamp: "last_edited_time", last_edited_time: { on_or_after: since } } }),
    sorts: [{ timestamp: "created_time", direction: "descending" }],
  });
  return { items: data.results.map(toItem), next: data.has_more ? data.next_cursor : null };
}

export async function findPageByUrl(url) {
  const data = await query({
    page_size: 10,
    filter: { and: [
      { property: "URL", url: { equals: url } },
      { property: "Type", select: { does_not_equal: "Highlight" } },
    ] },
  });
  return data.results.map(toItem)[0];
}

export async function findWord(word) {
  const data = await query({ page_size: 1, filter: { and: [{ property: "Name", title: { equals: word } }, { property: "Type", select: { equals: "Word" } }] } });
  return data.results.map(toItem)[0];
}

/** A Book holds a cover and the exact title. Its highlights are separate items with the same source.
    Looked up by id alone: Notion refuses to filter by a type it hasn't stored yet. */
export async function findBook(ext) {
  const data = await query({ page_size: 1, filter: { property: "External ID", rich_text: { equals: ext } } });
  return data.results.map(toItem)[0];
}

/** What this source was filed under before, so your corrections stick. */
export async function usualCategory(source) {
  const data = await query({
    page_size: 10,
    filter: { and: [
      { property: "Source", rich_text: { equals: source } },
      { property: "Category", select: { is_not_empty: true } },
    ] },
    sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
  });
  const names = data.results.map((r) => toItem(r).category);
  if (names.length < 2) return "";
  const [top, n] = Object.entries(names.reduce((a, c) => ({ ...a, [c]: (a[c] || 0) + 1 }), {}))
    .sort((a, b) => b[1] - a[1])[0];
  return n / names.length >= 0.75 ? top : "";
}

export async function getItem(id) {
  const page = await notion(`/pages/${id}`);
  assertOurs(page);
  return { item: toItem(page), page };
}

// The integration can also see the website's databases, so never touch a page outside the library.
function assertOurs(page) {
  const strip = (s) => String(s || "").replace(/-/g, "");
  if (strip(page.parent?.data_source_id) !== strip(library())) throw new NotionError(404, "Not in the library");
}

export async function createItem(item, blocks = []) {
  const page = await notion("/pages", {
    method: "POST",
    body: {
      parent: { type: "data_source_id", data_source_id: library() },
      properties: toProperties(item),
      ...(blocks.length && { children: blocks.slice(0, 100) }),
    },
  });
  return toItem(page);
}

export async function updateItem(id, patch) {
  await getItem(id);
  return toItem(await notion(`/pages/${id}`, { method: "PATCH", body: { properties: toProperties(patch) } }));
}

export async function trashItem(id) {
  await getItem(id);
  await notion(`/pages/${id}`, { method: "PATCH", body: { in_trash: true } });
}

let categoryCache = { at: 0, names: [] };
export async function categories() {
  if (Date.now() - categoryCache.at > 60_000) {
    const ds = await notion(`/data_sources/${library()}`);
    categoryCache = { at: Date.now(), names: (ds.properties?.Category?.select?.options || []).map((o) => o.name) };
  }
  return categoryCache.names;
}

// ---------- article text, stored in the page body so it reads well in Notion too ----------

const BLOCKS = { h: "heading_2", li: "bulleted_list_item", q: "quote", p: "paragraph" };

export const toBlocks = (content) =>
  content.map(({ t, s }) => {
    const type = BLOCKS[t] || "paragraph";
    return { object: "block", type, [type]: { rich_text: richText(s, 8000) } };
  });

export async function appendContent(id, content) {
  const blocks = toBlocks(content);
  for (let i = 0; i < blocks.length; i += 100) {
    await notion(`/blocks/${id}/children`, { method: "PATCH", body: { children: blocks.slice(i, i + 100) } });
  }
}

export async function readContent(id) {
  await getItem(id);
  const out = [];
  let cursor = "";
  do {
    const data = await notion(`/blocks/${id}/children?page_size=100${cursor && `&start_cursor=${cursor}`}`);
    for (const b of data.results) {
      const s = plain(b[b.type]?.rich_text);
      if (s) out.push({ t: /^heading/.test(b.type) ? "h" : /list_item|to_do/.test(b.type) ? "li" : b.type === "quote" ? "q" : "p", s });
    }
    cursor = data.has_more ? data.next_cursor : "";
  } while (cursor && out.length < 1500);
  return out;
}

export async function uploadImage(bytes, type) {
  const upload = await notion("/file_uploads", { method: "POST", body: {} });
  const form = new FormData();
  form.append("file", new Blob([bytes], { type }), `steal.${type.split("/")[1].replace("jpeg", "jpg")}`);
  await notion(`/file_uploads/${upload.id}/send`, { method: "POST", form });
  return { type: "file_upload", file_upload: { id: upload.id }, name: "steal" };
}
export const externalImage = (url) => ({ type: "external", name: "image", external: { url } });
export const imageUrl = (page) => {
  const f = page.properties?.Image?.files?.[0];
  return f?.file?.url || f?.external?.url || "";
};
