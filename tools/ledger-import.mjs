// Copies highlights from the older Ledger database into the library. Ledger is left untouched.
//   npm run ledger -- --dry-run     show what would be copied
//   npm run ledger                  copy what isn't there yet
import { existsSync } from "node:fs";
import { copyLedger, findLedger, readLedger } from "../src/ledger.mjs";

const env = new URL("../.env", import.meta.url);
if (existsSync(env)) process.loadEnvFile(env);
const found = await findLedger();
if (!found.length) {
  console.log("Your Notion integration can't see a Ledger database. In Notion, open it, then ••• → Connections → add the integration.");
  process.exit(1);
}
for (const { id, name } of found) {
  const items = await readLedger(id);
  console.log(`${name}: ${items.length} highlights, ${items.filter((i) => i.note).length} with notes`);
  if (process.argv.includes("--dry-run")) continue;
  const { SWIPE_SITE, LIBRARY_KEY } = process.env;
  // With the live address set, Claude files them there; otherwise keywords do.
  const classify = SWIPE_SITE && (async (batch) => {
    const res = await fetch(`${new URL(SWIPE_SITE).origin}/api/classify`, { method: "POST", headers: { Authorization: `Bearer ${LIBRARY_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ items: batch }) });
    if (!res.ok) throw new Error(`The library answered ${res.status}`);
    return (await res.json()).results;
  });
  const { saved, skipped } = await copyLedger(items, { ...(classify && { classify }), onSaved: (n, of) => process.stdout.write(`\rCopied ${n} of ${of}`) });
  console.log(`\nDone. ${saved} copied, ${skipped} already there.`);
}
