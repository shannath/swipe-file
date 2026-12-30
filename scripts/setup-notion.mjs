// Creates the "Swipe File" database in Notion and writes its id to .env.
// Safe to re-run: an existing library keeps everything and only gains columns it lacks.
//
//   npm run setup                         reads NOTION_TOKEN and NOTION_PARENT_PAGE from .env
//   node --env-file=<other .env> scripts/setup-notion.mjs     borrows them from another project
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { notion, SCHEMA } from "../src/notion.mjs";

const FILE = new URL("../.env", import.meta.url);
if (existsSync(FILE)) process.loadEnvFile(FILE);
const { NOTION_TOKEN, NOTION_PARENT_PAGE } = process.env;
if (!NOTION_TOKEN || (!NOTION_PARENT_PAGE && !process.env.NOTION_LIBRARY)) {
  console.error("Set NOTION_TOKEN and NOTION_PARENT_PAGE in .env first (see .env.example).");
  process.exit(1);
}
const parent = NOTION_PARENT_PAGE?.match(/[0-9a-f]{32}(?=$|[?#])|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0];
if (!parent && !process.env.NOTION_LIBRARY) {
  console.error("NOTION_PARENT_PAGE doesn't look like a Notion page link.");
  process.exit(1);
}

const save = {};
if (!process.env.NOTION_LIBRARY) {
  const db = await notion("/databases", {
    method: "POST",
    body: {
      parent: { type: "page_id", page_id: parent },
      title: [{ type: "text", text: { content: "Swipe File" } }],
      icon: { type: "emoji", emoji: "🖍️" },
      initial_data_source: { properties: SCHEMA },
    },
  });
  save.NOTION_LIBRARY = db.data_sources[0].id;
  console.log("Created the Swipe File database in Notion.");
} else {
  const path = `/data_sources/${process.env.NOTION_LIBRARY}`;
  const { properties } = await notion(path);
  const missing = Object.fromEntries(Object.entries(SCHEMA).filter(([name]) => !properties[name]));
  // Notion refuses to look for a type it hasn't seen, so new ones are added next to those already there.
  const types = properties.Type?.select?.options || [];
  const unseen = SCHEMA.Type.select.options.filter((o) => !types.some((t) => t.name === o.name));
  if (properties.Type && unseen.length) missing.Type = { select: { options: [...types.map(({ id, name, color }) => ({ id, name, color })), ...unseen] } };
  if (Object.keys(missing).length) await notion(path, { method: "PATCH", body: { properties: missing } });
  console.log(Object.keys(missing).length ? `Added to or updated in your library: ${Object.keys(missing).join(", ")}.` : "Library already up to date.");
}
if (!process.env.LIBRARY_KEY) save.LIBRARY_KEY = randomBytes(18).toString("base64url");

let env = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
for (const [k, v] of Object.entries(save)) {
  env = new RegExp(`^${k}=.*$`, "m").test(env) ? env.replace(new RegExp(`^${k}=.*$`, "m"), `${k}=${v}`) : `${env.trimEnd()}\n${k}=${v}\n`;
}
if (Object.keys(save).length) {
  writeFileSync(FILE, env.trimStart(), { mode: 0o600 });
  console.log(`Wrote ${Object.keys(save).join(" and ")} to .env. LIBRARY_KEY is what you sign in with; keep it private.`);
}
