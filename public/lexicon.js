// The thinking behind the Lexicon tab, kept apart from the page so it can be tested.
// It follows Joseph Tsar's idea: most words you know sit in a deep lexicon you only recognise,
// and using one again and again, about 38 times by his count, moves it to the surface where you reach for it.
export const TARGET = 38;
const DAY = 86_400_000;

const literal = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/['’]/g, "['’]").replace(/\s+/g, "\\s+");
const edge = (body, flags) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, flags);
/** Finds a word in its everyday forms: lucid, lucidly; articulate, articulated. In a pattern like "not X but Y", X and Y stand for anything. */
export function pattern(word, flags = "giu") {
  const parts = word.trim().split(/\s+/);
  const blank = (p) => /^(?:[XYZ]|…|\.{3})$/.test(p);
  if (parts.length > 1 && parts.some(blank)) return edge(parts.map((p) => (blank(p) ? "[^.!?]+?" : literal(p))).join("\\s+"), flags);
  const w = word.trim().toLowerCase();
  if (!/^[\p{L}]{3,}$/u.test(w)) return edge(literal(w), flags);
  if (/[^aeiou]y$/.test(w)) return edge(`${w.slice(0, -1)}(?:y|ies|ied|ier|iest|ily|iness|ying)`, flags);
  if (/e$/.test(w)) return edge(`${w.slice(0, -1)}(?:e|es|ed|er|est|ing|ely|eness|y)`, flags);
  return edge(`${w}(?:s|es|ed|er|est|ing|ly|ness)?`, flags);
}
export const contains = (text, word) => pattern(word, "iu").test(text || "");

/** The sentence around some selected words. */
export function sentenceOf(text, picked) {
  const at = text.indexOf(picked);
  if (at < 0) return "";
  const parts = text.split(/(?<=[.!?…]["”’)]?)\s+|\n+/);
  let from = 0;
  for (const p of parts) {
    from = text.indexOf(p, from);
    if (at < from + p.length) return p.trim().slice(0, 1500);
    from += p.length;
  }
  return "";
}

/** Text as [plain, found, plain, found…], so the page can blank or mark the finds. */
export function split(text, regex) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(regex)) {
    out.push(text.slice(from, m.index), m[0]);
    from = m.index + m[0].length;
  }
  return [...out, text.slice(from)];
}
/** A sentence that uses the word, taking a different one as you go. */
export function context(word) {
  const options = [...(word.text || "").split(/\n\n+/), word.example || ""].filter((s) => s && contains(s, word.title));
  return options[(word.uses || 0) % (options.length || 1)] || "";
}

const dayOf = (d) => new Date(d).toLocaleDateString("en-CA");
export const usedToday = (w, now = Date.now()) => Boolean(w.reviewed) && dayOf(w.reviewed) === dayOf(now);
/** Words come back daily at first, then every few days, and never less than weekly until they surface. */
const dueAt = (w) => Date.parse(w.reviewed) + Math.min(Math.ceil((w.uses || 1) / 3), 7) * DAY - DAY / 2;
/** Today's words: the ones most overdue, with room kept for one you haven't tried yet. */
export function pickToday(words, count = 3, now = Date.now()) {
  const open = words.filter((w) => (w.uses || 0) < TARGET && !usedToday(w, now));
  const due = open.filter((w) => w.reviewed && dueAt(w) <= now).sort((a, b) => dueAt(a) - dueAt(b));
  const fresh = open.filter((w) => !w.reviewed).sort((a, b) => a.saved.localeCompare(b.saved));
  const some = [...due.slice(0, fresh.length ? count - 1 : count)];
  return [...some, ...fresh.slice(0, count - some.length)].map((w) => w.id);
}

// Phrases so worn that they come out by themselves. Joseph Tsar publishes his own index of these.
const DEAD = `at the end of the day|across the board|deep dive|low-hanging fruit|low hanging fruit|think outside the box|on the same page|move the needle|circle back|touch base|get the ball rolling|the ball is in your court|ball in your court|take it to the next level|to the next level|secret sauce|big picture|in a nutshell|right off the bat|off the bat|best of both worlds|it is what it is|it goes without saying|needless to say|to be honest|to say the least|at this point in time|time will tell|only time will tell|for all intents and purposes|bite the bullet|piece of cake|rocket science|spill the beans|avoid like the plague|blood, sweat and tears|blood, sweat, and tears|in this day and age|when all is said and done|last but not least|the fact of the matter|hit the ground running|game changer|game-changer|win-win|no-brainer|tip of the iceberg|on my radar|achilles heel|ins and outs|pursue that avenue|best bet|in terms of|me personally|in my opinion|elephant in the room|back to square one|think about it`.split("|");
const FILLERS = `um|uh|umm|uhh|you know|i mean|sort of|kind of|kinda|sorta|basically|literally|actually|honestly|like i said|or whatever|and stuff|stuff like that`.split("|");
const longest = (list) => [...list].sort((a, b) => b.length - a.length);
const DEAD_RE = edge(longest(DEAD).map(literal).join("|"), "giu");
const FILLER_RE = edge(longest(FILLERS).map(literal).join("|"), "giu");
const each = (text, regex) => [...text.matchAll(regex)].map((m) => ({ at: m.index, end: m.index + m[0].length, text: m[0] }));

/** Reads something you said or wrote: worn phrases, fillers, plain words you own a better one for, and lexicon words you used. */
export function read(text, words) {
  const found = [
    ...each(text, DEAD_RE).map((f) => ({ ...f, kind: "dead" })),
    ...words.flatMap((w) => each(text, pattern(w.title)).map((f) => ({ ...f, kind: "own", word: w }))),
    ...words.flatMap((w) => (w.instead || "").split(/[,;]/).map((s) => s.trim()).filter((s) => s.length > 2)
      .flatMap((s) => each(text, pattern(s)).map((f) => ({ ...f, kind: "swap", word: w })))),
    ...each(text, FILLER_RE).map((f) => ({ ...f, kind: "filler" })),
  ];
  const rank = { own: 0, dead: 1, swap: 2, filler: 3 };
  const kept = [];
  for (const f of found.sort((a, b) => rank[a.kind] - rank[b.kind])) if (!kept.some((k) => f.at < k.end && k.at < f.end)) kept.push(f);
  kept.sort((a, b) => a.at - b.at);
  const parts = [];
  let from = 0;
  for (const f of kept) {
    parts.push({ text: text.slice(from, f.at) }, f);
    from = f.end;
  }
  parts.push({ text: text.slice(from) });
  return { parts, used: [...new Set(kept.filter((f) => f.kind === "own").map((f) => f.word))], count: (kind) => kept.filter((f) => f.kind === kind).length };
}
