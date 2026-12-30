import { handle } from "../../src/app.mjs";

export default (req, context) => handle(req, { waitUntil: (p) => context.waitUntil(p) });

export const config = { path: "/api/*" };
