import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// One long random key (LIBRARY_KEY) opens the library. Browsers trade it for an
// HttpOnly cookie; the extension, iPhone shortcut and Books sync send it as a bearer token.
const COOKIE = "swipe";
const YEAR = 60 * 60 * 24 * 365;

const digest = (s) => createHash("sha256").update(String(s)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

function key() {
  const k = process.env.LIBRARY_KEY;
  if (!k || k.length < 20) throw new Error("LIBRARY_KEY is missing or too short. Run `npm run setup`.");
  return k;
}
const session = () => createHmac("sha256", key()).update("session-v1").digest("hex");

export const checkKey = (candidate) => same(String(candidate || "").trim(), key());

export function isSignedIn(req) {
  const bearer = (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (bearer) return checkKey(bearer[1]);
  const cookie = (req.headers.get("cookie") || "").match(/(?:^|;\s*)swipe=([^;]+)/);
  return Boolean(cookie && same(cookie[1], session()));
}

const attrs = "Path=/; HttpOnly; Secure; SameSite=Strict";
export const signInCookie = () => `${COOKIE}=${session()}; Max-Age=${YEAR}; ${attrs}`;
export const signOutCookie = () => `${COOKIE}=; Max-Age=0; ${attrs}`;
