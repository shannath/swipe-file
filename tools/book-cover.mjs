// Finds the real cover of a book you own: the one inside the book file, else the one Apple Books drew
// for it, else the first page of a PDF. Everything is read from this Mac, nothing is looked up online.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

const WIDTH = 480; // sharp on a phone, small enough to load at once
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"], timeout: 20_000, maxBuffer: 64 * 1024 * 1024 });
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1] || "";
const text = (s) => s.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');

/** Where an EPUB's package file says the cover picture is. */
export function coverPath(opf, opfPath) {
  const items = (opf.match(/<(?:\w+:)?item\s[^>]*>/gi) || []).map((t) => ({ id: attr(t, "id"), href: text(attr(t, "href")), type: attr(t, "media-type"), props: attr(t, "properties") }));
  const named = attr((opf.match(/<(?:\w+:)?meta\s[^>]*>/gi) || []).find((t) => attr(t, "name") === "cover") || "", "content");
  const pictures = items.filter((i) => /^image\/(jpe?g|png|gif|webp)$/i.test(i.type));
  const hit = pictures.find((i) => /(^|\s)cover-image(\s|$)/.test(i.props)) || pictures.find((i) => named && i.id === named) || pictures.find((i) => /cover/i.test(`${i.id} ${i.href}`));
  if (!hit) return "";
  const path = posix.normalize(posix.join(posix.dirname(opfPath), decodeURIComponent(hit.href)));
  return path.startsWith("..") || path.startsWith("/") ? "" : path;
}

/** Apple Books keeps some EPUBs as folders and some as zip files. */
function fromEpub(path) {
  const get = statSync(path).isDirectory() ? (name) => readFileSync(join(path, name)) : (name) => run("unzip", ["-p", path, name.replace(/[[\]*?\\]/g, "\\$&")]);
  const opfPath = text(get("META-INF/container.xml").toString().match(/full-path\s*=\s*["']([^"']+)/)[1]);
  const cover = coverPath(get(opfPath).toString(), opfPath);
  return cover && get(cover);
}

/** Apple Books' own picture of the cover. Its small square ones are for widgets, so those don't count. */
function fromCache(dir, id) {
  const files = readdirSync(join(dir, id)).map((f) => [f, ...(f.match(/\|(\d+)\|(\d+)\|\d+\.heic$/) || []).slice(1).map(Number)])
    .filter(([, w, h]) => w >= 200 && h > w).sort((a, b) => b[1] - a[1]);
  return files.length && readFileSync(join(dir, id, files[0][0]));
}

function fromPdf(path, tmp) {
  run("qlmanage", ["-t", "-s", "900", "-o", tmp, path]);
  const made = readdirSync(tmp).find((f) => f.endsWith(".png"));
  return made && readFileSync(join(tmp, made));
}

/** A JPEG of the book's cover, or null when it has none. */
export function bookCover({ id, path }, cacheDir) {
  const tmp = mkdtempSync(join(tmpdir(), "cover-"));
  const pdf = /\.pdf$/i.test(path || "");
  const ways = [() => path && !pdf && existsSync(path) && fromEpub(path), () => /^[\w-]+$/.test(id) && fromCache(cacheDir, id), () => pdf && existsSync(path) && fromPdf(path, tmp)];
  try {
    for (const way of ways) {
      try {
        const found = way();
        if (!found?.length) continue;
        const [from, to] = [join(tmp, "in"), join(tmp, "out.jpg")];
        writeFileSync(from, found);
        const width = Number(run("sips", ["-g", "pixelWidth", from]).toString().match(/pixelWidth: (\d+)/)?.[1]);
        if (!(width >= 120)) continue;
        run("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "78", ...(width > WIDTH ? ["--resampleWidth", String(WIDTH)] : []), from, "--out", to]);
        return readFileSync(to);
      } catch {
        // A damaged or missing file only means trying the next place.
      }
    }
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
