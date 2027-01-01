// Local server: static files plus the same API code that runs on Netlify.
//   npm run dev    uses your real Notion library (.env)
//   npm run demo   uses made-up entries held in memory; sign in with the key "demo-demo-demo-demo-demo"
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./public", import.meta.url));
if (process.argv.includes("--demo")) {
  const { startFakeNotion } = await import("./test/fake-notion.mjs");
  const { demo } = await import("./test/demo-data.mjs");
  const fake = await startFakeNotion();
  for (const [item, content] of demo) fake.seed(item, content);
  Object.assign(process.env, { NOTION_API_URL: fake.url, NOTION_TOKEN: "demo", NOTION_LIBRARY: fake.library, LIBRARY_KEY: "demo-demo-demo-demo-demo" });
} else {
  const env = fileURLToPath(new URL("./.env", import.meta.url));
  if (existsSync(env)) process.loadEnvFile(env);
}
const { handle } = await import("./src/app.mjs");

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".shortcut": "application/octet-stream" };
const CSP = (await readFile(new URL("./netlify.toml", import.meta.url), "utf8")).match(/Content-Security-Policy = "(.+)"/)[1];
const port = Number(process.env.PORT) || 8787;

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
      const out = await handle(request, { waitUntil: (p) => p });
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(Buffer.from(await out.arrayBuffer()));
    }
    const path = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
    const body = await readFile(join(root, path));
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream", "Content-Security-Policy": CSP, "Cache-Control": "no-cache" }).end(body);
  } catch (e) {
    res.writeHead(e.code === "ENOENT" ? 404 : 500).end(e.code === "ENOENT" ? "Not found" : "Error");
  }
}).listen(port, "127.0.0.1", () => console.log(`Swipe File on http://localhost:${port}`));
