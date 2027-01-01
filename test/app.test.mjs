import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { byKeywords, categorize } from "../src/categorize.mjs";
import { parseHTML } from "linkedom";
import { blocksFrom, fillFragment, fromHtml } from "../src/extract.mjs";
import { CATEGORIES, richText } from "../src/notion.mjs";
import { cleanUrl, parseCapture } from "../src/parse.mjs";
import { startFakeNotion } from "./fake-notion.mjs";

const KEY = "test-key-test-key-test-key";
let fake, handle, web, pending = [];
before(async () => {
  fake = await startFakeNotion();
  delete process.env.ANTHROPIC_API_KEY;
  Object.assign(process.env, { NOTION_API_URL: fake.url, NOTION_TOKEN: "t", NOTION_LIBRARY: fake.library, LIBRARY_KEY: KEY });
  ({ handle } = await import("../src/app.mjs"));
  web = createServer((_, res) => res.end("secret")).listen(0, "127.0.0.1");
});
after(() => (fake.close(), web.close()));

const call = async (method, path, body, headers = { Authorization: `Bearer ${KEY}` }) => {
  const res = await handle(new Request(`https://lib.test${path}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body) }), { waitUntil: (p) => pending.push(p) });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
};
const settle = async () => (await Promise.all(pending), (pending = []));

test("links are cleaned and unsafe schemes dropped", () => {
  assert.equal(cleanUrl("https://twitter.com/a/status/12?s=20&t=x"), "https://x.com/a/status/12");
  assert.equal(cleanUrl("https://a.com/p?utm_source=x&id=2#part"), "https://a.com/p?id=2#part");
  assert.equal(cleanUrl("https://a.com/p#:~:text=hi"), "https://a.com/p");
  assert.equal(cleanUrl("javascript:alert(1)"), "");
});

test("Apple Books shares become a highlight with its book", () => {
  const r = parseCapture({ shared: "“Pay yourself first.”\n\nExcerpt From\nSome Book\nJane Doe\nhttps://books.apple.com/book/1\nThis material may be protected by copyright." });
  assert.deepEqual([r.type, r.text, r.source, r.author, r.url], ["Highlight", "Pay yourself first.", "Some Book", "Jane Doe", ""]);
  const old = parseCapture({ shared: "“Older one.”\n\nExcerpt From: Jane Doe. “Some Book.” iBooks. " });
  assert.deepEqual([old.source, old.author], ["Some Book", "Jane Doe"]);
});

test("share sheet text is sorted into link, title and highlight", () => {
  assert.equal(parseCapture({ shared: "https://a.com/x" }).type, "Page");
  assert.equal(parseCapture({ shared: "Great read https://a.com/x" }).title, "Great read");
  const quoted = parseCapture({ shared: "\"The passage I selected\"\n https://a.com/x#:~:text=The%20passage" });
  assert.deepEqual([quoted.type, quoted.text, quoted.url], ["Highlight", "The passage I selected", "https://a.com/x"]);
  const frag = parseCapture({ url: "https://a.com/x#:~:text=before-,Start%20here,end%20there,-after" });
  assert.deepEqual([frag.type, frag.text], ["Highlight", "Start here … end there"]);
  assert.equal(parseCapture({ shared: "just a thought" }).text, "just a thought");
  assert.equal(parseCapture({ title: "Invoice tips - me@mail.com - Gmail", text: "x", url: "https://mail.google.com/mail/u/0/#inbox/1" }).title, "Invoice tips");
  assert.equal(fillFragment({ start: "start HERE", end: "end there" }, [{ s: "Oh. Start here and" }, { s: "keep going to end there, ok" }]), "Start here and\n\nkeep going to end there");
});

test("articles are read into plain blocks", () => {
  const para = "This is a proper sentence about design that goes on for a while, with commas, so it counts. ".repeat(4);
  const r = fromHtml(`<html><head><title>T</title><meta property="og:title" content="Real title"><meta property="og:image" content="/a.png"></head><body><nav>Menu</nav><article><h2>Part</h2><p>${para}</p><p>${para}</p><ul><li>One thing</li></ul><script>x()</script></article></body></html>`, "https://a.com/x/");
  assert.equal(r.title, "Real title");
  assert.equal(r.image, "https://a.com/a.png");
  assert.ok(r.content.length >= 3 && !JSON.stringify(r.content).includes("x()"));
});

test("keyword filing", () => {
  const names = CATEGORIES.map(([n]) => n);
  assert.equal(byKeywords({ title: "Cognitive bias and memory", text: "how the brain and mind work" }, names).category, "Psychology");
  assert.equal(byKeywords({ title: "hello", text: "" }, names).category, "");
});

test("long text is split under Notion's limit without breaking emoji", () => {
  const s = "a".repeat(1899) + "😀" + "b".repeat(5000);
  const parts = richText(s).map((t) => t.text.content);
  assert.ok(parts.every((p) => p.length <= 2000));
  assert.equal(parts.join(""), s);
  assert.ok(parts.every((p) => p.isWellFormed()));
});

test("nothing works without the key", async () => {
  for (const [m, p, b] of [["GET", "/api/items"], ["POST", "/api/capture", { text: "x" }], ["GET", "/api/config"]]) {
    assert.equal((await call(m, p, b, {})).status, 401);
    assert.equal((await call(m, p, b, { Authorization: "Bearer wrong" })).status, 401);
  }
  assert.equal((await call("POST", "/api/login", { key: "nope" }, {})).status, 401);
  const ok = await call("POST", "/api/login", { key: KEY }, {});
  const cookie = ok.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
  assert.ok(!cookie.includes(KEY));
  assert.equal((await call("GET", "/api/items", undefined, { Cookie: cookie.split(";")[0] })).status, 200);
});

test("steal, edit, sync, bin", async () => {
  const made = await call("POST", "/api/capture", { text: "The brain has a bias toward memory it can feel", url: "https://127.0.0.1/x", title: "On mind", note: "use it", from: "Chrome", star: "true" });
  assert.equal(made.status, 201);
  await settle();
  const { data } = await call("GET", "/api/items");
  const it = data.items.find((i) => i.id === made.data.item.id);
  assert.deepEqual([it.type, it.category, it.note, it.star, it.from], ["Highlight", "Psychology", "use it", true, "Chrome"]);
  const edited = await call("PATCH", `/api/items/${it.id}`, { category: "Brand new", tags: "One, #two, one", id: "hack" });
  assert.deepEqual([edited.data.item.category, edited.data.item.tags], ["Brand new", ["one", "two"]]);
  const delta = await call("GET", `/api/items?since=${encodeURIComponent(edited.data.item.edited)}`);
  assert.deepEqual(delta.data.items.map((i) => i.id), [it.id]);
  assert.equal((await call("PATCH", `/api/items/${it.id}`, { status: "nonsense" })).status, 400);
  assert.equal((await call("DELETE", `/api/items/${it.id}`)).status, 200);
  assert.equal((await call("GET", `/api/items/${it.id}/content`)).status, 404);
});

test("the same link is kept once, and highlights from it are separate", async () => {
  const a = await call("POST", "/api/capture", { url: "https://10.0.0.1/post?utm_source=x", title: "Post" });
  await settle();
  const b = await call("POST", "/api/capture", { url: "https://10.0.0.1/post", later: true, note: "later" });
  assert.equal(b.data.existing, true);
  assert.deepEqual([b.data.item.id, b.data.item.status, b.data.item.note], [a.data.item.id, "Read later", "later"]);
  const h = await call("POST", "/api/capture", { url: "https://10.0.0.1/post", text: "a line" });
  await settle();
  assert.equal(h.status, 201);
});

test("filing learns from how you filed that source before", async () => {
  for (const text of ["one", "two"]) await call("POST", "/api/capture", { text, source: "My Book", category: "Presentations" });
  const c = await call("POST", "/api/capture", { text: "brain bias mind memory", source: "My Book" });
  await settle();
  const { data } = await call("GET", "/api/items");
  assert.equal(data.items.find((i) => i.id === c.data.item.id).category, "Presentations");
});

test("an edit made while filing is still running wins", async () => {
  let resume;
  fake.state.gate = new Promise((r) => (resume = r));
  const c = await call("POST", "/api/capture", { text: "brain bias mind memory", source: "Slow Book" });
  await call("PATCH", `/api/items/${c.data.item.id}`, { category: "Life" });
  resume();
  fake.state.gate = null;
  await settle();
  const { data } = await call("GET", "/api/items");
  assert.equal(data.items.find((i) => i.id === c.data.item.id).category, "Life");
});

test("private addresses are never fetched", async () => {
  const { extract } = await import("../src/extract.mjs");
  for (const u of [`http://127.0.0.1:${web.address().port}/`, "http://localhost/", "http://169.254.169.254/", "http://[::1]/"]) await assert.rejects(extract(u), /not allowed/);
});

test("images are uploaded and served through the app", async () => {
  const c = await call("POST", "/api/capture", { image: "data:image/png;base64,iVBORw0KGgo=", title: "Shot" });
  await settle();
  assert.equal(c.data.item.type, "Image");
  assert.equal(c.data.item.image, `/api/img/${c.data.item.id}`);
  assert.equal((await call("GET", c.data.item.image)).status, 302);
  assert.equal((await call("POST", "/api/capture", { image: "data:text/html;base64,PGI+" })).status, 400);
});

test("rate limits are retried, and pages outside the library are off limits", async () => {
  fake.state.failNext = 2;
  assert.equal((await call("GET", "/api/items")).status, 200);
  const id = fake.seed({ title: "website page" });
  fake.pages.get(id).parent.data_source_id = "someone-elses";
  assert.equal((await call("PATCH", `/api/items/${id}`, { title: "x" })).status, 404);
  assert.equal((await call("DELETE", `/api/items/${id}`)).status, 404);
  fake.pages.delete(id);
});

test("import takes small batches and keeps the book's own date", async () => {
  const items = [{ text: "q", ext: "u1", source: "B", saved: "2024-01-02T00:00:00.000Z", category: "Life" }];
  assert.equal((await call("POST", "/api/import", { items })).status, 201);
  assert.equal((await call("POST", "/api/import", { items: Array(11).fill(items[0]) })).status, 400);
  const { data } = await call("GET", "/api/items");
  assert.equal(data.items.find((i) => i.ext === "u1").saved, "2024-01-02T00:00:00.000Z");
});

test("Kindle highlights and books are marked as Kindle, and any other reader as Apple Books", async () => {
  await call("POST", "/api/import", { from: "Kindle", items: [{ text: "k", ext: "kindle:1", source: "K" }] });
  await call("POST", "/api/import", { from: "Chrome", items: [{ text: "c", ext: "odd:1", source: "K" }] });
  const image = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 1]).toString("base64")}`;
  assert.equal((await call("POST", "/api/book", { from: "Kindle", ext: "book:kindle-1", title: "K", source: "K", image })).data.item.from, "Kindle");
  const { data } = await call("GET", "/api/items");
  assert.deepEqual(["kindle:1", "odd:1"].map((e) => data.items.find((i) => i.ext === e).from), ["Kindle", "Apple Books"]);
});

test("a book keeps its cover and title, and sending it again updates it", async () => {
  const image = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 1]).toString("base64")}`;
  const book = { ext: "book:AB12", title: "My Book: A Story", source: "My Book_ A Story", author: "Jane", image };
  const a = await call("POST", "/api/book", book);
  assert.deepEqual([a.status, a.data.item.type, a.data.item.title, a.data.item.source], [201, "Book", "My Book: A Story", "My Book_ A Story"]);
  const b = await call("POST", "/api/book", { ...book, title: "New" });
  assert.deepEqual([b.status, b.data.item.id, b.data.item.title], [200, a.data.item.id, "New"]);
  const pic = await handle(new Request(`https://lib.test${b.data.item.image}?v=1`, { headers: { Authorization: `Bearer ${KEY}` } }), {});
  assert.deepEqual([pic.status, pic.headers.get("content-type"), [...new Uint8Array(await pic.arrayBuffer())]], [200, "image/jpeg", [0xff, 0xd8, 0xff, 1]]);
  assert.match(pic.headers.get("cache-control"), /^private/);
  assert.equal((await handle(new Request(`https://lib.test${b.data.item.image}`), {})).status, 401);
  for (const bad of [{ image: "data:image/svg+xml;base64,AAAA" }, { image: "data:image/jpeg;base64,AAAA" }, { ext: "books:1" }, { title: "" }]) assert.equal((await call("POST", "/api/book", { ...book, ...bad })).status, 400);
});

test("a page saved with a screenshot stays a page and isn't duplicated", async () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const a = await call("POST", "/api/capture", { url: "https://10.0.0.1/shot", title: "Shot page", type: "Page", image });
  await settle();
  const b = await call("POST", "/api/capture", { url: "https://10.0.0.1/shot", type: "Page", image });
  assert.deepEqual([a.data.item.type, a.data.item.image, b.data.existing, b.data.item.id], ["Page", `/api/img/${a.data.item.id}`, true, a.data.item.id]);
});

test("old pages with bare text and <br> keep every word, in order", () => {
  const { document } = parseHTML("<html><body><div><font>One <b>bold</b> start.<br><br>Two<br>same line.<p>Three</p>Four <a href=x>link</a> end.</font><script>no()</script></div></body></html>");
  assert.deepEqual(blocksFrom(document.body).map((b) => b.s), ["One bold start.", "Two same line.", "Three", "Four link end."]);
});

test("Ledger highlights are copied once, with note, link, tags and date", async () => {
  const { copyLedger, findLedger, readLedger } = await import("../src/ledger.mjs");
  assert.deepEqual(await findLedger(), []);
  const rich = (s) => [{ plain_text: s }];
  const row = (id, text, category) => ({ id, created_time: "2026-07-10T00:00:00.000Z", properties: { Highlight: { title: rich(text) }, Note: { rich_text: rich("n") }, Source: { url: "https://a.com/x" }, "Source Title": { rich_text: rich("A page") }, Category: { select: { name: category } }, Tags: { multi_select: [{ name: "Alpha" }] } } });
  fake.state.ledger = [row("1", "brain bias mind memory", "Article"), row("2", "second", "My own"), row("3", "  ", "Book")];
  const [{ id }] = await findLedger();
  const items = await readLedger(id);
  assert.deepEqual(await copyLedger(items), { saved: 2, skipped: 0 });
  assert.deepEqual(await copyLedger(items), { saved: 0, skipped: 2 });
  const { data } = await call("GET", "/api/items");
  const [a, b] = ["ledger:1", "ledger:2"].map((ext) => data.items.find((i) => i.ext === ext));
  assert.deepEqual([a.category, a.tags, a.note, a.url, a.source, a.saved], ["Psychology", ["alpha", "article"], "n", "https://a.com/x", "A page", "2026-07-10T00:00:00.000Z"]);
  assert.equal(b.category, "My own");
});

test("ideas: your own words are kept whole, and library items can be marked as stolen", async () => {
  const own = await call("POST", "/api/capture", { text: "A quiet gym for people who hate gyms, see https://a.com/gym", idea: "Mine" });
  await settle();
  const other = await call("POST", "/api/capture", { text: "someone else's model", url: "https://127.0.0.1/model" });
  await settle();
  const marked = await call("PATCH", `/api/items/${other.data.item.id}`, { idea: "Stolen" });
  assert.equal(marked.data.item.idea, "Stolen");
  assert.equal((await call("PATCH", `/api/items/${other.data.item.id}`, { idea: "" })).data.item.idea, "");
  assert.equal((await call("PATCH", `/api/items/${other.data.item.id}`, { idea: "x" })).status, 400);
  const it = (await call("GET", "/api/items")).data.items.find((i) => i.id === own.data.item.id);
  assert.deepEqual([it.type, it.idea, it.text, it.url, it.source], ["Idea", "Mine", "A quiet gym for people who hate gyms, see https://a.com/gym", "", ""]);
});

test("a long idea gets a short title, cut between words until Claude names it", async () => {
  const own = await call("POST", "/api/capture", { text: "Rent out the quiet hours of restaurant kitchens to people who are starting a food business and need somewhere\n\nMore detail.", idea: "Mine" });
  await settle();
  assert.equal(own.data.item.title, "Rent out the quiet hours of restaurant kitchens to people who are starting a food…");

  let asked;
  const claude = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    asked = JSON.parse(body);
    const entries = [{ n: 1, category: "Business", tags: ["food"], title: "Rent out idle kitchens" }, { n: 2, category: "Life", tags: [], title: "Not wanted" }];
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify({ entries }) }] }));
  }).listen(0, "127.0.0.1");
  await new Promise((r) => claude.once("listening", r));
  Object.assign(process.env, { ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${claude.address().port}` });
  try {
    const got = await categorize([{ type: "Idea", title: "Rent out", text: "Kitchens" }, { type: "Page", title: "A page" }], ["Business", "Life"]);
    assert.deepEqual(got.map((g) => g.title), ["Rent out idle kitchens", ""]);
    const fields = () => asked.output_config.format.schema.properties.entries.items.required;
    assert.ok(fields().includes("title"));
    await categorize([{ type: "Page", title: "A page" }], ["Business"]);
    assert.ok(!fields().includes("title"));
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_BASE_URL;
    claude.close();
  }
});

test("a word is saved with its sentence, once, and its uses are counted", async () => {
  const a = await call("POST", "/api/capture", { word: " “Lucid,” ", text: "A lucid\n memo.", url: "https://a.com/x?utm_source=z", from: "Chrome" });
  await settle();
  const { item } = a.data;
  assert.deepEqual([a.status, item.type, item.title, item.text, item.url, item.source, item.uses, item.meaning], [201, "Word", "Lucid", "A lucid memo.", "https://a.com/x", "a.com", 0, ""]);
  const again = await call("POST", "/api/capture", { word: "Lucid", text: "Be lucid." });
  assert.deepEqual([again.data.existing, again.data.item.id, again.data.item.text], [true, item.id, "A lucid memo.\n\nBe lucid."]);
  assert.equal((await call("PATCH", `/api/items/${item.id}`, { uses: 3, meaning: "clear" })).data.item.uses, 3);
  for (const uses of [-1, "3", 1.5, null]) assert.equal((await call("PATCH", `/api/items/${item.id}`, { uses })).status, 400);
  assert.equal((await call("POST", "/api/capture", { word: "..." })).status, 400);
  // Without Claude the word is still kept and practice still works.
  assert.equal((await call("POST", `/api/items/${item.id}/define`, {})).status, 503);
  assert.deepEqual((await call("POST", "/api/lexicon/check", { word: "lucid", sentence: "A lucid plan." })).data, { result: null });
  // One word shared from a book is a word. A sentence is still a highlight.
  const book = await call("POST", "/api/capture", { shared: "“palimpsest”\n\nExcerpt From\nSome Book\nJane Doe\nhttps://books.apple.com/book/1", from: "iPhone" });
  assert.deepEqual([book.data.item.type, book.data.item.title, book.data.item.source, book.data.item.author], ["Word", "palimpsest", "Some Book", "Jane Doe"]);
  assert.equal((await call("POST", "/api/capture", { shared: "“Pay yourself first.”\n\nExcerpt From\nSome Book\nJane Doe" })).data.item.type, "Highlight");
  await settle();
});

test("a word's entry must use the word, and is asked for once more if it doesn't", async () => {
  const { define } = await import("../src/lexicon.mjs");
  const examples = ["They hid the fees.", "They obfuscated the fees.", "They hid the fees.", "They hid the fees."];
  let asked = 0;
  const claude = createServer(async (req, res) => {
    for await (const _ of req);
    const entry = { word: "obfuscate", meaning: "To make unclear.", instead: "hide", goes: "the facts", example: examples[asked++] };
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify(entry) }] }));
  }).listen(0, "127.0.0.1");
  await new Promise((r) => claude.once("listening", r));
  Object.assign(process.env, { ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${claude.address().port}` });
  try {
    assert.equal((await define({ word: "obfuscated" })).example, "They obfuscated the fees.");
    assert.equal(asked, 2);
    assert.deepEqual(await define({ word: "obfuscated" }), { word: "obfuscate", meaning: "To make unclear.", instead: "hide", goes: "the facts", example: "" });
    assert.equal(asked, 4);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_BASE_URL;
    claude.close();
  }
});

test("lexicon: words are found in their usual forms, and come back when due", async () => {
  const { contains, context, pickToday, read, sentenceOf, TARGET } = await import("../public/lexicon.js");
  for (const [text, word] of [["he spoke lucidly", "lucid"], ["she equivocated", "equivocate"], ["the salient-point", "salient"], ["a naïve plan", "naïve"], ["That is par  excellence", "par excellence"], ["prettier", "pretty"], ["The question is not whether we grow but how.", "the question is not X but Y"], ["Don’t mince words", "don't mince"]]) assert.ok(contains(text, word), text);
  for (const [text, word] of [["the university", "universe"], ["translucid", "lucid"], ["planet", "plan"], ["cliché", "clich"]]) assert.ok(!contains(text, word), text);
  assert.equal(sentenceOf("One. A lucid memo! Two.", "lucid"), "A lucid memo!");
  assert.equal(sentenceOf("the the cat. A cat sat.", "sat"), "A cat sat.");
  assert.equal(context({ title: "lucid", text: "A lucid one.\n\nNo match.", example: "Lucid two.", uses: 1 }), "Lucid two.");
  const now = Date.parse("2026-12-28T12:00:00Z"), ago = (d) => new Date(now - d * 86400000).toISOString();
  const w = (id, uses, days, saved = 9) => ({ id, uses, reviewed: days === null ? "" : ago(days), saved: ago(saved) });
  assert.deepEqual(pickToday([w("late", 1, 9), w("due", 3, 2), w("third", 1, 1), w("new", 0, null), w("done", TARGET, 90), w("today", 2, 0), w("resting", 21, 3)], 3, now), ["late", "due", "new"]);
  assert.deepEqual(pickToday([w("a", 0, null, 1), w("b", 0, null, 5)], 3, now), ["b", "a"]);
  assert.deepEqual(pickToday([w("next day", 1, 0.7)], 3, Date.parse("2026-12-29T08:00:00Z")), ["next day"]);
  const lucid = { title: "lucid", instead: "clear, easy to follow" };
  const r = read("At the end of the day, you know, it was a lucid talk and easy to follow.", [lucid]);
  assert.deepEqual(r.parts.filter((p) => p.kind).map((p) => [p.kind, p.text]), [["dead", "At the end of the day"], ["filler", "you know"], ["own", "lucid"], ["swap", "easy to follow"]]);
  assert.equal(r.parts.map((p) => p.text).join(""), "At the end of the day, you know, it was a lucid talk and easy to follow.");
  assert.deepEqual(r.used, [lucid]);
});

test("a YouTube link is a video", () => {
  assert.equal(parseCapture({ url: "https://www.youtube.com/watch?v=abc" }).type, "Video");
  assert.equal(parseCapture({ url: "https://youtu.be/abc" }).type, "Video");
  assert.equal(parseCapture({ url: "https://www.youtube.com/@someone" }).type, "Page");
});

test("exported X and YouTube lists become library items", async () => {
  const { fromX, fromYouTube, ownWords, parseCsv } = await import("../src/csv.mjs");
  const [x] = parseCsv('\ufeffPost Link,Author,Handle,Full Text,Date,Topic,My Note\r\nhttps://twitter.com/a/status/12?s=20,"Doe, Jane",@jane,"He said ""go"".\nThen left",2026-12-19,Tech,use it\r\n').map(fromX);
  assert.deepEqual([x.url, x.author, x.title, x.saved.slice(0, 10), x.ext, x.note], ["https://x.com/a/status/12", "Doe, Jane", 'He said "go".\nThen left', "2026-12-19", "x:12", "use it"]);
  assert.deepEqual(parseCsv("url,text,category,tags\nhttps://x.com/a/status/3,Hi,Money,\"a, b\"\n").map(fromX).map((i) => [i.category, i.tags]), [["Money", ["a", "b"]]]);
  const [v, w] = parseCsv("Video link,Title,Channel,Topic,Summary,My note\nhttps://youtu.be/jNQXAC9IVRw?si=1,Me at the zoo,jawed,Other,Elephants.,\n,Lost one,Someone,,,\n").map(fromYouTube);
  assert.deepEqual([v.url, v.ext, v.title, v.text], ["https://www.youtube.com/watch?v=jNQXAC9IVRw", "yt:jNQXAC9IVRw", "Me at the zoo", "Elephants."]);
  assert.equal(ownWords("Become the long-term version https://t.co/a pic.twitter.com/b"), "Become the long-term version");
  assert.equal(ownWords("https://t.co/a https://t.co/b"), "");
  assert.ok(!w.url && !w.image && w.ext.length > 10);
});
