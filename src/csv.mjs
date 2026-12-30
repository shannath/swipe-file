// Turns exported lists of X bookmarks and YouTube videos into library items.
import { createHash } from "node:crypto";
import { cleanUrl } from "./parse.mjs";

export function parseCsv(input) {
  const s = input.replace(/^\ufeff/, "");
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  const [head = [], ...body] = rows.filter((r) => r.some((x) => x.trim()));
  const names = head.map((x) => x.toLowerCase().replace(/[^a-z]+/g, " ").trim());
  return body.map((r) => Object.fromEntries(names.map((n, i) => [n, (r[i] || "").trim()])));
}

const pick = (row, ...words) => {
  for (const w of words) {
    const key = Object.keys(row).find((k) => k === w) || Object.keys(row).find((k) => k.split(" ").includes(w));
    if (key && row[key]) return row[key];
  }
  return "";
};
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 24);
const videoId = (url) => url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/live\/)([\w-]{11})(?![\w-])/)?.[1] || "";
const base = { status: "Kept", star: false };
/** Your own filing, if the list has columns for it. */
const filed = (row) => ({ category: pick(row, "category"), tags: pick(row, "tags").split(",").map((t) => t.trim()).filter(Boolean) });

export function fromX(row) {
  const url = cleanUrl(pick(row, "link", "url"));
  const handle = pick(row, "handle", "username").replace(/^@/, "");
  const author = pick(row, "author", "name") || handle;
  const text = pick(row, "text");
  const at = Date.parse(pick(row, "date"));
  const id = url.match(/\/status\/(\d+)/)?.[1];
  return { ...base, ...filed(row), title: text, type: "Tweet", text: "", note: pick(row, "note", "notes"), url, source: "x.com", author, from: "X",
    saved: Number.isNaN(at) ? "" : new Date(at).toISOString(), ext: `x:${id || hash(handle + text)}`, topic: pick(row, "topic") };
}

/** A post's own words, or nothing when it is only a link or a picture. The list's summary stays as the title. */
export function ownWords(text = "") {
  const words = text.replace(/(\s*(https?:\/\/t\.co\/\S+|pic\.(twitter|x)\.com\/\S+))+\s*$/, "").trim();
  return words.replace(/https?:\/\/\S+/g, "").trim().length < 15 ? "" : words;
}

export function fromYouTube(row) {
  const id = videoId(pick(row, "link", "url"));
  const title = pick(row, "title");
  const author = pick(row, "channel", "author");
  return { ...base, ...filed(row), title, type: "Video", text: pick(row, "summary", "description"), note: pick(row, "note", "notes"), url: id ? `https://www.youtube.com/watch?v=${id}` : "",
    source: "YouTube", author, from: "YouTube", saved: "", ext: `yt:${id || hash(title + author)}`, topic: pick(row, "topic"),
    ...(id && { image: { type: "external", name: "image", external: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } } }) };
}
