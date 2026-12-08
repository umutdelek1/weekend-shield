/** Live smoke test after a deploy: npm run smoke [-- https://weekend-shield.vercel.app] */
const base = (process.argv[2] ?? "https://weekend-shield.vercel.app").replace(/\/$/, "");
const checks: [string, (r: Response, body: string) => string | null][] = [
  ["/", (r, b) => (r.ok && b.includes("Weekend Shield") ? null : "home page")],
  ["/app.js", (r, b) => (r.ok && b.includes("signAndSend") ? null : "app.js")],
  ["/vendor/web3.iife.min.js", (r) => (r.ok ? null : "web3 bundle")],
  ["/og.png", (r) => (r.ok && r.headers.get("content-type")?.includes("png") ? null : "og image")],
  ["/api/config", (r, b) => (r.ok && JSON.parse(b).caps?.maxLeverage <= 3 ? null : "config/caps")],
  ["/api/market?symbol=NVDA", (r, b) => { const j = JSON.parse(b); return r.ok && j.markPrice > 0 && j.funding30d?.count > 0 ? null : "market NVDA"; }],
  ["/api/quote?symbol=TSLA&notional=200&leverage=2", (r, b) => (r.ok && /SHORT/.test(JSON.parse(b).summary) ? null : "quote")],
  ["/api/weekend-stats?symbol=SPY&weeks=8", (r, b) => (r.ok && JSON.parse(b).gaps?.length >= 6 ? null : "weekend stats")],
  ["/api/reminder.ics?symbol=NVDA", (r, b) => (r.ok && b.includes("BEGIN:VEVENT") ? null : "ics")],
  ["/api/quote?symbol=NVDA&notional=200&leverage=9", (r) => (r.status === 400 ? null : "leverage cap not enforced")],
];
let fails = 0;
for (const [path, check] of checks) {
  const t = Date.now();
  try {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(30_000) });
    const body = await r.text();
    const err = check(r, body);
    console.log(`${err ? "FAIL" : "PASS"}  ${path}  (${r.status}, ${Date.now() - t} ms)${err ? "  — " + err : ""}`);
    if (err) fails++;
  } catch (e) {
    fails++;
    console.log(`FAIL  ${path}  — ${(e as Error).message}`);
  }
}
console.log(fails ? `\n${fails} FAIL` : "\nAll good.");
process.exit(fails ? 1 : 0);

export {};
