import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { bookCover, coverPath } from "../tools/book-cover.mjs";

const mac = { skip: process.platform !== "darwin" && "needs macOS" };
const icon = fileURLToPath(new URL("../public/icon-192.png", import.meta.url));
let dir;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "covers-"));
  const epub = join(dir, "A Book.epub");
  mkdirSync(join(epub, "META-INF"), { recursive: true });
  mkdirSync(join(epub, "OPS/my art"), { recursive: true });
  writeFileSync(join(epub, "META-INF/container.xml"), `<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>`);
  writeFileSync(join(epub, "OPS/book.opf"), `<package><manifest><item id="x" href="my%20art/front.png" media-type="image/png" properties="cover-image"/></manifest></package>`);
  cpSync(icon, join(epub, "OPS/my art/front.png"));
});
after(() => rmSync(dir, { recursive: true, force: true }));
const isJpeg = (b) => b?.[0] === 0xff && b[1] === 0xd8;

test("the cover is found however the book names it", () => {
  const item = (id, href, extra = "") => `<item id="${id}" href="${href}" media-type="image/jpeg" ${extra}/>`;
  assert.equal(coverPath(item("a", "p1.jpg") + item("b", "c.jpg", `properties="cover-image"`), "OEBPS/x.opf"), "OEBPS/c.jpg");
  assert.equal(coverPath(`<meta content="b" name="cover"/>${item("a", "p1.jpg")}${item("b", "../art/c.jpg")}`, "OEBPS/x.opf"), "art/c.jpg");
  assert.equal(coverPath(item("a", "p1.jpg") + item("z", "images/978_cover.jpg"), "x.opf"), "images/978_cover.jpg");
  assert.equal(coverPath(item("a", "p1.jpg"), "x.opf"), "");
  assert.equal(coverPath(item("cover", "../../../etc/c.jpg"), "a/x.opf"), "", "never leaves the book");
});

test("covers come from folder books, zipped books and PDFs", mac, () => {
  const folder = join(dir, "A Book.epub"), zip = join(dir, "Zipped.epub"), pdf = join(dir, "Paper.pdf");
  execFileSync("zip", ["-qr", zip, "."], { cwd: folder });
  execFileSync("sips", ["-s", "format", "pdf", icon, "--out", pdf], { stdio: "ignore" });
  for (const path of [folder, zip, pdf]) assert.ok(isJpeg(bookCover({ id: "A1", path }, dir)), path);
});

test("a book file that's gone falls back to Apple Books' picture, then to nothing", mac, () => {
  const cache = join(dir, "cache");
  mkdirSync(join(cache, "B2"), { recursive: true });
  execFileSync("sips", ["-s", "format", "heic", "-z", "500", "300", icon, "--out", join(cache, "B2/B2|1|300|500|0.heic")], { stdio: "ignore" });
  writeFileSync(join(cache, "B2/B2|1|900|900|0.heic"), "square, so never picked");
  assert.ok(isJpeg(bookCover({ id: "B2", path: "/nowhere.epub" }, cache)));
  assert.equal(bookCover({ id: "C3", path: "/nowhere.epub" }, cache), null);
  assert.equal(bookCover({ id: "../B2", path: "" }, cache), null);
});
