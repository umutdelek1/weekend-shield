/** Vercel serverless entry. Bundled by `npm run build:vercel` into api/index.mjs (static files are served from web/). */
import { loadConfig } from "./config.js";
import { createRequestHandler, prodDeps } from "./server.js";

export default createRequestHandler(prodDeps(loadConfig()));
