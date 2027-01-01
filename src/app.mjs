import { checkKey, isSignedIn, signInCookie, signOutCookie } from "./auth.mjs";
import { categorize, hasAI } from "./categorize.mjs";
import { check, define } from "./lexicon.mjs";
import { extract, fetchImage, fillFragment } from "./extract.mjs";
import * as db from "./notion.mjs";
import { isTweet, parseCapture, siteName, cleanUrl } from "./parse.mjs";

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

class BadRequest extends Error {}
const readJson = async (req) => {
  if (!(req.headers.get("content-type") || "").includes("application/json")) throw new BadRequest("Send JSON");
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") throw new BadRequest("That wasn't valid JSON");
  return body;
};

const ID = "([0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12})";
const routes = [
  ["GET", /^\/api\/config$/, config],
  ["GET", /^\/api\/items$/, list],
  ["POST", /^\/api\/capture$/, capture],
  ["POST", /^\/api\/import$/, importMany],
  ["POST", /^\/api\/book$/, saveBook],
  ["POST", /^\/api\/classify$/, classify],
  ["POST", /^\/api\/lexicon\/check$/, checkSentence],
  ["POST", new RegExp(`^/api/items/${ID}/define$`), redefine],
  ["PATCH", new RegExp(`^/api/items/${ID}$`), edit],
  ["DELETE", new RegExp(`^/api/items/${ID}$`), remove],
  ["GET", new RegExp(`^/api/items/${ID}/content$`), content],
  ["GET", new RegExp(`^/api/img/${ID}$`), image],
];

export async function handle(req, ctx) {
  const { pathname } = new URL(req.url);
  try {
    if (req.method === "POST" && pathname === "/api/login") {
      const { key } = await readJson(req);
      if (checkKey(key)) return json({ ok: true }, 200, { "Set-Cookie": signInCookie() });
      return json({ message: "That key doesn't open this library." }, 401);
    }
    if (req.method === "POST" && pathname === "/api/logout") return json({ ok: true }, 200, { "Set-Cookie": signOutCookie() });
    if (!isSignedIn(req)) return json({ message: "Not signed in. Check your library key." }, 401);
    for (const [method, pattern, run] of routes) {
      const m = pathname.match(pattern);
      if (m && req.method === method) return await run(req, ctx, m[1]);
    }
    return json({ message: "Nothing here" }, 404);
  } catch (error) {
    if (error instanceof BadRequest) return json({ message: error.message }, 400);
    if (error instanceof db.NotionError) {
      const message = error.status === 401 ? "Notion rejected the token. Check NOTION_TOKEN." : `Notion: ${error.message}`;
      return json({ message }, error.status === 404 ? 404 : 502);
    }
    console.error(error);
    return json({ message: error.message?.includes("npm run setup") ? error.message : "Something broke on the server." }, 500);
  }
}

async function config() {
  return json({ categories: await db.categories(), ai: hasAI() });
}

async function list(req) {
  const q = new URL(req.url).searchParams;
  const since = q.get("since");
  if (since && Number.isNaN(Date.parse(since))) throw new BadRequest("Bad date");
  return json(await db.listItems({ since, cursor: q.get("cursor") }));
}

/** The first line, shortened between words rather than through one. */
const firstLine = (text) => {
  const line = text.split("\n")[0].trim();
  return line.length > 90 ? `${line.slice(0, 90).replace(/\s+\S*$/, "")}…` : line;
};
const FROM = ["Chrome", "iPhone", "Mac", "Apple Books", "Web app"];
const READERS = ["Apple Books", "Kindle"];
const reader = (from) => (READERS.includes(from) ? from : READERS[0]);
const yes = (v) => v === true || v === "true" || v === "1";

async function capture(req, ctx) {
  const body = await readJson(req);
  if (body.word) return captureWord(body, ctx);
  const parsed = parseCapture(body);
  // Sharing just a word or two, from Apple Books say, means you want the word.
  if (body.shared && !body.image && !parsed.url && /^[\p{L}’'-]+( [\p{L}’'-]+)?$/u.test(parsed.text)) {
    return captureWord({ ...parsed, word: parsed.text, text: "", from: body.from }, ctx);
  }
  if (!parsed.url && !parsed.text && !body.image) throw new BadRequest("Nothing to save: send a link, some words or an image.");
  // An idea of your own is just your words: no link to read, no source to credit.
  const mine = body.idea === "Mine" && Boolean(parsed.text);
  if (mine) Object.assign(parsed, { type: "Idea", url: "", source: "", author: "", fragment: null, title: "" });
  const note = String(body.note || "").trim();
  const later = yes(body.later);

  let picture;
  if (body.image) {
    const m = String(body.image).match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (m) picture = await db.uploadImage(Buffer.from(m[2], "base64"), m[1]);
    else if (/^https:\/\//.test(body.image) && body.image.length < 2000) picture = db.externalImage(body.image);
    else throw new BadRequest("That image format isn't supported.");
  }

  if (parsed.url && !parsed.text && parsed.type !== "Image") {
    const old = await db.findPageByUrl(parsed.url);
    if (old) {
      const item = await db.updateItem(old.id, {
        status: later ? "Read later" : old.status === "Binned" ? "Kept" : undefined,
        note: note && !old.note.includes(note) ? [old.note, note].filter(Boolean).join("\n") : undefined,
        star: yes(body.star) || undefined,
        category: body.category || undefined,
        image: picture,
      });
      return json({ item, message: "Already in your file. Updated it.", existing: true });
    }
  }

  const given = Array.isArray(body.content)
    ? body.content.filter((b) => typeof b?.s === "string" && b.s.trim()).slice(0, 600).map((b) => ({ t: String(b.t), s: b.s.slice(0, 8000) }))
    : [];
  const draft = {
    title: parsed.title || (parsed.text ? firstLine(parsed.text) : parsed.url || "Image"),
    type: parsed.type,
    text: parsed.text,
    note,
    category: String(body.category || "").trim(),
    tags: db.cleanTags(body.tags),
    status: later ? "Read later" : "Kept",
    star: yes(body.star),
    idea: mine ? "Mine" : undefined,
    url: parsed.url,
    source: parsed.source,
    author: parsed.author,
    image: picture,
    saved: new Date().toISOString(),
    from: FROM.includes(body.from) ? body.from : "Web app",
  };
  const item = await db.createItem(draft);
  // Saved. Fetching the page and filing it happen after we've answered, so sharing feels instant.
  ctx.waitUntil(
    enrich(item.id, { ...draft, given, titled: Boolean(parsed.title), fragment: parsed.fragment, hasImage: Boolean(picture) })
      .catch((e) => console.error("Enrich failed:", e.message))
  );
  return json({ item, message: later ? "Saved to read later." : "Saved." }, 201);
}

const oneLine = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
async function captureWord(body, ctx) {
  const word = oneLine(body.word, 200).replace(/^[\s"“”‘(\[]+|[\s"“”’.,;:!?)\]]+$/g, "");
  const sentence = oneLine(body.text, 1500);
  if (!/\p{L}/u.test(word)) throw new BadRequest("Send a word or phrase.");
  const old = await db.findWord(word);
  if (old) {
    // Meeting a word again somewhere new is worth keeping.
    const fresh = sentence && sentence !== word && !old.text.includes(sentence);
    const item = await db.updateItem(old.id, { status: "Kept", text: fresh ? [old.text, sentence].filter(Boolean).join("\n\n") : undefined });
    return json({ item, message: fresh ? `“${old.title}” is already in your lexicon. Added this sentence.` : `“${old.title}” is already in your lexicon.`, existing: true });
  }
  const url = cleanUrl(body.url);
  const draft = {
    title: word, type: "Word", text: sentence === word ? "" : sentence, status: "Kept", uses: 0, url,
    source: oneLine(body.source, 300) || siteName(url), author: oneLine(body.author, 300),
    saved: new Date().toISOString(), from: FROM.includes(body.from) ? body.from : "Web app",
  };
  const item = await db.createItem(draft);
  ctx.waitUntil(fillWord(item).catch((e) => console.error("Define failed:", e.message)));
  return json({ item, message: `“${word}” is in your lexicon.` }, 201);
}

/** Adds the meaning and how to use it, without touching anything you've written yourself. */
async function fillWord(item) {
  const got = await define({ word: item.title, sentence: item.text, source: item.source });
  if (!got) return null;
  const { item: now } = await db.getItem(item.id);
  const patch = Object.fromEntries(["meaning", "instead", "goes", "example"].filter((k) => !now[k]).map((k) => [k, got[k]]));
  if (got.word && now.title === item.title) patch.title = got.word;
  return db.updateItem(item.id, patch);
}
async function redefine(req, ctx, id) {
  const { item } = await db.getItem(id);
  if (item.type !== "Word") throw new BadRequest("That isn't in your lexicon.");
  const filled = await fillWord(item);
  if (!filled) return json({ message: "Claude couldn't be reached for the meaning. Try again later, or write your own." }, 503);
  return json({ item: filled });
}
async function checkSentence(req) {
  const body = await readJson(req);
  const [word, meaning, sentence] = [oneLine(body.word, 200), oneLine(body.meaning, 600), oneLine(body.sentence, 1000)];
  if (!word || !sentence) throw new BadRequest("Send a word and a sentence.");
  return json({ result: await check({ word, meaning, sentence }) });
}

// Sites where many unrelated authors publish: past filing there says nothing about the next one.
const SHARED = /^(x\.com|youtube|youtu\.be|medium(\.com)?|substack(\.com)?|reddit|linkedin|instagram|mail\.google|github|facebook|threads)/i;

async function enrich(id, draft) {
  let page = {};
  if (draft.url && draft.type !== "Image" && !/^https:\/\/mail\./.test(draft.url)) {
    page = await extract(draft.url).catch((e) => (console.error("Couldn't read page:", e.message), {}));
  }
  const remote = draft.type === "Image" && draft.image?.external?.url;
  const bytes = remote && (await fetchImage(remote).catch(() => null));
  const found = page.content?.length ? page.content : draft.given;
  const patch = {};
  if (page.title && (!draft.titled || isTweet(draft.url))) patch.title = page.title;
  if (page.author && !draft.author) patch.author = page.author;
  if (page.source) patch.source = page.source;
  if (page.type === "Image" && draft.type === "Page") patch.type = "Image";
  if (page.image && !draft.hasImage && draft.type !== "Highlight") patch.image = db.externalImage(page.image);
  if (page.text && !draft.text) patch.text = page.text;
  if (draft.fragment) patch.text = fillFragment(draft.fragment, found) || undefined;

  if (bytes) patch.image = await db.uploadImage(bytes.body, bytes.type);

  const whole = { ...draft, ...patch, description: page.description || found[0]?.s };
  if (!draft.category || !draft.tags.length) {
    const names = await db.categories();
    const source = patch.source || draft.source;
    const [usual, [guess]] = await Promise.all([
      draft.category || !source || SHARED.test(source) ? "" : db.usualCategory(source),
      categorize([whole], names),
    ]);
    if (!draft.category) patch.category = usual || guess.category || undefined;
    if (!draft.tags.length && guess.tags.length) patch.tags = guess.tags;
    if (draft.type === "Idea" && guess.title) patch.title = guess.title;
  }

  // You may have edited it in the meantime, and your version wins. Notion has no conditional
  // writes, so an edit landing between this read and the write below can still lose.
  const { item: now } = await db.getItem(id);
  if (now.category) delete patch.category;
  if (now.tags.length) delete patch.tags;
  if (now.title !== draft.title) delete patch.title;
  if (Object.values(patch).some((v) => v !== undefined)) await db.updateItem(id, patch);
  if (draft.type !== "Highlight" && found.length) await db.appendContent(id, found);
}

const EDITABLE = ["title", "text", "note", "category", "tags", "status", "star", "idea", "url", "source", "author", "reviewed", "meaning", "instead", "goes", "example", "uses"];
async function edit(req, ctx, id) {
  const body = await readJson(req);
  const patch = Object.fromEntries(EDITABLE.filter((k) => k in body).map((k) => [k, body[k]]));
  if (patch.status && !["Kept", "Read later", "Binned"].includes(patch.status)) throw new BadRequest("Unknown status");
  if (patch.idea && !["Mine", "Stolen"].includes(patch.idea)) throw new BadRequest("Unknown kind of idea");
  if (patch.url && !/^https?:\/\//.test(patch.url)) throw new BadRequest("Links start with http:// or https://");
  if ("uses" in patch && !(Number.isInteger(patch.uses) && patch.uses >= 0 && patch.uses < 1e6)) throw new BadRequest("Bad count");
  if (patch.reviewed && Number.isNaN(Date.parse(patch.reviewed))) throw new BadRequest("Bad date");
  return json({ item: await db.updateItem(id, patch) });
}

async function remove(req, ctx, id) {
  await db.trashItem(id);
  return json({ ok: true });
}

async function content(req, ctx, id) {
  return json({ content: await db.readContent(id) });
}

async function image(req, ctx, id) {
  const { item, page } = await db.getItem(id);
  const url = db.imageUrl(page);
  if (!url) return json({ message: "No image" }, 404);
  if (item.type === "Book") {
    // Notion's links expire within the hour. Covers hardly ever change, so let the device keep them.
    const res = await fetch(url);
    if (!res.ok) return json({ message: "The cover didn't load" }, 502);
    return new Response(await res.arrayBuffer(), { headers: { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=2592000" } });
  }
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, max-age=1800" } });
}

/** One cover from the Books sync. Sending the same book again updates it. */
async function saveBook(req) {
  const { title, source, author, ext, from, image: cover } = await readJson(req);
  if (!title || !source || !/^book:[\w-]{1,80}$/.test(ext || "")) throw new BadRequest("A book needs a title, a source and an id");
  const m = String(cover || "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  const bytes = m && Buffer.from(m[1], "base64");
  if (!bytes || bytes.length > 2_000_000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new BadRequest("The cover has to be a JPEG under 2 MB");
  const book = { title, source, author, image: await db.uploadImage(bytes, "image/jpeg") };
  const old = await db.findBook(ext);
  const item = old ? await db.updateItem(old.id, book) : await db.createItem({ ...book, type: "Book", status: "Kept", from: reader(from), ext, saved: new Date().toISOString() });
  return json({ item }, old ? 200 : 201);
}

/** Small batches from the Apple Books and Kindle imports. The caller sends categories it got from /api/classify. */
async function importMany(req) {
  const { items, from } = await readJson(req);
  if (!Array.isArray(items) || !items.length || items.length > 10) throw new BadRequest("Send 1 to 10 items");
  const saved = [];
  for (const it of items) {
    if (!it?.text || !it?.ext) throw new BadRequest("Each item needs text and ext");
    saved.push(await db.createItem({
      title: it.title || it.source, type: "Highlight", text: it.text, note: it.note, category: it.category, tags: it.tags,
      status: "Kept", star: false, source: it.source, author: it.author, from: reader(from), ext: it.ext,
      saved: Number.isNaN(Date.parse(it.saved)) ? new Date().toISOString() : it.saved,
    }));
  }
  return json({ saved: saved.length }, 201);
}

async function classify(req) {
  const { items } = await readJson(req);
  if (!Array.isArray(items) || !items.length || items.length > 25) throw new BadRequest("Send 1 to 25 items");
  const clean = items.map((i) => ({ title: String(i.title || ""), author: String(i.author || ""), text: String(i.text || ""), source: "" }));
  return json({ results: await categorize(clean, await db.categories()) });
}
