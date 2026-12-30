import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { isTweet, isVideo } from "./parse.mjs";

const MAX_BYTES = 3_000_000;
const UA = "Mozilla/5.0 (compatible; SwipeFile/1.0; personal reading library)";

function isPrivate(hostname) {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || /\.(localhost|local|internal)$/.test(h) || h.includes(":")) return true;
  const ip = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128);
}

async function get(url, accept) {
  const signal = AbortSignal.timeout(12_000);
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || isPrivate(u.hostname)) throw new Error("Address not allowed");
    const res = await fetch(u, { redirect: "manual", signal, headers: { "User-Agent": UA, Accept: accept } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location"), u).href;
      continue;
    }
    if (!res.ok) throw new Error(`Page returned ${res.status}`);
    const chunks = [];
    let size = 0;
    for await (const c of res.body) {
      size += c.length;
      if (size > MAX_BYTES) break;
      chunks.push(c);
    }
    return { url, type: res.headers.get("content-type") || "", body: Buffer.concat(chunks) };
  }
  throw new Error("Too many redirects");
}

/** The bytes of a picture, so it can be kept even if the original site takes it down. */
export async function fetchImage(url) {
  const { type, body } = await get(url, "image/*");
  const kind = type.split(";")[0].trim();
  return /^image\/(png|jpeg|webp|gif)$/.test(kind) && body.length && body.length < MAX_BYTES ? { type: kind, body } : null;
}

const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();

export async function extract(url) {
  if (isTweet(url)) return tweet(url);
  if (isVideo(url)) return video(url);
  const page = await get(url, "text/html,application/xhtml+xml,image/*;q=0.8");
  if (page.type.startsWith("image/")) return { image: page.url, type: "Image" };
  if (!/html/.test(page.type)) return {};
  const charset = page.type.match(/charset=["']?([\w-]+)/i)?.[1] || "utf-8";
  let html;
  try {
    html = new TextDecoder(charset).decode(page.body);
  } catch {
    html = page.body.toString("utf8");
  }
  return fromHtml(html, page.url);
}

async function tweet(url) {
  const { body } = await get(`https://publish.twitter.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(url)}`, "application/json");
  const data = JSON.parse(body.toString("utf8"));
  const { document } = parseHTML(`<html><body>${data.html}</body></html>`);
  const p = document.querySelector("blockquote p");
  p?.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return { title: `${data.author_name} on X`, author: data.author_name, source: "x.com", text: p?.textContent.trim() || "" };
}

async function video(url) {
  const { body } = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, "application/json");
  const d = JSON.parse(body.toString("utf8"));
  return { title: d.title, author: d.author_name, source: "YouTube", image: d.thumbnail_url };
}

export function fromHtml(html, url) {
  const { document } = parseHTML(html);
  const meta = (...names) => {
    for (const n of names) {
      const v = document.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.getAttribute("content");
      if (v) return squash(v);
    }
    return "";
  };
  const absolute = (src) => {
    try {
      const u = new URL(src, url);
      return /^https?:$/.test(u.protocol) && u.href.length < 2000 ? u.href : "";
    } catch {
      return "";
    }
  };
  const image = meta("og:image", "og:image:url", "twitter:image");
  const out = {
    title: meta("og:title", "twitter:title") || squash(document.querySelector("title")?.textContent),
    author: meta("author", "article:author").replace(/^https?:.*/, ""),
    source: meta("og:site_name"),
    description: meta("og:description", "description"),
    image: image ? absolute(image) : "",
    content: [],
  };
  try {
    const article = new Readability(document, { charThreshold: 400 }).parse();
    if (article?.content) {
      out.content = blocksFrom(parseHTML(`<html><body>${article.content}</body></html>`).document.body);
      out.author ||= squash(article.byline).slice(0, 200);
    }
  } catch {
    // A page we can't read is still worth saving as a link.
  }
  return out;
}

const KIND = { H1: "h", H2: "h", H3: "h", H4: "h", LI: "li", BLOCKQUOTE: "q", P: "p", PRE: "p" };
export function blocksFrom(root) {
  const out = [];
  const INLINE = /^(A|ABBR|B|CITE|CODE|EM|FONT|I|MARK|Q|S|SMALL|SPAN|STRONG|SUB|SUP|TIME|U)$/;
  const HOLDS_BLOCKS = "p,h1,h2,h3,h4,li,blockquote,pre,div,table";
  const walk = (node) => {
    // Older pages put text straight into a <div> or <font>, split by <br><br>. Gather those runs as paragraphs.
    let run = "";
    const flush = () => {
      for (const part of run.split(/\n\s*\n/)) if (squash(part)) out.push({ t: "p", s: squash(part).slice(0, 8000) });
      run = "";
    };
    for (const el of node.childNodes || []) {
      if (el.nodeType === 3) run += el.textContent.replace(/\s+/g, " ");
      else if (el.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(el.tagName)) continue;
      else if (el.tagName === "BR") run += "\n";
      else if (INLINE.test(el.tagName) && !el.querySelector(`br,${HOLDS_BLOCKS}`)) run += el.textContent;
      else {
        flush();
        const t = KIND[el.tagName];
        const s = t && (el.tagName === "PRE" ? el.textContent.trim() : squash(el.textContent));
        if (s) out.push({ t, s: s.slice(0, 8000) });
        else if (!t) walk(el);
      }
    }
    flush();
  };
  walk(root);
  return out.slice(0, 600);
}

/** A "start … end" highlight only carries its edges, so recover the middle from the article. */
export function fillFragment({ start, end }, content = []) {
  const all = content.map((b) => b.s).join("\n\n");
  const flat = all.toLowerCase();
  const a = flat.indexOf(start.toLowerCase());
  const b = a < 0 ? -1 : flat.indexOf(end.toLowerCase(), a + start.length);
  return b < 0 || b - a > 8000 ? "" : all.slice(a, b + end.length);
}
