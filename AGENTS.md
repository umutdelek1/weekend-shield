# AGENTS.md — handoff for any AI agent or developer picking this up

Read this first. It is the single source of truth for status, rules and next steps.

## 1. What this is
**Weekend Shield**: a mobile web page, opened in Solflare's in-app browser, that lets someone who holds tokenized US stocks on Solana (xStocks: NVDAx, TSLAx, AAPLx, SPYx, QQQx, GOOGLx) hedge the weekend / earnings gap. It opens a small low-leverage isolated **short** on the matching **Phoenix Perpetuals** equity perp. The user signs every transaction in their wallet. The server never holds keys.

Built for the **Solana Foundation "Perps and Prediction Markets" hackathon** (global). The judges ask: *could this be a real product people will actually use?* (real user and problem, working end-to-end demo, why Solana, execution quality). Partners: Phoenix, Solflare, World.
**Deadline: Dec 8 2026, 16:00 ET (21:00 UTC).**

## 2. Current status (Dec 8 2026, ~14:10 Istanbul)
| Area | Status |
|---|---|
| Live app | **https://weekend-shield.vercel.app** (Vercel project `weekend-shield`, team `umut-28c4`, auto-deploys every push to `main`) |
| Code | `npx tsc --noEmit -p .` clean. `npx vitest run`: **74/74 pass**. **Always `git pull` first** (Claude also pushed to `main` on Dec 8) |
| Live verification (mainnet, via `/api/doctor?sample=1`) | **0 FAIL.** RPC, the six mints, Phoenix markets (`NVDA`, `TSLA`, … plain symbols, status `active`), funding (1h, timestamps in s, positive = longs pay shorts), candles (ms, mark fields, 8/8 weekends), trader snapshot, position history. **On-chain simulations with a real Phoenix account:** $10 isolated hedge ✅ would succeed (~0.75M CU, 670 B); reduce-only close ✅ would succeed (cross ~0.36M CU; **isolated close + margin sweep ✅**); $1 deposit builds and runs up to the balance check (the sample wallet had no USDC) |
| Product (Dec 8 eve) | Backtest 'hedge every weekend' (core.backtestWeekends, mirrored in app.js, live with sliders; per-weekend funding from 60 d paged history, taker fee, liquidation at weekend high); 'protection pays you' funding badge; earnings preset + after-gap close reminder (`kind=earnings-close`); dark design with hero showing last weekend's real gaps |
| Hardening (Dec 8 pm) | Wallet-free live preview with a quote button (no tx); Phantom/Backpack provider detection; OG image + favicon; weekday close nudge (only for hedges opened before the last Monday open, via position history `openedAt`); wide-basis (>2%) warning; plain-language wallet/chain errors; share receipt on X; market data cached (15 s in memory + Vercel edge `s-maxage`); UI waits for on-chain confirmation (`/api/status`); security headers (frame-ancestors none etc., deliberately no script-src so wallet injection keeps working) |
| Bugs found by live checks and fixed | (1) snapshot positions come as signed `basePositionLots`, not `basePositionUnits`; (2) the close tx needed a compute-budget ix (200k default too low); (3) isolated orders need `allowCrossAndIsolatedForAsset` when a cross position exists; (4) `api.mainnet-beta` returns 429 to Vercel IPs, so `rpcCall` now falls back RPC_URL → RPC_FALLBACKS → publicnode → mainnet-beta; (5) the Phoenix API can return 429, so calls go through `withRetry` (3 tries, backoff) |
| Not yet done by a human | A real **signed** hedge and close with the owner's wallet, then the receipt, the video and the submission |
| xStock mints | Verified on chain (Token-2022), Jupiter prices OK (GOOGLx has no Jupiter price; the mark price is used as fallback) |
| UI | Checked with Playwright and sample data (`docs/*.png` = **sample data, not real results**) |
| Docs | README (EN), BENIOKU.md (TR), YAPILACAKLAR.md (shared checklist), SUBMISSION.md (form copy), VIDEO_SCRIPT.md |

## 3. Immediate next steps (in order)
> The full shared checklist for the owner (Umut) and the agent, with who does what, is **`YAPILACAKLAR.md`** (Turkish). Keep its checkboxes up to date. Ready-made per-step task messages: **`T3_GOREVLER.md`**.

1. `npm install && npm test`
2. **https://weekend-shield.vercel.app/doctor.html** (or `npm run doctor -- <WALLET_ADDRESS>`) checks every live assumption against mainnet and writes `doctor-report.txt`:
   - RPC and the six mints (exist, Token-2022, Jupiter price)
   - Phoenix market symbols and status strings, orderbook mid, perp/xStock basis
   - funding (units, interval, sign) and 60 days of 1h candles
   - wallet holdings, Phoenix account, position-history API
   - **on-chain simulation** of a $1 deposit and a $10 hedge (nothing is signed or sent)
3. Fix every FAIL/WARN. Likely spots are listed in §6.
4. Live test: hold a little NVDAx and about $20 USDC in the wallet, with a Phoenix account created once at phoenix.trade. Open `https://solflare.com/ul/v1/browse/https%3A%2F%2Fweekend-shield.vercel.app?ref=https%3A%2F%2Fweekend-shield.vercel.app` on the phone (no Vercel: `npm start` + `cloudflared tunnel`) → hedge about $10–20 → close it → open the receipt page and copy its URL.
5. Record the video (`VIDEO_SCRIPT.md`), fill `SUBMISSION.md` placeholders (video URL, receipt URL, traction lines), submit **by 21:00 Istanbul (18:00 UTC) as the internal target; the hard deadline is 16:00 ET = 21:00 UTC = 00:00 Istanbul**.

## 4. Hard rules (do not break)
- **The server never signs and never holds a key.** It only builds unsigned v0 transactions (`src/tx.ts`) and relays already-signed ones (`/api/send`).
- **No naked shorts.** `buildHedge` re-reads the wallet's xStock balance. It refuses a hedge larger than the holding (2% slack), and hedges already open on the same market count against the holding. Keep both checks.
- **No stop-loss on the hedge, by design.** A stop would remove protection exactly in the gap.
- **Caps.** Leverage ≤ 3 (hard ceiling in `config.ts`), notional ≤ `MAX_NOTIONAL_USD`, allow-listed symbols only, per-IP rate limit on POST routes.
- **Atomic close.** The unwind is all-or-none (`minBaseUnitsToFill` = full size) plus the margin sweep in the same transaction.
- **No third-party scripts at signing time.** web3.js is vendored in `web/vendor/`.
- **Honesty.** Never present sample or simulated data as real results (screenshots, video, submission). No country-specific wording: availability follows Phoenix/xStocks terms, and the page asks the user to self-attest eligibility.
- Do not commit `.env` or `doctor-report.txt`.

## 5. Architecture / code map
```
src/core.ts     pure logic, fully unit-tested: validation, sizing, funding (interval inference, plain-language
                wording), DST-aware weekend gaps (Fri US close -> Mon US open) + 8-weekend stats + liquidation
                counting from the weekend high, holdings matching, receipts, .ics reminder, deposit math
src/phoenix.ts  EVERY Rise SDK call (gateway interface + RisePhoenixGateway). Mock this in tests.
src/solana.ts   JSON-RPC reads (token balances), Jupiter Price v3, relay of signed tx
src/tx.ts       unsigned v0 tx with @solana/kit, 1232-byte check
src/server.ts   node:http server, static web/ + JSON API (handlers() is unit-tested with a fake gateway)
src/doctor.ts   live self-check library (runDoctor); CLI: src/doctor-cli.ts; web: web/doctor.html
src/vercel-entry.ts  Vercel function entry -> api/index.mjs (bundle)
src/config.ts   env + config/xstocks.json
web/            no-build front-end: index.html + app.js (main), receipt.html + receipt.js (shareable receipt)
test/           vitest: core.test.ts, server.test.ts
```
**API:**
- GET: `/api/risk?owner` (whole-wallet exposure, read-only, any address), `/api/compare` (all xStocks side by side), `/api/config`, `/api/doctor?owner|sample=1`, `/api/status?sig`, `/api/quote?symbol&notional&leverage` (wallet-free sizing/summary), `/api/holdings?owner`, `/api/market?symbol`, `/api/positions?owner` (adds coverage %, liquidation distance, wallet USDC), `/api/replay`, `/api/weekend-stats?symbol&weeks`, `/api/receipts?owner`, `/api/receipt?owner&id`, `/api/reminder.ics?symbol`
- POST: `/api/build-hedge {owner,symbol,notionalUsd,leverage,withDeposit?}`, `/api/build-unwind {owner,symbol}`, `/api/build-collateral {owner,direction,usd}`, `/api/send {signedTx}`
- A margin shortfall without `withDeposit` returns `400 {error, data:{needDepositUsd}}`. The UI then offers "Add $N USDC and hedge" (one approval, or two if the transaction is too big).

**Rise SDK calls used:**
- `api.markets().getMarkets`, `api.orderbook().getOrderbook`, `api.funding().getFundingRateHistory`
- `api.candles().getCandlesV2` (paged in chunks of 1000 bars)
- `api.traders().getTraderStateSnapshot`, `api.positions().getUserPositions` / `getUserPosition`
- `api.orders().placeIsolatedMarketOrderEnhanced`
- `ixs.buildPlaceMarketOrder` (ReduceOnly packet), `ixs.buildTransferCollateralChildToParent`, `ixs.buildDepositIxs` / `buildWithdrawIxs`

## 6. Remaining uncertainties (`grep -rn "TODO(live)" src`)
- ~~Isolated close + child→parent margin sweep~~ **verified Dec 8** by on-chain simulation on a real isolated short (subaccount 1, 4 ixs, 606 B): would succeed. Still worth eyeballing on the first real close: free collateral should rise by the hedge margin ± P&L. Verify on the first real close: the margin should return to subaccount 0.
- Deposit + hedge never fit one transaction (746 B + 670 B > 1232 B). The UI therefore always uses two approvals; this is expected.
- Optional: set a private `RPC_URL` (e.g. a free Helius key) as a Vercel env var for more headroom (Vercel → Project → Settings → Environment Variables, then redeploy).
- Mark price is approximated by the orderbook mid.
- `ASSUMED_MMR = 0.05` is used for the liquidation-distance estimate; the SDK's `estimatedLiquidationPriceUsd` overrides it when present.
- Real data point: Phoenix's NVDA perp reopened about **+33.7%** above Friday's close on Mon Nov 23 2026. A 3x short would have been liquidated, a 2x short would not. The app reports this from Phoenix candles; do not present it as the NVDA stock's move without checking.

## 7. Deployment (Vercel)
- `vercel.json`: static site = `web/`, one function = `api/index.mjs`, rewrite `/api/*` → function (`?__path=`), `config/**` included.
- `api/index.mjs` is a **prebuilt esbuild bundle** of `src/vercel-entry.ts` (Vercel does not compile our TS).
  **After any change in `src/`, run `npm run build:vercel` and commit `api/index.mjs`**, or production keeps running the old code.
- The project is linked to GitHub, so every push to `main` deploys to production. Env vars are optional (defaults in `src/config.ts`). A private `RPC_URL` is recommended under load.
- Live check without installing anything: `https://weekend-shield.vercel.app/doctor.html` (same checks as `npm run doctor`, via `GET /api/doctor?owner=`).

## 8. Commands
```bash
npm install
npm test                    # vitest, 74 tests
npx tsc --noEmit -p .       # typecheck
npm run doctor -- <WALLET>  # live self-check + simulations -> doctor-report.txt
npm start                   # http://localhost:8787  (env: see .env.example)
npm run build:vercel        # rebuild api/index.mjs after changing src/
npm run smoke               # after a deploy: 10 checks against the live site
```

## 9. Deliberately out of scope (roadmap)
- Earnings calendar: no reliable free source; wrong dates would mislead users.
- Auto-unwind through a delegated key: needs a careful permission design.
- Wallet Standard support for wallets beyond Solflare / `window.solana`.
- Revenue: a builder/referral fee where the venue supports it.

## 10. Definition of done for the hackathon
- [ ] `npm run doctor` has no FAIL
- [ ] One real hedge opened and closed on mainnet, receipt URL saved (or, if the owner cannot trade on Phoenix, the doctor's simulation shown and **labelled as a simulation**)
- [ ] Video ≤ 3 min uploaded (unlisted is fine)
- [ ] SUBMISSION.md placeholders filled with true statements only
- [ ] Submitted before the deadline, with margin
