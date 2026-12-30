import { contains, context, pattern, pickToday, read as readBack, sentenceOf, split, TARGET, usedToday } from "/lexicon.js";
import { all, api, binned, books, drop, Gone, ideas, isBook, kv, lexicon, lib, load, put, search, SignedOut, stale, stealList, sync, todays, words } from "/store.js";

// ---------- tiny DOM helper. Text only ever goes in as text, so saved pages can't inject markup. ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false && k !== ""));
  return el;
}
const $ = (s, root = document) => root.querySelector(s);
const root = $("#app");
const state = { view: "today", q: "", category: "", type: "", limit: 60, turn: 0, skipped: new Set(), reading: null, book: "", plan: "", idea: "", open: new Set(), lex: "", shown: new Set(), tell: { turn: 0, hidden: false, text: "" } };

let toastTimer;
function toast(message, action, run) {
  const t = $("#toast");
  t.replaceChildren(message, action ? h("button", { onclick: () => (t.classList.remove("on"), run()) }, action) : "");
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), action ? 6000 : 2800);
}
async function attempt(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof SignedOut) door();
    else toast(e.message);
  }
}

// ---------- item helpers ----------
const when = (iso) => {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (d < 1) return "today";
  if (d < 2) return "yesterday";
  if (d < 30) return `${d} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};
const by = (i) => i.type === "Idea" ? "My idea" : [i.source || i.title, i.author !== i.source && i.author].filter(Boolean).join(", ");
/** A video's text is a summary someone wrote, not something to quote. */
const quote = (i) => (["Video", "Word"].includes(i.type) ? "" : i.text);
const summary = (i) => {
  const text = i.type === "Video" ? i.text : i.type === "Word" && i.meaning;
  return text && h("span", { class: "sum" }, marked(text));
};
/** Opens the source scrolled to the exact passage, in browsers that support it. */
function sourceLink(i) {
  if (i.type !== "Highlight" || !i.text || /^https:\/\/mail\./.test(i.url)) return i.url;
  const enc = (w) => encodeURIComponent(w.join(" ")).replace(/-/g, "%2D");
  const w = i.text.split("\n")[0].replace(/…/g, "").trim().split(/\s+/);
  const frag = w.length > 12 ? `${enc(w.slice(0, 5))},${enc(w.slice(-5))}` : enc(w);
  return `${i.url}${i.url.includes("#") ? "" : "#"}:~:text=${frag}`;
}
function marked(text) {
  const terms = words(state.q).map((t) => t.replace(/^#/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter((t) => t.length > 1);
  if (state.view !== "library" || !terms.length) return [text];
  return text.split(new RegExp(`(${terms.join("|")})`, "ig")).map((p, n) => (n % 2 ? h("mark", {}, p) : p));
}
const picture = (i) => i.image && h("img", { src: i.image, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: (e) => e.target.remove() });
const metaLine = (i) => h("span", { class: `meta${i.star ? " star" : ""}` }, [i.type === "Word" ? "Lexicon" : i.category || "Unsorted", ["Highlight", "Tweet", "Idea"].includes(i.type) ? by(i) : i.source, when(i.saved)].filter(Boolean).join(" · "));

const card = (i, attrs = { onclick: () => openItem(i.id) }) =>
  h(attrs.onclick ? "button" : "div", { class: "card", ...attrs }, picture(i),
    h("span", { class: "in" },
      quote(i) ? h("span", { class: "q" }, marked(i.text)) : h("span", { class: "t" }, marked(i.title)), summary(i),
      i.note && h("span", { class: "pen" }, marked(i.note)), metaLine(i)));

/** Puts something on the steal list, or takes it off, and says which it is. */
function stealToggle(id, after) {
  const label = (on) => (on ? "On your steal list" : "Add to steal list");
  const b = h("button", { class: "btn plain pick", "aria-pressed": String(lib.items.get(id).star), onclick: async () => {
    const on = !lib.items.get(id).star;
    const show = (v) => ((b.textContent = label(v)), b.setAttribute("aria-pressed", v));
    show(on);
    const saving = change(id, { star: on });
    after?.(on);
    if (!(await saving)) show(!on);
  } }, label(lib.items.get(id).star));
  return b;
}
const ideaButton = (i) => h("button", { class: "btn plain pick", "aria-pressed": String(Boolean(i.idea)), onclick: async (e) => {
  const b = e.target, now = lib.items.get(i.id).idea;
  const show = (v) => ((b.textContent = v ? "In your ideas" : "Add to ideas"), b.setAttribute("aria-pressed", String(Boolean(v))));
  const next = now ? "" : "Stolen";
  show(next);
  if (!(await change(i.id, { idea: next }))) show(now);
} }, i.idea ? "In your ideas" : "Add to ideas");
const planBox = (i, props = {}) => h("textarea", { class: "notes", placeholder: "Where it fits, what to copy, what to change", onchange: (e) => change(i.id, { note: e.target.value.trim() }, "Note saved."), ...props }, i.note);

async function change(id, patch, message) {
  const before = lib.items.get(id);
  put({ ...before, ...patch });
  let gone = false;
  const done = await attempt(async () => {
    try {
      return put((await api("PATCH", `/items/${id}`, patch)).item);
    } catch (e) {
      gone = e instanceof Gone;
      throw e;
    }
  });
  if (gone) drop(id);
  else if (!done) put(before);
  else if (message) toast(message);
  return done;
}
async function bin(i) {
  const saving = change(i.id, { status: "Binned" });
  render(true);
  if (!(await saving)) return render(true);
  toast("Moved to the bin.", "Undo", async () => (await change(i.id, { status: i.status }), render()));
}

async function keep(i) {
  const saving = change(i.id, { reviewed: new Date().toISOString() });
  render(true);
  if (!(await saving)) render(true);
}

// ---------- saving from inside the app ----------
async function steal(body) {
  const saved = await attempt(() => api("POST", "/capture", { from: /iPhone|iPad/.test(navigator.userAgent) ? "iPhone" : "Web app", ...body }));
  if (!saved) return null;
  put(saved.item);
  toast(saved.message);
  // Title, picture and category arrive a few seconds later.
  for (const s of [5, 14]) setTimeout(() => sync().then(refresh, () => {}), s * 1000);
  return saved.item;
}
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = h("canvas", { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}
function grabBar() {
  const box = h("textarea", { placeholder: "Paste a link, a line or a picture", "aria-label": "Something to save", rows: 1 });
  const go = async (later) => {
    const shared = box.value.trim();
    if (!shared) return box.focus();
    if (await steal({ shared, later })) render();
  };
  const image = async (file) => {
    const data = await shrink(file).catch(() => toast("That picture couldn't be read."));
    if (data && (await steal({ image: data, title: box.value.trim() || "Picture" }))) render();
  };
  box.addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), go()));
  box.addEventListener("paste", (e) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
    if (f) e.preventDefault(), image(f);
  });
  const pick = h("input", { type: "file", accept: "image/*", hidden: true, onchange: (e) => e.target.files[0] && image(e.target.files[0]) });
  return h("div", {}, h("div", { class: "grab" }, box, h("button", { class: "btn", onclick: () => go() }, "Save"),
    h("button", { class: "btn plain", onclick: () => go(true) }, "Read later"), h("button", { class: "btn plain", onclick: () => pick.click() }, "Picture"), pick));
}

// ---------- views ----------
const line = (i) => h("li", {}, h("button", { onclick: () => openItem(i.id) }, quote(i) ? h("span", { class: "q" }, i.text) : h("span", { class: "t" }, i.title), metaLine(i)));
/** The thing on the left, your thinking on the right. */
const planRow = (i, question, toggle) => h("article", { class: "plan" },
  h("div", {}, h("button", { class: "what", onclick: () => openItem(i.id) }, picture(i), quote(i) ? h("span", { class: "q" }, i.text) : h("span", { class: "t" }, i.title), summary(i)), h("p", { class: "meta" }, [i.category || "Unsorted", by(i)].filter(Boolean).join(" · "))),
  h("div", {}, h("label", {}, question, planBox(i)),
    h("div", { class: "row" }, i.url && h("a", { class: "btn plain", href: sourceLink(i), target: "_blank", rel: "noopener" }, "Open source"), toggle)));
/** One line that says what an idea is. A passage is filed under its book or page, so its own first words say more. */
function headline(i) {
  if (i.text && (i.type === "Highlight" || (i.type === "Tweet" && / on X$/.test(i.title)))) {
    const first = i.text.trim().split("\n")[0].match(/^.*?[.!?](?=\s|$)|^.*/)[0];
    return first.length > 110 ? `${first.slice(0, 110).replace(/\s+\S*$/, "")}…` : first.replace(/\.$/, "");
  }
  return i.title;
}
/** Web addresses inside your words become links. */
const linked = (text) => text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'’”])/).map((p, n) => (n % 2 ? h("a", { href: p, target: "_blank", rel: "noopener" }, p) : p));
/** Closed, an idea is just its title. Open, it's everything you have on it. */
function ideaRow(i) {
  const own = i.type === "Idea";
  const name = h("span", {}, headline(i));
  const rename = (e) => {
    const title = e.target.value.trim();
    if (!title) return (e.target.value = lib.items.get(i.id).title);
    name.textContent = title;
    change(i.id, { title }, "Title saved.").then((ok) => ok || (name.textContent = lib.items.get(i.id).title));
  };
  return h("details", { class: "idea", "data-id": i.id, open: state.open.has(i.id), ontoggle: (e) => state.open[e.target.open ? "add" : "delete"](i.id) },
    h("summary", {}, name),
    h("div", { class: "whole" },
      h("div", {}, picture(i), i.text && i.text !== headline(i) && h("p", { class: "words" }, linked(i.text)),
        h("p", { class: "meta" }, [i.category || "Unsorted", by(i) !== i.title && by(i), when(i.saved)].filter(Boolean).join(" · "))),
      h("div", {}, h("label", {}, "How could this work?", planBox(i, { placeholder: "Who would pay, what to test first" })),
        own && h("label", {}, "Title", h("input", { value: i.title, onchange: rename })),
        h("div", { class: "row" }, i.url && h("a", { class: "btn plain", href: sourceLink(i), target: "_blank", rel: "noopener" }, i.type === "Video" ? "Watch" : "Open source"), !own && ideaButton(i), h("button", { class: "btn plain", onclick: () => openItem(i.id) }, "Edit details")))));
}
// ---------- lexicon ----------
const isWord = (i) => i.type === "Word";
const today = () => new Date().toLocaleDateString("en-CA");
/** Today's words stay put all day on this device, so using one doesn't shuffle the rest. */
function dayWords(more = 0) {
  const words = lexicon();
  let day = {};
  try {
    day = JSON.parse(localStorage.getItem("lexicon-today")) || {};
  } catch {}
  const ids = (day.day === today() ? day.ids : []).filter((id) => words.some((w) => w.id === id));
  const want = Math.max(3 - ids.length, more);
  if (want > 0) ids.push(...pickToday(words.filter((w) => !ids.includes(w.id)), want));
  localStorage.setItem("lexicon-today", JSON.stringify({ day: today(), ids }));
  return ids.map((id) => lib.items.get(id));
}
const climbed = (w) => ((w.uses || 0) >= TARGET ? "surface" : w.uses ? `${w.uses} of ${TARGET}` : "new");
async function useWord(w, extra = {}) {
  const uses = (lib.items.get(w.id).uses || 0) + 1;
  const done = await change(w.id, { uses, reviewed: new Date().toISOString(), ...extra }, uses === TARGET && `“${w.title}” has reached your surface lexicon.`);
  const count = document.getElementById(`w-${w.id}`)?.querySelector("small");
  if (count) count.textContent = climbed(lib.items.get(w.id));
  return done;
}
const inContext = (text, word, hide) => split(text, pattern(word)).map((p, n) => (n % 2 ? h("mark", { class: hide && "gap" }, hide ? "\u2003\u2003\u2003\u2003" : p) : p));
const progress = (w) => h("span", { class: "climb" }, h("progress", { max: TARGET, value: Math.min(w.uses || 0, TARGET), "aria-label": "Times used" }), `${w.uses || 0} of ${TARGET}`);
const wordFacts = (w) => [w.instead && h("p", { class: "fact" }, h("b", {}, "Instead of "), w.instead), w.goes && h("p", { class: "fact" }, h("b", {}, "Goes with "), w.goes)];
const waiting = (w) => lib.ai && !w.meaning && Date.now() - Date.parse(w.saved) < 30_000;

/** One of today's words. First you try to find it yourself, then you put it in a sentence of your own. */
function wordCard(w, remark) {
  const said = usedToday(w), shown = context(w);
  const redraw = (note) => el.replaceWith(wordCard(lib.items.get(w.id), note));
  let el;
  if (w.uses && !said && !state.shown.has(w.id) && (shown || w.meaning)) {
    return (el = h("article", { class: "word" }, h("p", { class: "quiet" }, "Pause. Which word fits?"), shown && h("p", { class: "words" }, inContext(shown, w.title, true)), w.meaning && h("p", {}, w.meaning),
      h("button", { class: "btn plain", onclick: () => (state.shown.add(w.id), redraw()) }, "Show the word")));
  }
  const box = h("textarea", { class: "notes draft", rows: 2, placeholder: "A sentence you'd really say", "aria-label": `Your sentence with ${w.title}` });
  const save = async () => {
    const sentence = box.value.replace(/\s+/g, " ").trim();
    if (!sentence) return box.focus();
    if (!/\s/.test(w.title) && !contains(sentence, w.title)) return toast(`Use “${w.title}” in your sentence.`);
    const note = [lib.items.get(w.id).note, sentence].filter(Boolean).join("\n");
    if (!(await useWord(w, { note }))) return;
    redraw(h("p", { class: "quiet" }, "Saved. Reading your sentence…"));
    const { result } = (await api("POST", "/lexicon/check", { word: w.title, meaning: w.meaning, sentence }).catch(() => null)) || {};
    const fix = result && !result.natural && result.better;
    const verdict = !result ? h("p", { class: "quiet" }, "Saved.") : result.natural ? h("p", { class: "tip" }, "Reads naturally.") : h("div", { class: "tip" }, h("p", {}, result.tip), fix && h("p", { class: "words" }, fix),
      fix && h("button", { class: "btn plain", onclick: async (e) => {
        const now = lib.items.get(w.id).note.split("\n");
        now[now.lastIndexOf(sentence)] = fix;
        if (await change(w.id, { note: now.join("\n") }, "Sentence updated.")) e.target.remove();
      } }, "Keep this version"));
    const live = [...document.querySelectorAll(".word")].find((x) => x.dataset.id === w.id);
    live?.replaceWith(wordCard(lib.items.get(w.id), verdict));
  };
  box.addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), save()));
  return (el = h("article", { class: "word", "data-id": w.id }, h("div", { class: "bar" }, h("h3", {}, w.title), progress(w)),
    w.meaning ? h("p", {}, w.meaning) : waiting(w) && h("p", { class: "quiet" }, "Looking up the meaning…"), shown && h("p", { class: "words" }, inContext(shown, w.title)), wordFacts(w), remark, box,
    h("div", { class: "row" }, h("button", { class: "btn", onclick: save }, "Save sentence"), h("button", { class: "btn plain", onclick: async () => (await useWord(w)) && redraw(h("p", { class: "tip" }, "Counted.")) }, said ? "Said it again" : "I said it aloud"))));
}

/** Read something, hide it, say it back. Then see which words did the work. */
function sayBack() {
  const pool = all().filter((i) => ["Highlight", "Tweet"].includes(i.type) && i.text.length > 140 && i.text.length < 700);
  const [i] = todays(1, `say${state.tell.turn}`, pool);
  const box = h("textarea", { class: "notes", placeholder: "Say it in your own words. On a phone, tap the microphone on the keyboard and talk.", "aria-label": "Say it in your own words", oninput: (e) => (state.tell.text = e.target.value) }, state.tell.text);
  const out = h("div", { class: "heard" });
  const check = () => {
    if (!box.value.trim()) return box.focus();
    const r = readBack(box.value, lexicon());
    const n = (k, one, many) => r.count(k) > 0 && `${r.count(k)} ${r.count(k) === 1 ? one : many}`;
    out.replaceChildren(...[h("p", { class: "words" }, r.parts.map((p) => (p.kind ? h("span", { class: `f ${p.kind}`, title: p.kind === "swap" ? `You have a better word: ${p.word.title}` : null }, p.text, p.kind === "swap" && h("b", {}, ` ${p.word.title}?`)) : p.text))),
      h("p", { class: "quiet" }, [n("own", "word from your lexicon", "words from your lexicon"), n("dead", "dead phrase", "dead phrases"), n("filler", "filler", "fillers"), n("swap", "plain word you have a better one for", "plain words you have better ones for")].filter(Boolean).join(" · ") || "No dead phrases or fillers, and none of your lexicon words yet."),
      r.count("dead") > 0 && h("a", { class: "quiet", href: "https://docs.google.com/document/d/1beuA9QvZlgVksAGxpy4a6_4Xg-fAuaxewEhLVaXs3YE", target: "_blank", rel: "noopener" }, "Why drop dead phrases? Joseph Tsar's index"),
      r.used.length > 0 && h("button", { class: "btn plain", onclick: async (e) => {
        e.target.disabled = true;
        for (const w of r.used) if (!(await useWord(w))) return (e.target.disabled = false);
        e.target.textContent = "Counted";
      } }, `Count ${r.used.map((w) => w.title).join(", ")} as used`)].filter(Boolean));
  };
  const hidden = state.tell.hidden;
  const flip = (v) => ((state.tell.hidden = v), node.replaceWith((node = sayBack())), v && $(".say textarea")?.focus());
  let node = h("div", { class: "say" }, h("div", {}, !i ? h("p", { class: "quiet" }, "Save a few highlights and one shows up here to retell.") : hidden ? h("p", { class: "quiet" }, "Hidden. Make its point from memory.") : [h("p", { class: "words" }, i.text), h("p", { class: "meta" }, by(i))],
    i && h("div", { class: "row" }, h("button", { class: "btn plain", onclick: () => flip(!hidden) }, hidden ? "Show it" : "Hide it and say it back"), h("button", { class: "btn plain", onclick: () => (Object.assign(state.tell, { turn: state.tell.turn + 1, text: "" }), flip(false)) }, "Another one"))),
    h("div", {}, box, h("div", { class: "row" }, h("button", { class: "btn", onclick: check }, "Check my words")), out));
  return node;
}

/** Closed, just the word. Open, everything that helps you use it, including where else you've already read it. */
function wordRow(w) {
  const body = h("div", { class: "whole" });
  const fill = () => {
    const i = lib.items.get(w.id);
    const field = (label, k, hint) => h("label", {}, label, h("input", { value: i[k] || "", placeholder: hint, onchange: (e) => change(i.id, { [k]: e.target.value.trim() }, "Saved.") }));
    const met = all().filter((x) => !isWord(x) && x.text && contains(x.text, i.title)).slice(0, 4);
    const count = progress(i);
    body.replaceChildren(
      h("div", { "data-id": i.id }, i.meaning && h("p", {}, i.meaning), wordFacts(i), i.text && h("div", { class: "words" }, i.text.split(/\n\n+/).map((s) => h("p", {}, inContext(s, i.title)))),
        i.example && h("p", { class: "fact" }, h("b", {}, "For example "), i.example), h("p", { class: "meta" }, [by(i) !== i.title && by(i), `added ${when(i.saved)}`].filter(Boolean).join(" · ")),
        met.length > 0 && h("div", { class: "met" }, h("h3", {}, "Also in your library"), h("ul", { class: "lines" }, met.map((x) => h("li", {}, h("button", { onclick: () => openItem(x.id) }, h("span", { class: "q" }, inContext(sentenceOf(x.text, x.text.match(pattern(i.title, "iu"))[0]) || x.text, i.title)), h("span", { class: "meta" }, by(x)))))))),
      h("div", {}, h("label", {}, "Your sentences", planBox(i, { placeholder: "One on each line" })), field("Meaning", "meaning", "In your own words"), field("Instead of", "instead", "The plainer or worn-out words it beats"), field("Goes with", "goes", "Words it sits next to"),
        h("div", { class: "row" }, h("button", { class: "btn plain", onclick: async () => (await useWord(i)) && fill() }, "I used it"),
          !i.meaning && lib.ai && h("button", { class: "btn plain", onclick: async (e) => {
            e.target.disabled = true;
            const got = await attempt(() => api("POST", `/items/${i.id}/define`, {}));
            if (got) put(got.item), name.textContent = got.item.title, fill();
            else e.target.disabled = false;
          } }, "Find the meaning"),
          i.url && h("a", { class: "btn plain", href: i.url, target: "_blank", rel: "noopener" }, "Open source"), h("button", { class: "btn danger", onclick: () => bin(lib.items.get(i.id)) }, "Bin")), count));
  };
  const name = h("span", {}, w.title);
  const open = state.open.has(w.id);
  if (open) fill();
  return h("details", { class: "idea", id: `w-${w.id}`, open, ontoggle: (e) => {
    state.open[e.target.open ? "add" : "delete"](w.id);
    if (e.target.open && !body.childElementCount) fill();
  } }, h("summary", {}, name, h("small", {}, climbed(w))), body);
}
function openWord(id) {
  $("dialog")?.close();
  state.open.add(id);
  state.lex = "";
  go("lexicon");
  document.getElementById(`w-${id}`)?.scrollIntoView({ block: "center" });
}

const section = (title, ...kids) => h("section", { class: "section" }, h("h2", {}, title), ...kids);

const views = {
  today() {
    const items = all();
    if (!items.length) return [grabBar(), h("div", { class: "empty" }, h("h2", {}, "Your swipe file is empty"), h("p", {}, "Paste a link above to save your first thing, or set up the ways in: Chrome, your iPhone and Apple Books."), h("button", { class: "btn", onclick: () => go("setup") }, "Set up your devices"))];
    const [top, ...more] = todays(5, state.turn, items.filter(quote));
    const picks = todays(3, state.turn, stealList().filter((i) => i !== top));
    const later = items.filter((i) => i.status === "Read later");
    const others = more.filter((i) => !picks.includes(i));
    const words = lexicon().length ? dayWords() : [];
    return [grabBar(),
      top && h("section", { class: `hero${top.text.length > 280 ? " long" : ""}` },
        h("blockquote", {}, h("mark", {}, top.text)), h("p", { class: "from" }, by(top)), top.note && h("p", { class: "pen" }, top.note),
        h("div", { class: "row" }, h("button", { class: "btn", onclick: () => openItem(top.id) }, top.note ? "Open" : "Add a note"), stealToggle(top.id), h("button", { class: "btn plain", onclick: () => (state.turn++, render()) }, "Show me others"))),
      h("div", { class: "cols" },
        others.length ? section("Worth another look", h("ul", { class: "lines" }, others.map(line))) : h("div"),
        h("div", { class: "stack" }, picks.length > 0 && section("From your steal list", h("ul", { class: "lines" }, picks.map(line))),
          later.length > 0 && section("Read next", h("ul", { class: "lines" }, later.slice(0, 4).map(readLine))),
          words.length > 0 && section("Words to use today", h("ul", { class: "lines" }, words.map((w) => h("li", {}, h("button", { onclick: () => go("lexicon") }, h("span", { class: "t" }, w.title), h("span", { class: "meta" }, w.meaning || ""))))))),),
      section("Just saved", h("div", { class: "wall" }, items.slice(0, 9).map((i) => card(i))))];
  },

  steal() {
    const list = stealList();
    if (!list.length) return [h("div", { class: "empty" }, h("h2", {}, "Your steal list is empty"), h("p", {}, "This is for the few things you mean to use. Open anything in your library, choose “Add to steal list”, and write down how you'll steal it."), h("button", { class: "btn", onclick: () => go("library") }, "Pick from your library"))];
    const kinds = { "": list, todo: list.filter((i) => !i.note), done: list.filter((i) => i.note) };
    const chip = (v, label) => h("button", { "aria-pressed": String(state.plan === v), onclick: () => ((state.plan = v), render()) }, label, h("span", { class: "n" }, kinds[v].length));
    const shown = kinds[state.plan];
    return [h("div", { class: "bar head" }, h("h1", {}, "Steal list"), h("button", { class: "btn plain", disabled: !shown.length, onclick: () => copy(shown.map((i) => markdown(lib.items.get(i.id))).join("\n\n"), `Copied ${shown.length} with your notes.`) }, "Copy with notes")),
      h("div", { class: "chips" }, chip("", "All"), chip("todo", "Needs a plan"), chip("done", "Has a plan")),
      shown.length ? h("div", { class: "plans" }, shown.map((i) => planRow(i, "How will you steal it?", stealToggle(i.id))))
        : h("div", { class: "empty" }, h("h2", {}, state.plan === "todo" ? "Everything here has a plan" : "No plans yet"), h("p", {}, state.plan === "todo" ? "Time to go and use one." : "Write how you'll use something and it shows up here."))];
  },

  ideas() {
    const list = ideas();
    const box = h("textarea", { rows: 1, placeholder: "Write down a business idea", "aria-label": "Your business idea" });
    const add = async () => {
      const text = box.value.trim();
      if (!text) return box.focus();
      if (await steal({ text, idea: "Mine" })) box.value = "", render(true);
    };
    box.addEventListener("keydown", (e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && add());
    const top = [h("div", { class: "bar head" }, h("h1", {}, "Ideas"), list.length > 0 && h("button", { class: "btn plain", onclick: () => copy(shown.map((i) => markdown(lib.items.get(i.id))).join("\n\n"), `Copied ${shown.length} with your notes.`) }, "Copy with notes")),
      h("div", { class: "grab" }, box, h("button", { class: "btn", onclick: add }, "Add idea"))];
    const chip = (v, label) => h("button", { "aria-pressed": String(state.idea === v), onclick: () => ((state.idea = v), render()) }, label, h("span", { class: "n" }, list.filter((i) => !v || i.idea === v).length));
    const shown = list.filter((i) => !state.idea || i.idea === state.idea);
    if (!list.length) return [...top, h("div", { class: "empty" }, h("h2", {}, "No ideas yet"), h("p", {}, "Write your own above. To borrow someone else's, open it in your library and choose “Add to ideas”."))];
    return [...top, h("div", { class: "chips" }, chip("", "All"), chip("Mine", "Mine"), chip("Stolen", "Stolen")),
      shown.length ? h("div", { class: "ideas" }, shown.map(ideaRow))
        : h("div", { class: "empty" }, h("h2", {}, state.idea === "Mine" ? "None of your own yet" : "Nothing stolen yet"))];
  },

  lexicon() {
    const list = lexicon();
    const word = h("input", { class: "draft", placeholder: "A word or phrase", "aria-label": "A word or phrase", autocapitalize: "none" });
    const where = h("input", { class: "draft", placeholder: "The sentence you met it in (optional)", "aria-label": "The sentence you met it in" });
    const add = async (e) => {
      e.preventDefault();
      if (!word.value.trim()) return word.focus();
      if (await steal({ word: word.value, text: where.value })) render(true), $(".adding input")?.focus();
    };
    const top = [h("div", { class: "bar head" }, h("h1", {}, "Lexicon"), list.length > 0 && h("p", { class: "quiet" }, `${list.filter((w) => (w.uses || 0) >= TARGET).length} on the surface, ${list.filter((w) => (w.uses || 0) < TARGET).length} on the way up`)),
      h("form", { class: "grab adding", onsubmit: add }, word, where, h("button", { class: "btn" }, "Add word"))];
    const back = section("Say it back", sayBack());
    if (!list.length) return [...top, h("div", { class: "empty" }, h("h2", {}, "No words yet"), h("p", {}, `Add a word you'd like to use, or select one in any highlight here and choose “Add to lexicon”. Each day three words come back for you to use. After about ${TARGET} uses a word should come to you without looking for it.`)), back];
    const kinds = { "": list, new: list.filter((w) => !w.uses), going: list.filter((w) => w.uses > 0 && w.uses < TARGET), surface: list.filter((w) => w.uses >= TARGET) };
    const chip = (v, label) => h("button", { "aria-pressed": String(state.lex === v), onclick: () => ((state.lex = v), render(true)) }, label, h("span", { class: "n" }, kinds[v].length));
    const cards = dayWords();
    const more = pickToday(list.filter((w) => !cards.includes(w))).length > 0;
    return [...top, h("section", { class: "section" }, h("h2", {}, "Use these today"),
      cards.length ? h("div", { class: "words-today" }, cards.map((w) => wordCard(w))) : h("p", { class: "quiet pad" }, "Nothing is due today. Your words come back as they need another use."),
      more && h("button", { class: "btn plain", onclick: () => (dayWords(3), render(true)) }, "Give me more")),
      back, section("All your words", h("div", { class: "chips pad" }, chip("", "All"), chip("new", "Not used yet"), chip("going", "On the way up"), chip("surface", "On the surface")),
        kinds[state.lex].length ? h("div", { class: "ideas" }, kinds[state.lex].map(wordRow)) : h("p", { class: "quiet" }, "None here yet."))];
  },

  books() {
    const shelf = books();
    if (!shelf.length) return [h("div", { class: "empty" }, h("h2", {}, "No books yet"), h("p", {}, "Bring in your Apple Books highlights from Set up, and every book gets its own page here."), h("button", { class: "btn", onclick: () => go("setup") }, "Set up"))];
    return [h("div", { class: "bar head" }, h("h1", {}, "Books"), h("p", { class: "quiet" }, `${shelf.reduce((n, b) => n + b.items.length, 0)} highlights in ${shelf.length} ${shelf.length === 1 ? "book" : "books"}`)),
      h("div", { class: "shelf" }, shelf.map((b) => {
        const picked = b.items.filter((i) => i.star).length;
        return h("button", { class: "book", onclick: () => openBook(b.title) }, h("span", { class: "t" }, b.title), h("span", { class: "by" }, b.author),
          h("span", { class: "meta" }, [`${b.items.length} ${b.items.length === 1 ? "highlight" : "highlights"}`, picked && `${picked} on your steal list`, `last ${when(b.items[0].saved)}`].filter(Boolean).join(" · ")));
      }))];
  },

  book() {
    const b = books().find((x) => x.title === state.book);
    if (!b) return go("books");
    // Oldest first, which is close to the order you read it in.
    const items = [...b.items].reverse();
    return [h("div", { class: "reader book-page" }, h("div", { class: "row" }, h("button", { class: "btn plain", onclick: () => go("books") }, "All books"), h("button", { class: "btn plain", onclick: () => copy([`# ${b.title}`, ...items.map(markdown)].join("\n\n"), `Copied ${items.length} as Markdown.`) }, "Copy all")),
      h("h1", {}, b.title), h("p", { class: "quiet" }, [b.author, `${items.length} ${items.length === 1 ? "highlight" : "highlights"}`].filter(Boolean).join(" · ")),
      items.map((i) => h("article", { class: "passage", "data-id": i.id }, h("p", { class: "q" }, i.text), i.note && h("p", { class: "pen" }, i.note), h("div", { class: "row" }, stealToggle(i.id), h("button", { class: "btn plain", onclick: () => openItem(i.id) }, i.note ? "Edit note" : "Add a note")))))];
  },

  library() {
    const items = all();
    const count = (f) => items.filter(f).length;
    const cats = [...new Set([...lib.categories, ...items.map((i) => i.category)])].filter((c) => c && count((i) => i.category === c));
    const chip = (label, value, n) => h("button", { "aria-pressed": String(state.category === value), onclick: () => (Object.assign(state, { category: value, limit: 60 }), render()) }, label, h("span", { class: "n" }, n));
    const shown = search(items.filter((i) => (!state.category || (state.category === "?" ? !i.category && !isWord(i) : i.category === state.category)) && (!state.type || i.type === state.type)), state.q);
    const unsorted = count((i) => !i.category && !isWord(i));
    const pick = h("select", { "aria-label": "Kind", onchange: (e) => ((state.type = e.target.value), render()) },
      [["", "Everything"], ["Highlight", "Highlights"], ["Page", "Pages"], ["Tweet", "X posts"], ["Video", "Videos"], ["Idea", "My ideas"], ["Word", "Words"], ["Image", "Pictures"]].map(([v, l]) => h("option", { value: v, selected: v === state.type }, l)));
    return [h("div", { class: "chips" }, chip("All", "", items.length), cats.map((c) => chip(c, c, count((i) => i.category === c))), unsorted > 0 && chip("Unsorted", "?", unsorted)),
      h("div", { class: "bar" }, h("p", { class: "quiet" }, `${shown.length} ${shown.length === 1 ? "thing" : "things"}${state.q ? ` for “${state.q}”` : ""}`),
        h("div", { class: "row" }, pick, stale().length + binned().length > 0 && h("button", { class: "btn plain", onclick: () => go("clear") }, `Clear out (${stale().length})`), h("button", { class: "btn plain", disabled: !shown.length, onclick: () => copy(shown.map(markdown).join("\n\n"), `Copied ${shown.length} as Markdown.`) }, "Copy these"))),
      shown.length ? h("div", { class: "wall" }, shown.slice(0, state.limit).map((i) => card(i))) : h("div", { class: "empty" }, h("h2", {}, "Nothing matches"), h("p", {}, "Try fewer words, or a different category.")),
      shown.length > state.limit && h("button", { class: "btn plain", onclick: () => ((state.limit += 60), render(true)) }, "Show more")];
  },

  later() {
    const items = all().filter((i) => i.status === "Read later");
    if (!items.length) return [h("div", { class: "empty" }, h("h2", {}, "Nothing waiting"), h("p", {}, "Choose “Read later” when you save something and it lands here, with the article text ready to read and highlight."))];
    return [h("h1", { class: "title" }, "Read later"), h("ul", { class: "lines steps" }, items.map(readLine))];
  },

  clear() {
    const queue = stale().filter((i) => !state.skipped.has(i.id));
    const old = binned();
    const i = queue[0];
    return [h("div", { class: "judge" }, h("h1", { class: "title" }, "Clear out"),
      i ? [h("p", { class: "quiet" }, `${queue.length} old ${queue.length === 1 ? "thing has" : "things have"} no note and aren't on your steal list. Still worth keeping?`), card(i),
          h("div", { class: "row" }, h("button", { class: "btn plain", onclick: () => (state.skipped.add(i.id), bin(i)) }, "Bin it"),
            h("button", { class: "btn", onclick: () => keep(i) }, "Keep it"))]
        : h("div", { class: "empty" }, h("h2", {}, "All clear"), h("p", {}, "Things show up here once they're two months old, with no note and not on your steal list.")),
      old.length > 0 && h("div", { class: "section steps" }, h("br"), h("h2", {}, `Bin (${old.length})`), h("ul", { class: "lines" }, old.slice(0, 50).map(line)), h("br"),
        h("button", { class: "btn danger", onclick: () => emptyBin(old) }, "Empty the bin")))];
  },

  setup() {
    const here = location.origin;
    return [h("div", { class: "steps" }, h("h1", { class: "title" }, "Set up"),
      h("section", {}, h("h2", {}, "Chrome on your Mac"), h("ol", {}, h("li", {}, "Open chrome://extensions and turn on Developer mode."), h("li", {}, "Choose Load unpacked and pick the “extension” folder of this project."), h("li", {}, `Enter ${here} and your library key.`)), h("p", { class: "quiet" }, "Then select any words and press ⌥⇧S, or click the marker icon.")),
      h("section", {}, h("h2", {}, "iPhone, and other Mac apps"), h("ol", {}, h("li", {}, "Download the shortcut below and open it."), h("li", {}, `When it asks, enter ${here} and your library key.`), h("li", {}, "In any app, tap Share, then Swipe File.")), h("a", { class: "btn", href: "/Swipe%20File.shortcut", download: "Swipe File.shortcut" }, "Get the shortcut"),
        h("p", { class: "quiet" }, h("br"), "To put this app on your Home Screen: open it in Safari, tap Share, then Add to Home Screen.")),
      h("section", {}, h("h2", {}, "Apple Books highlights"), h("p", {}, "On your Mac, run “npm run books” in the project folder. It brings in every highlight, including ones made on your iPhone, and skips any it already has.")),
      h("section", {}, h("h2", {}, "Your library"), h("p", { class: "quiet" }, `${lib.items.size} things, stored in your Notion. New things are filed by ${lib.ai ? "Claude" : "keywords"}, and your corrections are remembered per source.`), h("br"),
        h("div", { class: "row" }, h("button", { class: "btn plain", onclick: (e) => refreshAll(e.target) }, "Refresh everything"), h("button", { class: "btn plain", onclick: exportAll }, "Export"), h("button", { class: "btn plain", onclick: signOut }, "Sign out"))))];
  },

  reader() {
    const i = lib.items.get(state.reading);
    if (!i) return go("later");
    const text = h("div", { class: "text" }, h("p", { class: "quiet" }, "Opening…"));
    showText(i, text);
    return [h("article", { class: "reader", "data-id": i.id }, h("div", { class: "row" }, h("button", { class: "btn plain", onclick: () => history.back() }, "Back"), h("a", { class: "btn plain", href: i.url, target: "_blank", rel: "noopener" }, "Original"),
      i.status === "Read later" && h("button", { class: "btn", onclick: async () => (await change(i.id, { status: "Kept" }, "Done. It's in your library."), go("later")) }, "Finished")),
      h("h1", {}, i.title), h("p", { class: "quiet" }, by(i)), text)];
  },
};
const readLine = (i) => h("li", {}, h("button", { onclick: () => read(i.id) }, h("span", { class: "t" }, i.title), metaLine(i)));

// ---------- reader ----------
const read = (id) => ((state.reading = id), go("reader"));
const openBook = (title) => ((state.book = title), go("book"));
async function showText(i, box) {
  let content = await kv.get(`text:${i.id}`);
  if (!content?.length) {
    content = (await attempt(() => api("GET", `/items/${i.id}/content`)))?.content;
    if (content?.length) kv.set(`text:${i.id}`, content);
  }
  if (!content?.length) return box.replaceChildren(h("p", {}, "The text of this page couldn't be saved. Open the original to read it."));
  const mine = all().filter((x) => x.type === "Highlight" && x.url === i.url).map((x) => x.text);
  const TAG = { h: "h2", q: "blockquote", li: "p", p: "p" };
  box.replaceChildren(...content.map(({ t, s }) => {
    const hit = mine.find((m) => s.includes(m));
    const at = hit ? s.indexOf(hit) : -1;
    return h(TAG[t] || "p", { class: t === "li" && "li" }, hit ? [s.slice(0, at), h("mark", {}, hit), s.slice(at + hit.length)] : s);
  }));
}
const saveWords = h("button", { class: "btn", onclick: async () => {
  const text = getSelection().toString().trim();
  const i = lib.items.get(state.reading);
  if (!text || !i) return;
  getSelection().removeAllRanges();
  const saved = await steal({ text, url: i.url, title: i.title, source: i.source, author: i.author, category: i.category });
  if (saved) render(true), openItem(saved.id);
} }, "Save this");
/** A word picked out of anything you're reading goes to the lexicon with the sentence around it. */
const saveWord = h("button", { class: "btn", onclick: async () => {
  const s = getSelection();
  const word = s.toString().trim();
  const at = s.anchorNode?.parentElement;
  const i = lib.items.get(at?.closest("[data-id]")?.dataset.id);
  if (!word || !i) return;
  const text = sentenceOf(at.closest(".text > *, .words, .q, blockquote")?.textContent || "", word);
  s.removeAllRanges();
  await steal({ word, text, url: i.url, source: i.source || i.title, author: i.author });
} }, "Add to lexicon");
const lift = h("div", { id: "lift", hidden: true, onpointerdown: (e) => e.preventDefault() }, saveWords, saveWord);
document.addEventListener("selectionchange", () => {
  const s = getSelection();
  const text = s.toString().trim();
  const at = s.anchorNode?.parentElement;
  saveWords.hidden = !(state.view === "reader" && !$("dialog") && text.length > 2 && at?.closest(".text"));
  saveWord.hidden = !(text.length > 2 && text.split(/\s+/).length < 6 && at?.closest("[data-id]") && at.closest(".text, .words, .q, blockquote"));
  lift.hidden = saveWords.hidden && saveWord.hidden;
  // An open sheet covers the rest of the page, so the button has to sit inside it.
  if (!lift.hidden) ($("dialog") || root).append(lift);
});

// ---------- item sheet ----------
function openItem(id) {
  const i = lib.items.get(id);
  if (!i) return;
  if (isWord(i) && i.status !== "Binned") return openWord(id);
  const status = h("span", { class: "quiet" });
  const save = async (patch) => {
    status.textContent = "Saving…";
    status.textContent = (await change(id, patch)) ? "Saved" : "Not saved";
  };
  const cats = [...new Set([...lib.categories, i.category])].filter(Boolean);
  const category = h("select", { onchange: async (e) => {
    let v = e.target.value;
    if (v === "+") {
      v = (prompt("Name the new category") || "").replace(/,/g, " ").trim();
      if (!v) return (e.target.value = lib.items.get(id).category);
      if (!lib.categories.includes(v)) lib.categories.push(v);
      e.target.prepend(h("option", { value: v }, v));
      e.target.value = v;
    }
    save({ category: v });
  } }, h("option", { value: "" }, "Unsorted"), cats.map((c) => h("option", { value: c, selected: c === i.category }, c)), h("option", { value: "+" }, "New category…"));
  const plan = planBox(i, { onchange: (e) => save({ note: e.target.value.trim() }) });
  // Picking something is the moment to say why, so go straight to the note.
  const star = stealToggle(id, (on) => on && !plan.value && plan.focus());
  const isBinned = i.status === "Binned";
  const d = h("dialog", { "aria-label": i.title, "data-id": id, onclick: (e) => e.target === d && d.close(), onclose: () => (d.remove(), render(true)) }, h("div", { class: "sheet" },
    h("div", { class: "head" }, status, h("button", { class: "btn plain", onclick: () => d.close() }, "Close")),
    picture(i), quote(i) ? h("blockquote", {}, i.text) : h("h2", {}, i.title), summary(i),
    h("p", { class: "quiet" }, [quote(i) && i.title !== i.source && !i.text.startsWith(i.title) && i.title, by(i) !== i.title && by(i), `saved ${when(i.saved)}${i.from ? ` from ${i.from}` : ""}`].filter(Boolean).join(" · ")),
    h("label", {}, i.type === "Idea" ? "How could this work?" : isWord(i) ? "Your sentences" : "How will you steal it?", plan),
    h("div", { class: "two" }, h("label", {}, "Category", category), h("label", {}, "Tags", h("input", { value: i.tags.join(", "), placeholder: "layout, pricing", onchange: (e) => save({ tags: e.target.value }) }))),
    h("div", { class: "row acts" },
      i.url && h("a", { class: "btn", href: sourceLink(i), target: "_blank", rel: "noopener" }, i.type === "Highlight" ? "See it in place" : i.type === "Video" ? "Watch" : "Open source"),
      isBook(i) && state.view !== "book" && h("button", { class: "btn plain", onclick: () => (d.close(), openBook(i.source)) }, "Open the book"),
      !i.text && i.url && i.type !== "Video" && h("button", { class: "btn plain", onclick: () => (d.close(), read(id)) }, "Read here"), star, i.type !== "Idea" && ideaButton(i),
      h("button", { class: "btn plain", onclick: () => copy(markdown(lib.items.get(id)), "Copied.") }, "Copy"),
      !isBinned && i.status !== "Read later" && i.url && h("button", { class: "btn plain", onclick: () => (save({ status: "Read later" }), d.close()) }, "Read later"),
      isBinned ? h("button", { class: "btn plain", onclick: async () => (await change(id, { status: "Kept" }, "Back in your library."), d.close()) }, "Restore")
        : h("button", { class: "btn danger", onclick: () => (d.close(), bin(lib.items.get(id))) }, "Bin"))));
  document.body.append(d);
  d.showModal();
}

// ---------- in and out ----------
const markdown = (i) => (isWord(i) ? [`**${i.title}**${i.meaning ? `: ${i.meaning}` : ""}`, i.text.replace(/^(?=.)/gm, "> "), i.instead && `Instead of: ${i.instead}`, i.note] : [quote(i) ? i.text.split("\n").map((l) => `> ${l}`).join("\n") : `**${i.title}**`, quote(i) ? `— ${by(i)}` : i.text, i.url, i.note && `Note: ${i.note}`]).filter(Boolean).join("\n");
const copy = (text, message) => navigator.clipboard.writeText(text).then(() => toast(message), () => toast("Your browser blocked copying."));
function exportAll() {
  const blob = new Blob([JSON.stringify([...lib.items.values()], null, 2)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `swipe-file-${new Date().toLocaleDateString("en-CA")}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
async function refreshAll(btn) {
  btn.disabled = true;
  btn.textContent = "Refreshing…";
  await attempt(async () => (await sync(true), toast("Up to date.")));
  render();
}
async function emptyBin(items) {
  if (!confirm(`Delete ${items.length} ${items.length === 1 ? "thing" : "things"} from your library? They go to Notion's own trash, where you can still get them back for a while.`)) return;
  for (const i of items) if (!(await attempt(async () => (await api("DELETE", `/items/${i.id}`), drop(i.id), true)))) break;
  render();
  toast(binned().length ? "Some things couldn't be deleted." : "Bin emptied.");
}
async function signOut() {
  if (!(await attempt(() => api("POST", "/logout", {})))) return;
  await kv.clear();
  localStorage.removeItem("lexicon-today");
  lib.items.clear();
  lib.lastFull = 0;
  door();
}
function door() {
  $("dialog")?.close();
  state.view = "door";
  const err = h("p", { class: "err", role: "alert" });
  const key = h("input", { type: "password", autocomplete: "current-password", required: true, id: "key" });
  root.replaceChildren(h("div", { class: "door" }, h("form", { onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    try {
      await api("POST", "/login", { key: key.value });
      root.replaceChildren(h("main", {}, h("p", { class: "quiet" }, "Fetching your library…")));
      await sync(true);
      go("today");
    } catch (x) {
      if (!err.isConnected) door();
      ($(".err") || err).textContent = x.message;
    }
  } }, h("p", { class: "logo" }, "Swipe", h("span", {}, "File")), h("p", {}, "Everything worth stealing, in one place."), h("label", { for: "key" }, "Library key"), key, h("button", { class: "btn" }, "Open"), err)));
  key.focus();
}

// ---------- shell ----------
const TABS = [["today", "Today"], ["steal", "Steal list", "Steal"], ["library", "Library"], ["books", "Books"], ["ideas", "Ideas"], ["lexicon", "Lexicon"], ["later", "Read later", "Later"]];
const PARENT = { book: "books", clear: "library", reader: "later" };
function go(view) {
  state.view = view;
  const hash = view === "reader" ? `#reader/${state.reading}` : view === "book" ? `#book/${encodeURIComponent(state.book)}` : `#${view}`;
  if (location.hash !== hash) history.pushState(null, "", hash);
  render();
}
function fromHash() {
  const [view, id] = location.hash.slice(1).split("/");
  state.view = views[view] ? view : "today";
  if (id && view === "book") state.book = decodeURIComponent(id);
  else if (id) state.reading = id;
}
function render(keepScroll) {
  if (state.view === "door") return;
  const y = scrollY;
  let find = $(".find input");
  if (!find) {
    let timer;
    find = h("input", { type: "search", placeholder: "Search everything", "aria-label": "Search", oninput: (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => (Object.assign(state, { q: e.target.value, category: "", type: "", limit: 60 }), go("library")), 90);
    } });
    root.replaceChildren(h("header", { class: "top" }, h("button", { class: "logo", onclick: () => go("today"), "aria-label": "Swipe File, go to Today" }, "Swipe", h("span", {}, "File")), h("nav", { class: "tabs" }), h("div", { class: "find" }, find), h("button", { class: "gear", onclick: () => go("setup") }, "Set up")), h("main"), lift);
  }
  if (state.view !== "library" && document.activeElement !== find) state.q = find.value = "";
  const counts = { later: all().filter((i) => i.status === "Read later").length, steal: stealList().length };
  $(".tabs").replaceChildren(...TABS.map(([v, label, short]) => h("button", { "aria-label": counts[v] > 0 ? `${label}, ${counts[v]}` : label, "aria-current": (PARENT[state.view] || state.view) === v && "page", onclick: () => {
    if (v === "library") Object.assign(state, { q: (find.value = ""), category: "", type: "" });
    go(v);
  } }, short ? [h("span", { class: "long" }, label), h("span", { class: "short" }, short)] : label, counts[v] > 0 && h("span", { class: "n" }, counts[v]))));
  lift.hidden = true;
  const out = views[state.view]();
  if (Array.isArray(out)) $("main").replaceChildren(...out.filter(Boolean));
  scrollTo(0, keepScroll ? y : 0);
}
/** Redraw after a background sync, but never under someone's fingers. */
function refresh() {
  const busy = $("dialog") || state.view === "reader" || [...document.querySelectorAll(".grab textarea, .draft")].some((t) => t.value) || document.activeElement?.matches("main textarea, main input") || getSelection().toString();
  if (!busy) render(true);
}

addEventListener("popstate", () => (fromHash(), render()));
addEventListener("keydown", (e) => {
  if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !$("dialog")) e.preventDefault(), $(".find input")?.focus();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.view !== "door") sync().then(refresh, (e) => e instanceof SignedOut && door());
});

fromHash();
if (await load()) render();
await sync().then(() => (root.childElementCount && $("main") ? refresh() : render()), (e) => {
  if (e instanceof SignedOut) door();
  else if (!$("main")) root.replaceChildren(h("div", { class: "door" }, h("p", {}, e.message)));
  else toast(e.message);
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
