// Turns the messy things people share into { url, title, text, source, author, type }.

const TRACKING = /^(utm_.+|fbclid|gclid|igshid|igsh|mc_cid|mc_eid|ref_src|ref_url|_hsenc|_hsmi|si)$/i;
const URL_RE = /https?:\/\/[^\s<>"“”]+/i;

export function cleanUrl(raw) {
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return "";
  }
  if (!/^https?:$/.test(u.protocol)) return "";
  u.username = u.password = "";
  if (/^(www\.|mobile\.)?(twitter|x)\.com$/.test(u.hostname)) {
    u.hostname = "x.com";
    if (/\/status\/\d+/.test(u.pathname)) u.search = "";
  }
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = u.hash.replace(/:~:.*$/, "");
  return u.href.replace(/#$/, "");
}

export const isTweet = (url) => /^https:\/\/x\.com\/[^/]+\/status\/\d+/.test(url || "");
export const isVideo = (url) => /^https:\/\/((www|m)\.)?(youtube\.com\/(watch|shorts|live)|youtu\.be\/)/.test(url || "");
export const siteName = (url) => {
  try {
    return new URL(url).hostname.replace(/^(www|m|mobile)\./, "");
  } catch {
    return "";
  }
};

/** "Copy link with highlight" puts the passage in the URL: #:~:text=[prefix-,]start[,end][,-suffix] */
export function textFragment(url) {
  const m = String(url || "").match(/:~:text=([^&\s]+)/);
  if (!m) return null;
  const decode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const parts = m[1].split(",").filter((p) => !p.endsWith("-") && !p.startsWith("-")).map(decode);
  return parts[0] ? { start: parts[0], end: parts[1] || "" } : null;
}

/** Apple Books appends the book, author and a copyright line to anything you share. */
export function booksExcerpt(raw) {
  const m = String(raw || "").match(/^([\s\S]+?)\n+\s*Excerpt From:?[ \t]*\n?([\s\S]*)$/);
  if (!m) return null;
  const lines = m[2].split("\n").map((l) => l.trim())
    .filter((l) => l && !/^https?:\/\//.test(l) && !/protected by copyright/i.test(l));
  let [source = "", author = ""] = lines;
  const old = source.match(/^(.*?)\.\s*[“"](.+?)\.?[”"]/); // older format: Author. “Title.” iBooks.
  if (old) [, author, source] = old;
  return { text: unquote(m[1]), source: source.replace(/[“”"]/g, "").trim(), author };
}

export const unquote = (s) => {
  const t = String(s || "").trim();
  const m = t.match(/^[“"]([\s\S]*)[”"]$/);
  return m && !/[“”"]/.test(m[1]) ? m[1].trim() : t;
};

const tidy = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\u00a0\u200b]/g, " ").replace(/\n{3,}/g, "\n\n").trim();

/**
 * `text` is an explicit highlight. `shared` is whatever an app put in the share sheet,
 * so it still has to be sorted into link, title and highlight.
 */
export function parseCapture(body) {
  let shared = tidy(body.shared);
  let text = tidy(body.text) || tidy(body.selection);
  let title = tidy(body.title).slice(0, 500);
  let source = tidy(body.source);
  let author = tidy(body.author);
  let rawUrl = tidy(body.url).match(URL_RE)?.[0] || "";

  const book = booksExcerpt(text || shared);
  if (book) return { url: "", title: book.source, text: book.text, source: book.source, author: book.author, type: "Highlight" };

  if (shared) {
    const found = shared.match(URL_RE)?.[0] || "";
    rawUrl ||= found;
    const rest = tidy(found ? shared.replace(found, " ") : shared);
    if (rest && !text) {
      const quoted = /^[“"][\s\S]{12,}[”"]$/.test(rest);
      const long = rest.split(/\s+/).length >= 14;
      if (!rawUrl || quoted || long) text = unquote(rest);
      else title ||= rest.slice(0, 300);
    }
  }

  const fragment = textFragment(rawUrl);
  const url = cleanUrl(rawUrl);
  if (fragment && !text) text = fragment.end ? `${fragment.start} … ${fragment.end}` : fragment.start;

  // Gmail tabs read "Subject - you@gmail.com - Gmail"; keep just the subject.
  title = title.replace(/\s+-\s+\S+@\S+\s+-\s+.*$/, "").replace(/^\(\d+\)\s+/, "");
  const type = body.image && !text && body.type !== "Page" ? "Image" : text ? "Highlight" : isTweet(url) ? "Tweet" : isVideo(url) ? "Video" : "Page";
  return { url, title, text, source: source || siteName(url), author, type, fragment: fragment?.end ? fragment : null };
}
