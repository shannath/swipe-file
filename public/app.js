import { contains, context, pattern, pickToday, read as readBack, sentenceOf, split, TARGET, usedToday } from "/lexicon.js";
import { badge, desk, icon, look, solid } from "/icons.js";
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
const state = { view: "today", q: "", category: "", kind: "", limit: 60, turn: 0, skipped: new Set(), reading: null, book: "", shelf: "", plan: "", planning: "", idea: "", open: new Set(), lex: "", word: 0, shown: new Set(), tell: { turn: 0, hidden: false, text: "" } };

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
const quote = (i) => (["Video", "Word"].includes(i.type) ? "" : i.type === "Tweet" ? i.text.replace(/(\s*pic\.twitter\.com\/\w+)+\s*$/, "") : i.text);
const summary = (i) => {
  const text = i.type === "Video" ? i.text : i.type === "Word" && i.meaning;
  return text && h("p", { class: "sum" }, marked(text));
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
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const spelled = (n) => ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] || String(n);

/** What something is, in the words the app uses for it, and the drawing that goes with them. */
function kind(i) {
  if (isBook(i)) return ["Book highlight", "books"];
  if (i.type !== "Page") return { Tweet: ["Post", "post"], Video: ["Video", "video"], Idea: ["Your idea", "ideas"], Word: ["Word", "lexicon"], Image: ["Picture", "picture"] }[i.type] || ["Highlight", "line"];
  if (i.category === "Presentations") return ["Presentation", "deck"];
  return i.author || i.status === "Read later" ? ["Article", "article"] : ["Website", "site"];
}
const tag = (i) => (i.category || !isWord(i)) && h("span", { class: `tag ${i.category ? look(i.category)[0] : "slate"}` }, i.category || "Unsorted");

// ---------- shared parts ----------
const button = (label, onclick, style = "", props = {}) => h("button", { class: `btn ${style}`.trim(), onclick, ...props }, label);
const head = (title, line, ...right) => h("div", { class: "head" }, h("div", {}, h("h1", {}, title), line && h("p", {}, line)), ...right);
const part = (title, ...kids) => h("section", { class: "part" }, title && h("h2", {}, title), ...kids);
const list = (rows) => h("ul", { class: "list" }, rows);
const blank = (title, text, ...actions) => h("div", { class: "blank" }, h("h2", {}, title), h("p", { class: "quiet" }, text), actions);
/** Filters. The one you're on looks like the page you're on. */
const tabs = (options, now, pick) => h("div", { class: "tabs" }, options.map(([value, label]) => h("button", { "aria-pressed": String(now === value), "data-k": `tab-${value}`, onclick: () => pick(value) }, label)));
const source = (i, label = "Open source") => i.url && h("a", { class: "btn", href: sourceLink(i), target: "_blank", rel: "noopener" }, i.type === "Video" ? "Watch" : label);

/** One thing in a list: what it is, what it says, where it's filed. */
const row = (i, open = () => openItem(i.id)) => {
  const [name, drawing] = kind(i);
  const words = !i.idea && quote(i);
  return h("li", {}, h("button", { class: "item", onclick: open }, icon(drawing), h("span", { class: `t${words ? " q" : ""}` }, marked(words || (i.idea ? headline(i) : i.title))), h("span", {}, tag(i)), h("span", { class: "meta kind" }, name)));
};

/** "Steal this", which turns into a tick once it's on your list, with a way back. */
function take(id, { style = "", label = "Steal this", after } = {}) {
  const el = h("span", { class: "take" });
  const small = style.includes("small") ? " small" : "";
  const set = async (on) => {
    draw(on);
    const saving = change(id, { star: on });
    after?.(on);
    if (!(await saving)) draw(!on);
  };
  const draw = (on) => el.replaceChildren(on
    ? h("span", { class: `done${small}`, role: "status" }, icon("check", 18), "On your steal list", h("button", { onclick: () => set(false) }, "Undo"))
    : button(label, () => set(true), style));
  draw(lib.items.get(id).star);
  return el;
}
const ideaButton = (i) => button(i.idea ? "Remove from ideas" : "Add to ideas", async (e) => {
  const b = e.target, now = lib.items.get(i.id).idea;
  const show = (v) => (b.textContent = v ? "Remove from ideas" : "Add to ideas");
  const next = now ? "" : "Stolen";
  show(next);
  if (!(await change(i.id, { idea: next }))) show(now);
});
const planBox = (i, props = {}) => h("textarea", { placeholder: "What would you copy, and what would you change?", onchange: (e) => change(i.id, { note: e.target.value.trim() }, "Note saved."), ...props }, i.note);
const field = (label, control) => h("label", { class: "field" }, h("span", {}, label), control);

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
/** A small sheet in the middle of the screen, for putting something in. */
function box(title, ...kids) {
  const d = h("dialog", { class: "box", "aria-label": title, onclick: (e) => e.target === d && d.close(), onclose: () => (d.remove(), render(true)) },
    h("div", { class: "sheet" }, h("div", { class: "top" }, h("h2", {}, title), h("button", { class: "close", "aria-label": "Close", onclick: () => d.close() }, icon("close"))), ...kids));
  document.body.append(d);
  d.showModal();
  d.querySelector("textarea, input")?.focus();
  return d;
}
function openSave() {
  const text = h("textarea", { placeholder: "Paste a link, a line or a picture", "aria-label": "Something to save" });
  const save = async (later) => {
    const shared = text.value.trim();
    if (!shared) return text.focus();
    if (await steal({ shared, later })) d.close();
  };
  const image = async (file) => {
    const data = await shrink(file).catch(() => toast("That picture couldn't be read."));
    if (data && (await steal({ image: data, title: text.value.trim() || "Picture" }))) d.close();
  };
  text.addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), save()));
  text.addEventListener("paste", (e) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
    if (f) e.preventDefault(), image(f);
  });
  const pick = h("input", { type: "file", accept: "image/*", hidden: true, onchange: (e) => e.target.files[0] && image(e.target.files[0]) });
  const d = box("Save something", text, pick, h("div", { class: "row end" }, button("Picture", () => pick.click()), button("Read later", () => save(true)), button("Save", () => save(), "go")));
}
function openIdea() {
  const text = h("textarea", { placeholder: "What's the idea, and who would pay for it?", "aria-label": "Your business idea" });
  const save = async () => {
    if (!text.value.trim()) return text.focus();
    if (await steal({ text: text.value.trim(), idea: "Mine" })) d.close();
  };
  text.addEventListener("keydown", (e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && save());
  const d = box("New idea", text, h("div", { class: "row end" }, button("Save idea", save, "go")));
}
function openNewWord() {
  const word = h("input", { autocapitalize: "none", placeholder: "lucid" });
  const where = h("input", { placeholder: "Optional" });
  const d = box("Add a word", h("form", { class: "part", onsubmit: async (e) => {
    e.preventDefault();
    if (!word.value.trim()) return word.focus();
    if (await steal({ word: word.value, text: where.value })) d.close();
  } }, field("Word or phrase", word), field("The sentence you met it in", where), h("div", { class: "row end" }, h("button", { class: "btn go" }, "Add word"))));
}

// ---------- ideas ----------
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
  const text = i.text && i.text !== headline(i) && i.text;
  return h("li", {}, h("details", { class: "idea", "data-id": i.id, open: state.open.has(i.id), ontoggle: (e) => state.open[e.target.open ? "add" : "delete"](i.id) },
    h("summary", {}, h("span", { class: "t" }, headline(i)), icon("chev", 18)),
    h("div", { class: "whole" }, picture(i), text && h("p", { class: "text" }, linked(text)),
      i.note && h("p", { class: "fact" }, h("b", {}, "How it could work: "), i.note),
      h("p", { class: "meta" }, [i.category || "Unsorted", by(i) !== i.title && by(i), when(i.saved)].filter(Boolean).join(" · ")),
      h("div", { class: "row" }, button(i.note ? "Edit" : "Add how it could work", () => openItem(i.id)), source(i), take(i.id, { label: "Add to steal list" })))));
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
const used = (w) => (w.uses ? `Used ${plural(w.uses, "time")}` : "Not used yet");
async function useWord(w, extra = {}) {
  const uses = (lib.items.get(w.id).uses || 0) + 1;
  const done = await change(w.id, { uses, reviewed: new Date().toISOString(), ...extra }, uses === TARGET && `“${w.title}” has reached your surface lexicon.`);
  const count = document.getElementById(`w-${w.id}`)?.querySelector(".meta");
  if (count) count.textContent = used(lib.items.get(w.id));
  return done;
}
const inContext = (text, word, hide) => split(text, pattern(word)).map((p, n) => (n % 2 ? h("mark", { class: hide && "gap" }, hide ? "\u2003\u2003\u2003\u2003" : p) : p));
const wordFacts = (w) => [w.instead && h("p", { class: "fact" }, h("b", {}, "Instead of: "), w.instead), w.goes && h("p", { class: "fact" }, h("b", {}, "Goes with: "), w.goes)];
const waiting = (w) => lib.ai && !w.meaning && Date.now() - Date.parse(w.saved) < 30_000;

/** One of today's words. First you try to find it yourself, then you put it in a sentence of your own. */
function practise(remark) {
  const today = dayWords();
  if (!today.length) return h("section", { class: "card" }, h("p", { class: "quiet" }, "Nothing is due today. Your words come back as they need another use."));
  state.word %= today.length;
  const w = today[state.word], shown = context(w);
  const redraw = (note) => el.replaceWith(practise(note));
  const next = button("Next word", () => ((state.word += 1), redraw()));
  const more = state.word === today.length - 1 && pickToday(lexicon().filter((x) => !today.includes(x))).length > 0 && button("Give me more", () => (dayWords(3), (state.word += 1), redraw()));
  const foot = (...kids) => h("div", { class: "row end" }, h("span", { class: "quiet grow" }, `Word ${state.word + 1} of ${today.length} today`), more, today.length > 1 && next, kids);
  let el;
  if (w.uses && !usedToday(w) && !state.shown.has(w.id) && (shown || w.meaning)) {
    return (el = h("section", { class: "card practise", "aria-label": "Practise a word" }, h("div", {}, h("p", { class: "quiet" }, "Pause. Which word fits?"), shown && h("p", { class: "words" }, inContext(shown, w.title, true)), w.meaning && h("p", { class: "m" }, w.meaning)),
      foot(button("Show the word", () => (state.shown.add(w.id), redraw()), "go"))));
  }
  const text = h("textarea", { class: "draft", rows: 2, placeholder: "Say it out loud first, then type it." });
  const save = async () => {
    const sentence = text.value.replace(/\s+/g, " ").trim();
    if (!sentence) return (await useWord(w)) && redraw(h("p", { class: "tip", role: "status" }, "Counted. Said aloud is as good as written down."));
    if (!/\s/.test(w.title) && !contains(sentence, w.title)) return toast(`Use “${w.title}” in your sentence.`);
    const note = [lib.items.get(w.id).note, sentence].filter(Boolean).join("\n");
    if (!(await useWord(w, { note }))) return;
    redraw(h("p", { class: "tip", role: "status" }, "Saved. Reading your sentence…"));
    const { result } = (await api("POST", "/lexicon/check", { word: w.title, meaning: w.meaning, sentence }).catch(() => null)) || {};
    const fix = result && !result.natural && result.better;
    const verdict = h("div", { class: "tip", role: "status" }, h("p", {}, !result ? "Saved." : result.natural ? "Saved. It reads naturally." : result.tip), fix && h("p", { class: "words" }, fix),
      fix && button("Keep this version", async (e) => {
        const now = lib.items.get(w.id).note.split("\n");
        now[now.lastIndexOf(sentence)] = fix;
        if (await change(w.id, { note: now.join("\n") }, "Sentence updated.")) e.target.remove();
      }));
    const live = $(".practise");
    if (live?.dataset.id === w.id) live.replaceWith(practise(verdict));
  };
  text.addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), save()));
  return (el = h("section", { class: "card practise", "aria-label": "Practise a word", "data-id": w.id },
    h("div", {}, h("h2", {}, w.title), w.meaning ? h("p", { class: "m" }, w.meaning) : waiting(w) && h("p", { class: "m" }, "Looking up the meaning…"), shown && h("p", { class: "words" }, inContext(shown, w.title)), wordFacts(w)),
    remark, field("Write a sentence you'd really say", text), foot(button("I used it", save, "go"))));
}

/** Read something, hide it, say it back. Then see which words did the work. */
function sayBack() {
  const pool = all().filter((i) => ["Highlight", "Tweet"].includes(i.type) && i.text.length > 140 && i.text.length < 700);
  const [i] = todays(1, `say${state.tell.turn}`, pool);
  const box = h("textarea", { class: "draft", placeholder: "Say it in your own words. On a phone, tap the microphone on the keyboard and talk.", "aria-label": "Say it in your own words", oninput: (e) => (state.tell.text = e.target.value) }, state.tell.text);
  const out = h("div", { class: "heard" });
  const check = () => {
    if (!box.value.trim()) return box.focus();
    const r = readBack(box.value, lexicon());
    const n = (k, one, many) => r.count(k) > 0 && `${r.count(k)} ${r.count(k) === 1 ? one : many}`;
    out.replaceChildren(...[h("p", { class: "words" }, r.parts.map((p) => (p.kind ? h("span", { class: `f ${p.kind}`, title: p.kind === "swap" ? `You have a better word: ${p.word.title}` : null }, p.text, p.kind === "swap" && h("b", {}, ` ${p.word.title}?`)) : p.text))),
      h("p", { class: "quiet" }, [n("own", "word from your lexicon", "words from your lexicon"), n("dead", "dead phrase", "dead phrases"), n("filler", "filler", "fillers"), n("swap", "plain word you have a better one for", "plain words you have better ones for")].filter(Boolean).join(" · ") || "No dead phrases or fillers, and none of your lexicon words yet."),
      r.count("dead") > 0 && h("a", { class: "quiet", href: "https://docs.google.com/document/d/1beuA9QvZlgVksAGxpy4a6_4Xg-fAuaxewEhLVaXs3YE", target: "_blank", rel: "noopener" }, "Why drop dead phrases? Joseph Tsar's index"),
      r.used.length > 0 && button(`Count ${r.used.map((w) => w.title).join(", ")} as used`, async (e) => {
        e.target.disabled = true;
        for (const w of r.used) if (!(await useWord(w))) return (e.target.disabled = false);
        e.target.textContent = "Counted";
      })].filter(Boolean));
  };
  const hidden = state.tell.hidden;
  const flip = (v) => ((state.tell.hidden = v), node.replaceWith((node = sayBack())), v && $(".say textarea")?.focus());
  let node = h("div", { class: "say" }, h("div", {}, !i ? h("p", { class: "quiet" }, "Save a few highlights and one shows up here to retell.") : hidden ? h("p", { class: "quiet" }, "Hidden. Make its point from memory.") : [h("p", { class: "words" }, i.text), h("p", { class: "meta" }, by(i))],
    i && h("div", { class: "row" }, button(hidden ? "Show it" : "Hide it and say it back", () => flip(!hidden)), button("Show another line", () => (Object.assign(state.tell, { turn: state.tell.turn + 1, text: "" }), flip(false))))),
    h("div", {}, box, h("div", { class: "row" }, button("Check my words", check)), out));
  return node;
}

/** Closed, the word and its meaning. Open, everything that helps you use it, including where else you've already read it. */
function wordRow(w) {
  const body = h("div", { class: "whole" });
  const fill = () => {
    const i = lib.items.get(w.id);
    const input = (label, k, hint) => field(label, h("input", { value: i[k] || "", placeholder: hint, onchange: (e) => change(i.id, { [k]: e.target.value.trim() }, "Saved.") }));
    const met = all().filter((x) => !isWord(x) && x.text && contains(x.text, i.title)).slice(0, 4);
    body.replaceChildren(...[
      h("div", { "data-id": i.id }, i.text && i.text.split(/\n\n+/).map((s) => h("p", { class: "words" }, inContext(s, i.title))), wordFacts(i), i.example && h("p", { class: "fact" }, h("b", {}, "For example: "), i.example)),
      field("Your sentences", planBox(i, { placeholder: "One on each line" })), input("Meaning", "meaning", "In your own words"), h("div", { class: "pair" }, input("Instead of", "instead", "Plainer words it beats"), input("Goes with", "goes", "Words it sits next to")),
      met.length > 0 && part("Also in your library", list(met.map((x) => h("li", {}, h("button", { class: "item", onclick: () => openItem(x.id) }, icon(kind(x)[1]), h("span", { class: "t q" }, inContext(sentenceOf(x.text, x.text.match(pattern(i.title, "iu"))[0]) || x.text, i.title)), h("span", {}, tag(x)), h("span", { class: "meta kind" }, kind(x)[0])))))),
      h("p", { class: "meta" }, [by(i) !== i.title && by(i), `added ${when(i.saved)}`].filter(Boolean).join(" · ")),
      h("div", { class: "row" }, button("I used it", async () => (await useWord(i)) && fill()),
        !i.meaning && lib.ai && button("Find the meaning", async (e) => {
          e.target.disabled = true;
          const got = await attempt(() => api("POST", `/items/${i.id}/define`, {}));
          if (got) put(got.item), name.textContent = got.item.title, (gist.textContent = got.item.meaning || ""), fill();
          else e.target.disabled = false;
        }), source(i), button("Bin", () => bin(lib.items.get(i.id)), "danger")),
    ].filter(Boolean));
  };
  const name = h("span", { class: "t" }, w.title), gist = h("span", { class: "m" }, w.meaning || "");
  const open = state.open.has(w.id);
  if (open) fill();
  return h("li", {}, h("details", { class: "idea word", id: `w-${w.id}`, open, ontoggle: (e) => {
    state.open[e.target.open ? "add" : "delete"](w.id);
    if (e.target.open && !body.childElementCount) fill();
  } }, h("summary", {}, name, gist, h("span", { class: "meta" }, used(w)), icon("chev", 18)), body));
}
function openWord(id) {
  $("dialog")?.close();
  state.open.add(id);
  state.lex = "";
  go("lexicon");
  document.getElementById(`w-${id}`)?.scrollIntoView({ block: "center" });
}

// ---------- views ----------
/** Marks the turn at the end of a short line, where the point usually is. */
function pointed(text) {
  const m = text.match(/^([\s\S]*[.!?;:,—–])(\s+)([^.!?;:,—–]+[.!?]?["”’']?)$/);
  if (text.length <= 280 && m && m[3].length <= 120 && m[3].split(/\s+/).length > 2) return [m[1] + m[2], h("mark", {}, m[3])];
  return text.length <= 120 ? [h("mark", {}, text)] : [text];
}
const size = (text) => (text.length > 420 ? " long" : text.length > 200 ? " mid" : "");
const period = (iso) => {
  const d = new Date(iso), now = new Date();
  if (now - d < 7 * 86_400_000) return "This week";
  if (d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()) return "Earlier this month";
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
};
const openKind = { "Book highlight": "Book highlights", Highlight: "Highlights", Website: "Websites", Article: "Articles", Presentation: "Presentations", Post: "Posts", Video: "Videos", Picture: "Pictures", "Your idea": "Your ideas", Word: "Words" };

const views = {
  today() {
    const items = all();
    if (!items.length) return [head("Swipe File", "Everything worth stealing, in one place."), blank("Nothing here yet", "Save your first link, line or picture, or set up the ways in: Chrome, your iPhone and Apple Books.", button("Save something", openSave, "go"), button("Set up your devices", () => go("setup")))];
    const [top] = todays(1, state.turn, items.filter(quote));
    const list2 = stealList();
    const toPlan = list2.filter((i) => !i.note).length;
    const daily = lexicon().length ? dayWords() : [];
    const rest = items.filter((i) => i !== top && !isWord(i));
    const look2 = new Set([...todays(1, 0, list2.filter((i) => i !== top)), ...todays(2, 0, rest.filter((i) => !quote(i) && i.type !== "Video")), ...todays(4, 0, rest.filter(quote))]);
    const plans = [top && "one line to reread", daily.length > 0 && `${plural(daily.length, "word").replace(/^\d+/, spelled)} to use`, toPlan > 0 && `${plural(toPlan, "thing").replace(/^\d+/, spelled)} to plan`].filter(Boolean).join(", ");
    return [h("div", { class: "head day" }, h("div", {}, h("h1", {}, new Date().toLocaleDateString(undefined, { weekday: "long" })), h("p", {}, plans && `${plans[0].toUpperCase()}${plans.slice(1)}.`)), desk()),
      top && h("section", { class: "card hero", "aria-label": "Today's line", "data-id": top.id }, h("p", { class: `line${size(top.text)}` }, pointed(top.text)), top.note && h("p", { class: "pen" }, top.note),
        h("div", { class: "row" }, h("span", { class: "from grow" }, icon(kind(top)[1]), by(top)), button("Show another line", () => (state.turn++, render(true)), "", { "data-k": "another" }), button(top.note ? "Open" : "Add a note", () => openItem(top.id)), take(top.id, { style: "go" }))),
      daily.length > 0 && part("Use these words today", h("div", { class: "tray today" }, daily.slice(0, 3).map((w, n) => h("button", { class: "tile", onclick: () => ((state.word = n), go("lexicon")) }, h("span", { class: "w" }, w.title, icon("chev", 18)), h("span", { class: "m" }, w.meaning || ""), h("span", { class: "meta" }, used(w)))))),
      look2.size > 0 && part("Worth another look", list([...look2].slice(0, 4).map((i) => row(i))))];
  },

  steal() {
    const mine = stealList();
    const line = "What you picked to use, and how you'll use it.";
    if (!mine.length) return [head("Steal list", line), blank("Nothing picked yet", "This is for the few things you mean to use. Choose “Steal this” on anything, then write down how.", button("Pick from your library", () => go("library"), "go"))];
    const todo = mine.filter((i) => !i.note), ready = mine.filter((i) => i.note);
    const now = todo.find((i) => i.id === state.planning) || todo[0];
    const showing = state.plan === "todo" ? todo : state.plan === "done" ? ready : mine;
    const planned = (i, ...after) => h("li", { class: "planned" }, icon(kind(i)[1]), h("button", { class: "open", onclick: () => openItem(i.id) }, h("span", { class: `t${quote(i) ? " q" : ""}` }, quote(i) || i.title), i.note && h("span", { class: "pen" }, i.note)), h("span", {}, tag(i)), after);
    const plan = (i) => {
      const text = h("textarea", { class: "draft", placeholder: "What would you copy, and what would you change?" });
      return h("div", { class: "card", "data-id": i.id }, h("div", { class: "thing" }, icon(kind(i)[1]), h("p", { class: `t${quote(i) ? " q" : ""}` }, quote(i) || i.title), h("span", {}, tag(i))), field("How will you steal it?", text),
        h("div", { class: "row end" }, source(i, "Open the page"), button("Save plan", async () => {
          const note = text.value.trim();
          if (!note) return text.focus();
          const saving = change(i.id, { note }, "Planned. It's ready to use.");
          render(true);
          if (!(await saving)) render(true);
        }, "go")));
    };
    return [head("Steal list", line, tabs([["", `All ${mine.length}`], ["todo", `To plan ${todo.length}`], ["done", `Planned ${ready.length}`]], state.plan, (v) => ((state.plan = v), render(true)))),
      state.plan !== "done" && now && part("Needs a plan", plan(now), todo.length > 1 && list(todo.filter((i) => i !== now).map((i) => planned(i, button("Plan this", () => ((state.planning = i.id), render(), $(".card textarea")?.focus())))))),
      state.plan !== "todo" && ready.length > 0 && part("Ready to use", list(ready.map((i) => planned(i, button("Mark as used", () => markUsed(i)))))),
      !showing.length && blank(state.plan === "todo" ? "Everything here has a plan" : "No plans yet", state.plan === "todo" ? "Time to go and use one." : "Write how you'll use something and it shows up here."),
      showing.length > 0 && h("div", {}, button("Copy with notes", () => copy(showing.map((i) => markdown(lib.items.get(i.id))).join("\n\n"), `Copied ${showing.length} with your notes.`)))];
  },

  ideas() {
    const every = ideas();
    const shown = every.filter((i) => !state.idea || i.idea === state.idea);
    const top = head("Ideas", "Your own, and ones worth stealing.", button("New idea", openIdea, "go"));
    if (!every.length) return [top, blank("No ideas yet", "Write your own, or open something in your library and choose “Add to ideas”.")];
    const n = (v) => every.filter((i) => i.idea === v).length;
    return [top, part("", tabs([["", `All ${every.length}`], ["Mine", `Mine ${n("Mine")}`], ["Stolen", `Stolen ${n("Stolen")}`]], state.idea, (v) => ((state.idea = v), render(true))),
      shown.length ? list(shown.map(ideaRow)) : blank(state.idea === "Mine" ? "None of your own yet" : "Nothing stolen yet", "They'll show up here.")),
      shown.length > 0 && h("div", {}, button("Copy with notes", () => copy(shown.map((i) => markdown(lib.items.get(i.id))).join("\n\n"), `Copied ${shown.length} with your notes.`)))];
  },

  lexicon() {
    const every = lexicon();
    const top = head("Lexicon", "Use a word until it's yours.", button("Add a word", openNewWord));
    const back = part("Say it back", sayBack());
    if (!every.length) return [top, blank("No words yet", `Add a word you'd like to use, or select one in any highlight here and choose “Add to lexicon”. Each day three words come back for you to use. After about ${TARGET} uses a word should come to you without looking for it.`), back];
    const kinds = { "": every, new: every.filter((w) => !w.uses), going: every.filter((w) => w.uses > 0 && w.uses < TARGET), surface: every.filter((w) => w.uses >= TARGET) };
    return [top, practise(), part("Your words", tabs([["", `All ${every.length}`], ["new", `Not used yet ${kinds.new.length}`], ["going", `On the way ${kinds.going.length}`], ["surface", `Yours ${kinds.surface.length}`]], state.lex, (v) => ((state.lex = v), render(true))),
      kinds[state.lex].length ? list(kinds[state.lex].map(wordRow)) : h("p", { class: "quiet" }, "None here yet.")), back];
  },

  books() {
    const shelf = books();
    if (!shelf.length) return [head("Books"), blank("No books yet", "Bring in your Apple Books highlights from Set up, and every book gets its own page here.", button("Set up", () => go("setup"), "go"))];
    if (state.shelf === "most") shelf.sort((a, b) => b.items.length - a.items.length);
    if (state.shelf === "az") shelf.sort((a, b) => a.title.replace(/^(the|a|an) /i, "").localeCompare(b.title.replace(/^(the|a|an) /i, "")));
    return [head("Books", `${plural(shelf.length, "book")}, ${shelf.reduce((n, b) => n + b.items.length, 0).toLocaleString()} highlights. Open one to reread what you marked.`, tabs([["", "Recent"], ["most", "Most highlights"], ["az", "A to Z"]], state.shelf, (v) => ((state.shelf = v), render(true)))),
      h("div", { class: "shelf" }, shelf.map((b) => h("button", { class: "book", onclick: () => openBook(b.key) }, coverOf(b), h("span", { class: "t" }, b.title), h("span", { class: "meta by" }, b.author), h("span", { class: "meta" }, plural(b.items.length, "highlight")))))];
  },

  book() {
    const b = books().find((x) => x.key === state.book);
    if (!b) return go("books");
    return [h("div", { class: "narrow" }, h("div", { class: "row" }, button("All books", () => go("books")), button("Copy all", () => copy([`# ${b.title}`, ...b.items.map(markdown)].join("\n\n"), `Copied ${b.items.length} as Markdown.`))),
      h("div", { class: "book-top" }, coverOf(b), h("div", {}, h("h1", {}, b.title), h("p", {}, [b.author, plural(b.items.length, "highlight")].filter(Boolean).join(" · ")))),
      list(b.items.map((i) => h("li", { class: "passage", "data-id": i.id }, h("p", { class: "words" }, i.text), i.note && h("p", { class: "pen" }, i.note), h("div", { class: "row" }, take(i.id, { style: "small" }), button(i.note ? "Edit note" : "Add a note", () => openItem(i.id), "small"))))))];
  },

  library() {
    const every = all();
    const here = every.filter((i) => !state.category || (state.category === "?" ? !i.category && !isWord(i) : i.category === state.category));
    const have = new Set(here.map((i) => kind(i)[0]));
    const unsorted = state.category === "?";
    const old = stale().length + binned().length;
    const cats = categories();
    const choose = h("select", { class: "phone", "aria-label": "Category", onchange: (e) => openCategory(e.target.value) }, h("option", { value: "" }, "All categories"), cats.map(([c, n]) => h("option", { value: c, selected: c === state.category }, `${c === "?" ? "Unsorted" : c} (${n})`)));
    const line = h("p", {});
    const results = h("div", { class: "results" });
    const draw = () => {
      const shown = search(here.filter((i) => !state.kind || kind(i)[0] === state.kind), state.q);
      line.textContent = state.q ? `${plural(shown.length, "thing")} for “${state.q}”` : state.category || state.kind ? `${plural(shown.length, "thing")}, newest first.` : "Everything you've saved, newest first.";
      const groups = new Map();
      for (const i of shown.slice(0, state.limit)) {
        const name = state.q ? "Best matches first" : period(i.saved);
        groups.set(name, [...(groups.get(name) || []), i]);
      }
      results.replaceChildren(...[...groups].map(([name, some]) => part(name, list(some.map((i) => row(i))))),
        ...(shown.length ? [h("div", { class: "row" }, shown.length > state.limit && button("Show more", () => ((state.limit += 60), draw())), button("Copy these", () => copy(shown.map(markdown).join("\n\n"), `Copied ${shown.length} as Markdown.`)), old > 0 && !state.q && button("Clear out old things", () => go("clear")))]
          : [blank("Nothing matches", "Try fewer words, or a different category.")]));
    };
    let timer;
    const find = h("input", { type: "search", "data-k": "find", value: state.q, placeholder: "Search every word, note and tag", "aria-label": "Search your library", oninput: () => {
      clearTimeout(timer);
      timer = setTimeout(() => (Object.assign(state, { q: find.value.trim(), limit: 60 }), draw()), 90);
    } });
    draw();
    const top = head(unsorted ? "Unsorted" : state.category || "Library", "");
    top.firstChild.append(line);
    return [top, h("div", { class: "tray phone" }, ["books", "ideas", "later"].map((v) => h("button", { class: "tile link", onclick: () => go(v) }, icon(v), NAMES[v]))),
      h("div", { class: "part" }, h("label", { class: "find" }, icon("search"), find), choose,
        tabs([["", "Everything"], ...Object.entries(openKind).filter(([k]) => have.has(k))], state.kind, (v) => (Object.assign(state, { kind: v, limit: 60 }), render(true)))), results,
      h("div", { class: "phone" }, button("Set up", () => go("setup")))];
  },

  later() {
    const items = all().filter((i) => i.status === "Read later");
    return [head("Read later", items.length ? "Saved with their words, ready to read and highlight." : ""), items.length ? list(items.map((i) => row(i, () => read(i.id)))) : blank("Nothing waiting", "Choose “Read later” when you save something and it lands here, with the article text ready to read and highlight.")];
  },

  clear() {
    const queue = stale().filter((i) => !state.skipped.has(i.id));
    const old = binned();
    const i = queue[0];
    return [head("Clear out", i ? `${plural(queue.length, "old thing")} with no note. Still worth keeping?` : ""),
      i ? h("div", { class: "card" }, h("button", { class: "thing", onclick: () => openItem(i.id) }, icon(kind(i)[1]), h("span", { class: `t${quote(i) ? " q" : ""}` }, quote(i) || i.title), h("span", {}, tag(i))), h("p", { class: "meta" }, [by(i) !== i.title && by(i), `saved ${when(i.saved)}`].filter(Boolean).join(" · ")),
        h("div", { class: "row end" }, button("Bin it", () => (state.skipped.add(i.id), bin(i))), button("Keep it", () => keep(i), "go")))
        : blank("All clear", "Things show up here once they're two months old, with no note and not on your steal list."),
      old.length > 0 && part(`Bin (${old.length})`, list(old.slice(0, 50).map((x) => row(x))), button("Empty the bin", () => emptyBin(old), "danger"))];
  },

  setup() {
    const here = location.origin;
    return [head("Set up", "Save from anywhere, and bring in what you've already marked."), h("div", { class: "steps" },
      h("section", {}, h("h2", {}, "Chrome on your Mac"), h("ol", {}, h("li", {}, "Open chrome://extensions and turn on Developer mode."), h("li", {}, "Choose Load unpacked and pick the “extension” folder of this project."), h("li", {}, `Enter ${here} and your library key.`)), h("p", { class: "quiet" }, "Then select any words and press ⌥⇧S, or click the marker icon.")),
      h("section", {}, h("h2", {}, "iPhone, and other Mac apps"), h("ol", {}, h("li", {}, "Download the shortcut below and open it."), h("li", {}, `When it asks, enter ${here} and your library key.`), h("li", {}, "In any app, tap Share, then Swipe File.")), h("a", { class: "btn", href: "/Swipe%20File.shortcut", download: "Swipe File.shortcut" }, "Get the shortcut"),
        h("p", { class: "quiet" }, "To put this app on your Home Screen, open it in Safari, tap Share, then Add to Home Screen.")),
      h("section", {}, h("h2", {}, "Apple Books highlights"), h("p", {}, "On your Mac, run “npm run books” in the project folder. It brings in every highlight, including ones made on your iPhone, and skips any it already has. Each book comes with its real cover and title.")),
      h("section", {}, h("h2", {}, "Your library"), h("p", { class: "quiet" }, `${all().length.toLocaleString()} things, stored in your Notion. New things are filed ${lib.ai ? "automatically" : "by keywords"}, and your corrections are remembered per source.`),
        h("div", { class: "row" }, button("Refresh everything", (e) => refreshAll(e.target)), button("Export", exportAll), button("Sign out", signOut))))];
  },

  reader() {
    const i = lib.items.get(state.reading);
    if (!i) return go("later");
    const text = h("div", { class: "text" }, h("p", { class: "quiet" }, "Opening…"));
    showText(i, text);
    return [h("article", { class: "reader narrow", "data-id": i.id }, h("div", { class: "row" }, button("Back", () => history.back()), h("a", { class: "btn", href: i.url, target: "_blank", rel: "noopener" }, "Open the original"),
      i.status === "Read later" && button("Finished", async () => (await change(i.id, { status: "Kept" }, "Done. It's in your library."), go("later")), "go")),
      head(i.title, by(i)), text)];
  },
};
/** Puts something you've used back in the library. Its note stays with it. */
async function markUsed(i) {
  const saving = change(i.id, { star: false });
  render(true);
  if (!(await saving)) return render(true);
  toast("Used. It's still in your library, with its note.", "Undo", async () => (await change(i.id, { star: true }), render(true)));
}

// ---------- reader ----------
const read = (id) => ((state.reading = id), go("reader"));
const openBook = (key) => ((state.book = key), go("book"));
/** The real cover. A book without one, or offline before it was ever loaded, gets its title set as a cover instead. */
function coverOf(b) {
  const plain = () => h("span", { class: "cover plain", "aria-hidden": "true" }, h("b", {}, b.title), h("small", {}, b.author));
  // A whole shelf loading at once can be too much for Notion, so a cover gets three more goes before giving up.
  let goes = 0;
  const again = (e) => (navigator.onLine && ++goes < 4 ? setTimeout(() => (e.target.src = `${b.cover}?again=${goes}`), goes * 1500 + Math.random() * 1000) : e.target.replaceWith(plain()));
  return h("span", { class: "stand" }, b.cover ? h("img", { class: "cover wait", src: b.cover, alt: "", loading: "lazy", onload: (e) => e.target.classList.remove("wait"), onerror: again }) : plain());
}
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
const saveWords = h("button", { class: "btn go", onclick: async () => {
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
  const text = sentenceOf(at.closest(".text > *, .words, .line, .q, blockquote")?.textContent || "", word);
  s.removeAllRanges();
  await steal({ word, text, url: i.url, source: i.source || i.title, author: i.author });
} }, "Add to lexicon");
const lift = h("div", { id: "lift", hidden: true, onpointerdown: (e) => e.preventDefault() }, saveWords, saveWord);
document.addEventListener("selectionchange", () => {
  const s = getSelection();
  const text = s.toString().trim();
  const at = s.anchorNode?.parentElement;
  saveWords.hidden = !(state.view === "reader" && !$("dialog") && text.length > 2 && at?.closest(".text"));
  saveWord.hidden = !(text.length > 2 && text.split(/\s+/).length < 6 && at?.closest("[data-id]") && at.closest(".text, .words, .line, .q, blockquote"));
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
  const own = i.type === "Idea";
  const words = quote(i);
  const isBinned = i.status === "Binned";
  const d = h("dialog", { class: "panel", "aria-label": i.title, "data-id": id, onclick: (e) => e.target === d && d.close(), onclose: () => (d.remove(), render(true)) }, h("div", { class: "sheet" },
    h("div", { class: "top" }, h("span", { class: "from" }, icon(kind(i)[1]), kind(i)[0], status), h("button", { class: "close", "aria-label": "Close", onclick: () => d.close() }, icon("close"))),
    picture(i),
    h("div", {}, own && h("h2", { class: "big" }, i.title), own ? i.text && i.text !== i.title && h("p", { class: "pen" }, linked(i.text)) : words ? h("blockquote", { class: words.length > 300 && "long" }, words) : h("h2", { class: "big" }, i.title), summary(i),
      h("p", { class: "meta" }, [words && !own && i.title !== i.source && !i.text.startsWith(i.title) && i.title, by(i) !== i.title && by(i), `saved ${when(i.saved)}${i.from ? ` from ${i.from}` : ""}`].filter(Boolean).join(" · "))),
    // Picking something is the moment to say why, so go straight to the note.
    !isBinned && h("div", { class: "row" }, take(id, { style: "go", after: (on) => on && !plan.value && plan.focus() }), source(i, i.type === "Highlight" ? "See it in place" : "Open source"),
      isBook(i) && state.view !== "book" && button("Open the book", () => (d.close(), openBook(i.source))), !i.text && i.url && i.type !== "Video" && button("Read here", () => (d.close(), read(id)))),
    field(own || i.idea ? "How could this work?" : isWord(i) ? "Your sentences" : "How will you steal it?", plan),
    own && field("Title", h("input", { value: i.title, onchange: (e) => (e.target.value.trim() ? save({ title: e.target.value.trim() }) : (e.target.value = lib.items.get(id).title)) })),
    h("div", { class: "pair" }, field("Category", category), field("Tags", h("input", { value: i.tags.join(", "), placeholder: "layout, pricing", onchange: (e) => save({ tags: e.target.value }) }))),
    h("div", { class: "row" }, !own && ideaButton(i), button("Copy", () => copy(markdown(lib.items.get(id)), "Copied.")),
      !isBinned && i.status !== "Read later" && i.url && button("Read later", () => (save({ status: "Read later" }), d.close())),
      isBinned ? button("Restore", async () => (await change(id, { status: "Kept" }, "Back in your library."), d.close())) : button("Bin", () => (d.close(), bin(lib.items.get(id))), "danger"))));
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
/** A first visit brings the whole library onto the device, so say so and count it in. */
function arriving(n = 0) {
  if (!$(".arriving")) {
    root.className = "";
    root.replaceChildren(h("div", { class: "door arriving" }, h("div", { class: "part" }, desk(), head("Bringing in your library", "Only the first time on each device."), h("p", { class: "count", role: "status" }))));
  }
  $(".count").textContent = n ? `${n.toLocaleString()} things so far` : "Starting…";
}
function door() {
  $("dialog")?.close();
  state.view = "door";
  const err = h("p", { class: "err", role: "alert" });
  const key = h("input", { type: "password", autocomplete: "current-password", required: true, id: "key" });
  root.className = "";
  root.replaceChildren(h("div", { class: "door" }, h("form", { onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    try {
      await api("POST", "/login", { key: key.value });
      arriving();
      await sync(true, arriving);
      go("today");
    } catch (x) {
      if (!err.isConnected) door();
      ($(".err") || err).textContent = x.message;
    }
  } }, head("Swipe File", "Everything worth stealing, in one place."), field("Library key", key), h("button", { class: "btn go" }, "Open"), err)));
  key.focus();
}

// ---------- shell ----------
const NAMES = { today: "Today", steal: "Steal list", lexicon: "Lexicon", library: "Library", books: "Books", ideas: "Ideas", later: "Read later", setup: "Set up" };
const PARENT = { book: "books", clear: "library", reader: "later" };
const folded = new Set((localStorage.getItem("folded") || "").split(",").filter(Boolean));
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
function openTab(view) {
  if (view === "library") Object.assign(state, { q: "", category: "", kind: "", limit: 60 });
  go(view);
}
function openCategory(category) {
  Object.assign(state, { q: "", category, kind: "", limit: 60 });
  go("library");
}
function seek() {
  if (state.view !== "library") openTab("library");
  $(".find input")?.focus();
}
/** Categories in use, biggest first, with anything unsorted at the end. */
function categories() {
  const n = new Map();
  for (const i of all()) if (i.category || !isWord(i)) n.set(i.category || "?", (n.get(i.category || "?") || 0) + 1);
  return [...n].sort(([a, x], [b, y]) => (a === "?") - (b === "?") || y - x);
}
/** The small switch for light or dark, and white or warm. look.js remembers the choice on this device. */
const looks = () => h("div", { class: "look", role: "group", "aria-label": "Colours" },
  h("button", { class: "mode", "data-k": "mode", role: "switch", "aria-label": "Dark mode", onclick: window.look.mode }, h("span", { class: "track" }, h("span", { class: "knob" }, h("span", { class: "day" }, icon("sun", 16)), h("span", { class: "night" }, icon("moon", 16)))), h("span", { class: "day" }, "Light"), h("span", { class: "night" }, "Dark")),
  h("button", { class: "warm", "data-k": "warm", role: "switch", onclick: window.look.warm }, icon("lamp", 20), "Warm"));
function sidebar() {
  const now = PARENT[state.view] || state.view;
  const todo = stealList().filter((i) => !i.note).length, unread = all().filter((i) => i.status === "Read later").length, daily = lexicon().length ? dayWords().length : 0;
  const notes = { steal: todo > 0 && `${todo} to plan`, lexicon: daily > 0 && `${daily} today`, later: unread > 0 && `${unread} unread` };
  const link = (v) => {
    const on = now === v && !(v === "library" && state.category);
    return h("button", { class: "to", "data-k": v, "aria-current": on && "page", onclick: () => openTab(v) }, h("span", {}, on ? solid(v) : icon(v)), h("span", { class: "what" }, NAMES[v]), notes[v] && h("span", { class: "n" }, notes[v]));
  };
  const group = (name, kids) => {
    const shut = folded.has(name);
    return h("div", {}, h("button", { class: "fold", "data-k": name, "aria-expanded": String(!shut), onclick: () => {
      folded[shut ? "delete" : "add"](name);
      localStorage.setItem("folded", [...folded].join());
      drawSide();
    } }, name, icon("chev", 14)), !shut && kids());
  };
  const cats = categories();
  const every = folded.has("every") || cats.slice(8).some(([c]) => c === state.category);
  return [h("p", { class: "name" }, "Swipe File"),
    h("div", { class: "tools" }, h("button", { class: "seek", "data-k": "seek", onclick: seek }, icon("search"), "Search", h("kbd", {}, "⌘K")), h("button", { "data-k": "save", onclick: openSave }, icon("plus"), "Save something")),
    h("nav", { "aria-label": "Main" }, h("div", {}, ["today", "steal", "lexicon"].map(link)), group("Collection", () => ["library", "books", "ideas", "later"].map(link)),
      cats.length > 0 && group("Categories", () => [(every ? cats : cats.slice(0, 8)).map(([c]) => h("button", { class: "to", "data-k": `c-${c}`, "aria-current": now === "library" && state.category === c && "page", onclick: () => openCategory(c) }, badge(c), h("span", { class: "what" }, c === "?" ? "Unsorted" : c))),
        cats.length > 8 && h("button", { class: "fold", "data-k": "every", onclick: () => (folded[folded.has("every") ? "delete" : "add"]("every"), localStorage.setItem("folded", [...folded].join()), drawSide()) }, folded.has("every") ? "Show fewer" : `Show all ${cats.length}`)]),
      h("div", {}, link("setup"))), looks()];
}
function drawSide() {
  const side = $(".side"), k = side.contains(document.activeElement) && document.activeElement.dataset.k;
  const at = $("nav", side)?.scrollTop || 0;
  side.replaceChildren(...sidebar());
  $("nav", side).scrollTop = at;
  window.look.apply();
  if (k) side.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus();
  const home = { books: "library", ideas: "library", later: "library", setup: "library" };
  const now = PARENT[state.view] || state.view;
  $(".tabbar").replaceChildren(...[["today", "Today"], ["steal", "Steal"], ["save", "Save"], ["library", "Library"], ["lexicon", "Lexicon"]].map(([v, label]) => {
    const on = (home[now] || now) === v;
    return h("button", { "aria-current": on && "page", onclick: () => (v === "save" ? openSave() : openTab(v)) }, v === "save" ? icon("plus", 24) : on ? solid(v, 24) : icon(v, 24), label);
  }));
}
function render(keepScroll) {
  if (state.view === "door") return;
  const y = scrollY;
  const k = $(".page")?.contains(document.activeElement) && document.activeElement.dataset.k;
  if (!$(".page")) {
    root.className = "shell";
    root.replaceChildren(h("aside", { class: "side" }), h("main", {}, h("div", { class: "page" }), h("div", { class: "phone end" }, looks())), h("nav", { class: "tabbar", "aria-label": "Main" }), lift);
  }
  if (state.view !== "library") Object.assign(state, { q: "", category: "", kind: "" });
  lift.hidden = true;
  const out = views[state.view]();
  if (!Array.isArray(out)) return;
  $(".page").replaceChildren(...out.filter(Boolean));
  drawSide();
  if (k) $(`.page [data-k="${CSS.escape(k)}"]`)?.focus();
  scrollTo(0, keepScroll ? y : 0);
}
/** Redraw after a background sync, but never under someone's fingers. */
function refresh() {
  const busy = $("dialog") || state.view === "reader" || [...document.querySelectorAll(".draft")].some((t) => t.value) || document.activeElement?.matches("main textarea, main input, main select") || getSelection().toString();
  if (!busy) render(true);
}

addEventListener("popstate", () => (fromHash(), render()));
addEventListener("keydown", (e) => {
  if ($("dialog[open]") || state.view === "door") return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
  if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) e.preventDefault(), seek();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.view !== "door") sync().then(refresh, (e) => e instanceof SignedOut && door());
});

fromHash();
const known = await load();
if (known) render();
await sync(false, known ? undefined : arriving).then(() => (root.childElementCount && $("main") ? refresh() : render()), (e) => {
  if (e instanceof SignedOut) door();
  else if (!$("main")) root.className = "", root.replaceChildren(h("div", { class: "door" }, h("p", {}, e.message)));
  else toast(e.message);
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
