// The slice of Notion's API this app uses, in memory. It enforces the limits that bite in production.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { SCHEMA, toProperties } from "../src/notion.mjs";

export async function startFakeNotion() {
  const library = randomUUID();
  const pages = new Map();
  const blocks = new Map();
  const files = new Map();
  const names = new Set(SCHEMA.Category.select.options.map((o) => o.name));
  // Notion refuses to filter by an option it has never stored, and libraries made before covers have no Book.
  const types = new Set(SCHEMA.Type.select.options.map((o) => o.name).filter((n) => n !== "Book"));
  const state = { pages, blocks, library, failNext: 0, gate: null, ledger: null, requests: [] };
  let clock = Date.now();

  const fail = (status, message) => Object.assign(new Error(message), { status });
  const checkRich = (rich) => {
    if (rich.length > 100) throw fail(400, "rich_text over 100 items");
    for (const t of rich) if (t.text.content.length > 2000) throw fail(400, "rich_text over 2000 characters");
    return rich.map((t) => ({ ...t, plain_text: t.text.content }));
  };
  const store = (props) => Object.fromEntries(Object.entries(props).map(([name, v]) => {
    if (!SCHEMA[name]) throw fail(400, `${name} is not a property that exists.`);
    const kind = Object.keys(SCHEMA[name])[0];
    if (!(kind in v)) throw fail(400, `${name} is expected to be ${kind}.`);
    if (kind === "title" || kind === "rich_text") return [name, { type: kind, [kind]: checkRich(v[kind]) }];
    if (kind === "select" && v.select?.name.includes(",")) throw fail(400, "select has a comma");
    if (name === "Category" && v.select) names.add(v.select.name);
    if (name === "Type" && v.select) types.add(v.select.name);
    if (kind === "files") return [name, { type: kind, files: v.files.map((f) => f.type === "external" ? f : { type: "file", name: f.name, file: { url: files.get(f.file_upload.id) } }) }];
    return [name, { type: kind, ...v }];
  }));
  const valueOf = (page, f) => {
    const p = page.properties[f.property];
    return p?.url ?? p?.select?.name ?? (p?.rich_text || p?.title)?.map((t) => t.plain_text).join("") ?? "";
  };
  const matches = (page, f) => {
    if (!f) return true;
    if (f.and) return f.and.every((x) => matches(page, x));
    if (f.timestamp) return page.last_edited_time >= new Date(f.last_edited_time.on_or_after).toISOString();
    const [op, want] = Object.entries(f.url || f.select || f.rich_text || f.title)[0];
    const v = valueOf(page, f);
    return op === "equals" ? v === want : op === "does_not_equal" ? v !== want : op === "is_not_empty" ? Boolean(v) : false;
  };
  const add = (props, created, id = randomUUID()) => {
    const now = new Date(created || (clock += 1000)).toISOString();
    const page = { object: "page", id, created_time: now, last_edited_time: now, url: "https://www.notion.so/demo", parent: { type: "data_source_id", data_source_id: library }, properties: store(props) };
    pages.set(page.id, page);
    return page;
  };

  async function route(method, path, body, search) {
    let m;
    if (method === "POST" && path === "/search") return { results: state.ledger ? [{ id: "ledger", title: [{ plain_text: "Ledger" }], properties: { Highlight: {}, "Source Title": {}, "Next Review": {} } }, { id: library, properties: SCHEMA }] : [] };
    if (method === "POST" && path === "/data_sources/ledger/query") return { results: state.ledger, has_more: false };
    if (method === "POST" && path === `/data_sources/${library}/query`) {
      const unseen = [body.filter, ...(body.filter?.and || [])].find((f) => f?.property === "Type" && !types.has(Object.values(f.select)[0]));
      if (unseen) throw fail(400, `select option "${Object.values(unseen.select)[0]}" not found for property "Type".`);
      if (body.filter?.and?.some((f) => f.property === "Source")) await state.gate; // lets a test pause auto-filing
      const all = [...pages.values()].filter((p) => !p.in_trash && matches(p, body.filter)).sort((a, b) => b.created_time.localeCompare(a.created_time));
      const from = Number(body.start_cursor || 0);
      const size = body.page_size || 100;
      return { results: all.slice(from, from + size), has_more: from + size < all.length, next_cursor: String(from + size) };
    }
    if (method === "GET" && path === `/data_sources/${library}`) return { properties: { Category: { select: { options: [...names].map((name) => ({ name })) } } } };
    if (method === "POST" && path === "/pages") {
      if (body.parent.data_source_id !== library) throw fail(404, "Could not find data source");
      return add(body.properties);
    }
    if ((m = path.match(/^\/pages\/(.+)$/))) {
      const page = pages.get(m[1]);
      if (!page || page.in_trash) throw fail(404, "Could not find page");
      if (method === "PATCH") {
        Object.assign(page.properties, store(body.properties || {}));
        if (body.in_trash) page.in_trash = true;
        page.last_edited_time = new Date((clock += 1000)).toISOString();
      }
      return page;
    }
    if ((m = path.match(/^\/blocks\/(.+)\/children$/))) {
      const list = blocks.get(m[1]) || [];
      if (method === "PATCH") {
        if (body.children.length > 100) throw fail(400, "over 100 children");
        body.children.forEach((b) => checkRich(b[b.type].rich_text));
        blocks.set(m[1], [...list, ...body.children]);
        return { results: [] };
      }
      const from = Number(search.get("start_cursor") || 0);
      return { results: list.slice(from, from + 100), has_more: from + 100 < list.length, next_cursor: String(from + 100) };
    }
    if (method === "POST" && path === "/file_uploads") {
      const id = randomUUID();
      files.set(id, "");
      return { id };
    }
    throw fail(400, `fake Notion has no ${method} ${path}`);
  }

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, "http://x");
    state.requests.push(`${req.method} ${url.pathname}`);
    const send = (status, data, headers = {}) => res.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(data));
    if (state.failNext > 0) return state.failNext--, send(429, { message: "rate limited" }, { "retry-after": "0.01" });
    try {
      const up = url.pathname.match(/^\/file_uploads\/(.+)\/send$/);
      if (up) {
        const form = await new Response(raw, { headers: { "content-type": req.headers["content-type"] } }).formData();
        const file = form.get("file");
        files.set(up[1], `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`);
        return send(200, { status: "uploaded" });
      }
      send(200, await route(req.method, url.pathname, raw.length ? JSON.parse(raw) : {}, url.searchParams));
    } catch (e) {
      send(e.status || 500, { message: e.message });
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  server.unref();

  const seed = (item, content = []) => {
    // Fixed ids, so a browser that cached the demo still matches it after a restart.
    const page = add(toProperties(item), item.saved, `00000000-0000-4000-8000-${String(pages.size).padStart(12, "0")}`);
    if (content.length) blocks.set(page.id, content.map((s) => ({ type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: s }, plain_text: s }] } })));
    return page.id;
  };
  return { ...state, state, seed, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
