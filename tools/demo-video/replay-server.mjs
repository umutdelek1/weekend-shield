// Serves the real web/ UI with API responses captured live from weekend-shield.vercel.app (Dec 8 2026 13:56 UTC).
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname, normalize } from "node:path";
const WEB = "/home/claude/weekend-shield/web", CAP = "/home/claude/demo-video/captured";
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const j = (res, body, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
const cap = (f) => readFileSync(join(CAP, f), "utf8");
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), s = (u.searchParams.get("symbol") || "").toUpperCase();
  switch (u.pathname) {
    case "/api/config": return j(res, { caps: { maxNotionalUsd: 2000, maxLeverage: 3 }, allowedSymbols: ["NVDA","TSLA","AAPL","SPY","QQQ","GOOGL"], demoMode: true });
    case "/api/market": return existsSync(join(CAP, `market-${s}.json`)) ? j(res, cap(`market-${s}.json`)) : j(res, { error: "not captured" }, 502);
    case "/api/weekend-stats": return j(res, cap(`stats-${s}.json`));
    case "/api/quote": return j(res, cap(`quote-NVDA.json`));
    case "/api/replay": {
      const gap = JSON.parse(cap(`market-${s}.json`)).lastWeekendGap, v = +u.searchParams.get("value"), r = +u.searchParams.get("ratio");
      const unhedged = v * gap.gapPct / 100, hedgePnl = -v * r * gap.gapPct / 100;
      return j(res, { gap, unhedged, hedged: unhedged + hedgePnl, hedgePnl });
    }
    case "/api/doctor": return j(res, cap("doctor.json"));
  }
  const rel = normalize(u.pathname === "/" ? "/index.html" : u.pathname);
  const f = join(WEB, rel);
  if (!f.startsWith(WEB) || !existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" });
  res.end(readFileSync(f));
}).listen(8833, () => console.log("replay up"));
