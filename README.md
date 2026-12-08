# Weekender

*(Formerly "Weekend Shield". Live at weekender-sol.vercel.app; the old weekend-shield.vercel.app address and the repository name still work.)*

**Videos:** [Pitch (2:22)](https://youtu.be/kOjMvl7HyRU) · [Technical walkthrough (2:14)](https://youtu.be/oF6ncw4Vdvo)

**One-tap weekend and earnings-gap protection for people who hold tokenized US stocks (xStocks) on Solana. It opens a small isolated short on the matching Phoenix Perpetuals equity perp, and you sign it in Solflare.**

| | |
|---|---|
| Live app | https://weekender-sol.vercel.app. Any browser shows a wallet-free preview with live Phoenix data; open it in Solflare to hedge. |
| Live self-check against mainnet | https://weekender-sol.vercel.app/doctor.html |
| Hackathon | Solana Foundation "Perps and Prediction Markets", Dec 1–8 2026 |
| Partners used | **Phoenix Perpetuals** (Rise SDK 0.13), **Solflare** (in-app browser and signing), **xStocks** (Token-2022) |
| Stack | TypeScript (Node 20), `@solana/kit` v0 transactions, vanilla JS front-end with no build step, Vercel (static files plus one function) |
| Tests | 78 unit tests (vitest), `tsc` strict typecheck, a 10-check live smoke test, and a live mainnet doctor with on-chain simulation |
| License | MIT |

> You hold NVDAx. It's Friday 15:55 in New York. US markets close for 65 hours, and NVIDIA can gap on Monday.
> Weekender shows you how big the last 8 weekend gaps were and what protection costs (funding per $1k). It opens a
> small, low-leverage short on the matching Phoenix equity perp. On Monday you get a calendar nudge, close it in one tap,
> and get a shareable receipt.

---

## Contents
1. [For reviewers: the 5-minute version](#1-for-reviewers-the-5-minute-version)
2. [Judging criteria → evidence](#2-judging-criteria--evidence)
3. [Problem, user, solution](#3-problem-user-solution)
4. [Screenshots](#4-screenshots)
5. [Features](#5-features)
6. [Architecture](#6-architecture)
7. [What the transactions contain](#7-what-the-transactions-contain)
8. [The math (how every number is computed)](#8-the-math-how-every-number-is-computed)
9. [Security model and product guards](#9-security-model-and-product-guards)
10. [Verification: what is proven, and how](#10-verification-what-is-proven-and-how)
11. [Data provenance: live vs sample](#11-data-provenance-live-vs-sample)
12. [API reference](#12-api-reference)
13. [Run it yourself](#13-run-it-yourself)
14. [Repository guide](#14-repository-guide)
15. [Honest limits](#15-honest-limits)
16. [Roadmap and business model](#16-roadmap-and-business-model)

---

## 1. For reviewers: the 5-minute version

**What it is:** a mobile web page that runs in Solflare's in-app browser. It reads the xStocks in your wallet, shows the weekend-gap risk and what protection would cost, and builds one **unsigned** transaction: an isolated-margin short on Phoenix, at most 3x, never larger than what you hold. You sign it, and the server never sees a key. On Monday you close it with one atomic transaction and get a receipt built from Phoenix's public position history.

**Try it without a wallet (all live mainnet data):**
1. Open https://weekender-sol.vercel.app in any browser. You see the countdown to the next US close (holiday-aware), a preview holding card with the last 8 weekend gaps, a backtest, the suggested leverage, and a quote button. The quote returns the same sizing and summary as a real hedge, with no transaction.
2. Scroll to **"Which xStock gaps the most?"** to see every supported xStock side by side.
3. Paste any xStocks holder address (for example one from the NVDAx holders list on Solscan) into **"Check a wallet"**, or open `/?wallet=<address>`. This shows that wallet's whole weekend exposure, read-only. Nothing can be signed in this view.
4. Open https://weekender-sol.vercel.app/doctor.html. It checks every external assumption against mainnet and **simulates the hedge, the close and a USDC deposit on-chain** (`simulateTransaction`, nothing is signed or sent).

**Verify the guards from a terminal:**
```bash
curl -s "https://weekender-sol.vercel.app/api/quote?symbol=NVDA&notional=200&leverage=9"   # 400: leverage cap
curl -s "https://weekender-sol.vercel.app/api/quote?symbol=TSLA&notional=200&leverage=2"   # sizing + plain-English summary
curl -s "https://weekender-sol.vercel.app/api/compare"                                      # all xStocks, live
curl -s "https://weekender-sol.vercel.app/api/config"                                       # caps + next market break
```

**Verify the code:**
```bash
git clone https://github.com/umutdelek1/weekend-shield && cd weekend-shield
npm ci && npm run typecheck && npm test   # 78 passed
npm run smoke                             # 10 checks against the live deployment
```

**Status as of Dec 8 2026:**
| Path | Status |
|---|---|
| Read paths: holdings, markets, orderbook, funding, candles, positions, receipts | Live in production; checked by `npm run smoke` and `/doctor.html` |
| Hedge transaction: $10 isolated short | Built from mainnet state and **simulated on-chain with a real Phoenix account: would succeed** (~0.75M CU, 670 bytes) |
| Close transaction: reduce-only buy plus margin sweep | **Simulated on a real isolated short: would succeed** (4 instructions, 606 bytes) |
| USDC deposit | Built and simulated up to the balance check (the sample wallet held no USDC) |
| Signed end-to-end hedge with the author's wallet | Not shown in this repo. The receipt page is therefore shown only with labelled **sample data** (see §11) |

---

## 2. Judging criteria → evidence

The hackathon asks: *could this be a real product that people will actually use?*

| Criterion | Evidence in this repo |
|---|---|
| **Real user, real problem** | xStocks trade 24/7 on Solana, but their underlying shares don't. The Friday-close to Monday-open move arrives as one jump. The app measures that jump from Phoenix candles, per holding and for the whole wallet (§5, §8). Real data point: Phoenix's NVDA perp reopened about +33.7% above Friday's close on Mon Nov 23 2026. A 3x short would have been liquidated, a 2x short would not. The app reports exactly this kind of fact. |
| **Working end-to-end product** | Live at weekender-sol.vercel.app. The flow covers holdings → risk → cost → unsigned tx → wallet signature → relay → confirmation polling → Monday reminder (.ics) → atomic close → receipt. The hedge and close transactions are proven by on-chain simulation against mainnet (§10). |
| **Why Solana / partner integration** | xStocks are Token-2022 tokens read directly from the wallet. Phoenix equity perps keep trading while US markets are closed, which is what makes a weekend hedge possible at all. Phoenix provides isolated margin (`transferAmount`) and reduce-only orders. Solflare's universal browse link and signing are used. Sub-cent fees make a $20–$2,000 one-weekend hedge economically sensible (§6, §7). |
| **Execution quality** | Pure logic sits in `src/core.ts` and is unit-tested. Every SDK call is in one file (`src/phoenix.ts`). The server never signs. Product guards are enforced server-side (§9). There are 78 tests, a live doctor that caught and fixed six integration bugs before any user funds were involved (§10), RPC failover, edge caching, rate limits, security headers and a vendored signing bundle. |
| **Honesty** | The data provenance table (§11) and the limits list (§15) say exactly what is live, what is simulated and what is sample data. |

---

## 3. Problem, user, solution

**User.** Someone with $500–$50,000 of xStocks (NVDAx, TSLAx, AAPLx, SPYx, QQQx, GOOGLx) in a Solana wallet, most likely Solflare. They are not a perp trader.

**Problem.** The token trades 24/7, but price discovery for the underlying share happens only during US market hours. US markets close Friday 16:00 ET and reopen Monday 09:30 ET, and earnings land after the close. Weekend news (macro, geopolitics, company events) is priced in one jump at the reopen. Today this holder has two bad options:
- **Sell the token.** This costs spread and creates a taxable event, and they lose the position they wanted to keep.
- **Build a perp hedge by hand.** They must find the right market and size it to their holding, then pick margin and leverage. They have to understand funding and liquidation math, and remember to close it on Monday. Almost nobody does this, so they carry the gap.

**Solution.** One page that turns "protect my shares this weekend" into a single flow:

**see the risk → see the cost → sign once → get reminded → close once → get a receipt.**

**Why now.** xStocks went live on Solana in 2025, and Phoenix lists equity perps that trade through the weekend on internal pricing. For the first time, the stock and the hedge live on the same chain and in the same wallet.

---

## 4. Screenshots
Live site, live Phoenix data, Dec 8 2026. The page works on desktop (two columns: protect flow, then comparison and hedges) and on phones (one column, inside Solflare).

<img src="docs/screen-desktop-live.png" width="820" alt="Weekender on desktop">

Mobile, 390 px wide:

| Hero + countdown | Holding card (suggested leverage, backtest) |
|---|---|
| <img src="docs/screen-hero-live.png" width="300"> | <img src="docs/screen-card-live.png" width="300"> |

| A real xStocks wallet, checked read-only on mobile (`/?wallet=`) | Market comparison on desktop |
|---|---|
| <img src="docs/screen-wallet-risk-live.png" width="300"> | <img src="docs/screen-compare-live.png" width="300"> |

The receipt page has no live example yet, because no hedge has been closed with a real wallet. `docs/screen-receipt-sample-data.png` shows it with **sample data**. `docs/screen-main-sample-data.png` is an older sample-data render of the main page. A demo video is in `docs/demo.mp4`.

---

## 5. Features

**Seeing the risk**
1. **Holdings.** The page reads the wallet's SPL Token and Token-2022 balances and matches them to xStocks (`config/xstocks.json`, with mints verified against Solflare's verified token pages).
2. **Market card per holding.** It shows the Phoenix mark price, the xStock price from Jupiter and the basis between them (with a warning above 2%). It also shows what a short earned or paid in funding per $1k over one weekend (30-day history, funding interval inferred from the data).
3. **Last 8 weekends.** A small gap chart plus average and worst moves. For the leverage you picked, it shows on how many of those weekends the short would have been liquidated, measured from the **highest mark during the weekend**, not just the Monday open.
4. **Backtest "hedge every weekend".** For your size, ratio and leverage it computes unhedged vs hedged P&L for each weekend, including per-weekend funding from 60 days of history, taker fees on open and close, and liquidation at the weekend high. It reports the worst weekend, the swing reduction and the gains given up.
5. **Suggested leverage.** This is the highest of 1, 1.5, 2, 2.5 and 3x whose liquidation cushion the worst weekend high of the last 8 weekends used at most 60% of. One tap applies it.
6. **Wallet weekend exposure.** One card sums every past weekend across all your xStocks, aligned by reopen date. It shows the total value, the worst weekend in dollars, the same weekend with 50% protected, and the USDC margin needed to protect everything. It is computed in the page from edge-cached data and drawn progressively.
7. **Which xStock gaps the most?** Every supported xStock side by side: average and worst weekend moves, short funding per $1k per weekend, suggested leverage and next earnings.
8. **Earnings.** The next report date and timing come from Phoenix market metadata. A warning banner appears in the final week. There is a "remind me before earnings" calendar event and a "close after the gap" reminder.
9. **US market calendar (NYSE holidays and early closes, 2025–2027).** The countdown, the reminders and the weekend statistics all follow the real session calendar. Example for Christmas 2026: "US markets close Thu Dec 24 at 1:00 pm ET (early close) and stay shut 92 h until Mon Dec 28". After a Monday holiday, the reminder moves to Tuesday's open.

**Acting on it**

10. **Reduce weekend risk.** You choose a hedge ratio (25–100%) and leverage (1–3x) and read a one-paragraph summary: size, margin, approximate liquidation distance, expected weekend funding range, the worst fill price, and what happens on a partial fill. Then you sign once. There is **no stop-loss, by design**: a stop would remove the hedge exactly in the gap it exists for.
11. **Add USDC and hedge.** If the Phoenix account lacks margin but the wallet holds USDC, the page moves it first and then opens the hedge. This takes two approvals, because together they exceed Solana's 1,232-byte transaction limit.
12. **Open hedges.** Each one shows how much of your shares it covers and how far the price is from liquidation. You get a warning if you sold shares (so the hedge is now larger than the holding) or if the price nears liquidation. After the market reopens (holiday-aware), you get a "close it?" nudge.
13. **Close hedge.** One atomic transaction: a reduce-only buy of the full size plus a margin sweep back to the Phoenix parent account. It is all-or-nothing. **Deposit / Withdraw** moves USDC between the wallet and Phoenix from the same page.
14. **Monday reminder.** A one-tap `.ics` calendar event for the next US open + 15 minutes: "close your hedge?". It needs no account and no bot.
15. **Protection receipts.** Every closed hedge gets a shareable page (`/receipt.html?owner=&id=`) built only from Phoenix's public position history. It shows entry and exit, realized P&L, funding, fees, net result, weekends covered, and an estimate of the same-size shares, so you see "shares + hedge together". Weekender stores nothing, and anyone can verify the receipt.
16. **Check any wallet, read-only.** Paste an address or share `/?wallet=<address>`. The hedge and close buttons are removed in this view.
17. **Wallet-free preview.** Without a wallet, the page shows a live preview card and a quote button with the same sizing and summary as a real hedge, without building a transaction.

---

## 6. Architecture

```mermaid
flowchart LR
  subgraph Phone["Solflare in-app browser"]
    UI["web/app.js<br/>(no build step)"]
    W["Wallet<br/>(signs)"]
  end
  subgraph Vercel
    S["api/index.mjs<br/>= src/server.ts bundle<br/>builds UNSIGNED v0 tx"]
    E["Edge cache<br/>s-maxage 15 s–10 min"]
  end
  P["Phoenix Perpetuals<br/>API + Rise SDK 0.13"]
  R["Solana RPC<br/>(failover list)"]
  J["Jupiter Price API"]
  UI -- "GET /api/*" --> E --> S
  UI -- "POST /api/build-*" --> S
  S --> P
  S --> R
  S --> J
  UI -- "signTransaction" --> W
  UI -- "POST /api/send (signed)" --> S -- "sendTransaction" --> R
```

**One hedge, end to end:**
```mermaid
sequenceDiagram
  participant U as User (Solflare)
  participant P as Page (web/app.js)
  participant S as Server (src/server.ts)
  participant X as Phoenix (Rise SDK)
  participant R as Solana RPC
  U->>P: open, connect
  P->>S: GET /api/holdings?owner
  S->>R: getTokenAccountsByOwner (Token + Token-2022)
  P->>S: GET /api/market, /api/weekend-stats
  S->>X: markets, orderbook, funding, 1h candles
  U->>P: Reduce weekend risk (ratio, leverage)
  P->>S: POST /api/build-hedge
  S->>R: re-read balances (no naked shorts)
  S->>X: trader state (no stacking), placeIsolatedMarketOrderEnhanced → instructions
  S-->>P: base64 unsigned v0 tx + plain-English summary
  P->>U: signTransaction (wallet shows what it does)
  P->>S: POST /api/send {signedTx}
  S->>R: sendTransaction
  P->>S: GET /api/status?sig (until confirmed)
  P-->>U: Solscan link + "Add Monday reminder"
```

**Code map** (every link points to the code that does it):

| Concern | Where |
|---|---|
| Pure logic: sizing, funding, gaps, calendar, backtest, receipts (no I/O, fully tested) | [`src/core.ts`](src/core.ts) |
| Every Phoenix Rise SDK call | [`src/phoenix.ts`](src/phoenix.ts) |
| Solana RPC with failover, token balances, Jupiter price, relay | [`src/solana.ts`](src/solana.ts) |
| Unsigned v0 transaction compile, size check (1,232 B) | [`src/tx.ts`](src/tx.ts) |
| HTTP routes, guards, caching, rate limits | [`src/server.ts`](src/server.ts) |
| Live mainnet self-check plus `simulateTransaction` | [`src/doctor.ts`](src/doctor.ts) |
| Post-deploy smoke test (10 checks) | [`src/smoke.ts`](src/smoke.ts) |
| Front-end: wallet detection, signing, cards, backtest, risk card | [`web/app.js`](web/app.js), [`web/index.html`](web/index.html) |
| Receipt page | [`web/receipt.html`](web/receipt.html), [`web/receipt.js`](web/receipt.js) |
| xStock ↔ Phoenix symbol map (mints verified) | [`config/xstocks.json`](config/xstocks.json) |
| Vercel config: static `web/`, one function, security headers | [`vercel.json`](vercel.json) |

**Design decisions**
- **The server only builds; the wallet signs.** `POST /api/build-*` returns a base64 unsigned v0 message ([`buildUnsignedTx`](src/tx.ts#L65)). `/api/send` only relays bytes that are already signed. The signature covers the message, so the relay cannot change it.
- **Isolated margin per hedge.** Each hedge lives in its own Phoenix subaccount with exactly `notional / leverage` margin, so one bad weekend cannot touch the rest of the user's Phoenix account.
- **No stop-loss.** A stop on a short triggers on an up-gap, which is exactly when the hedge is doing its job (the shares gained). The risk is bounded by the isolated margin instead.
- **Pure core.** All numbers come from `src/core.ts`. The page mirrors a few of these functions (backtest, portfolio risk) so it can recompute instantly when the sliders move.
- **No database.** Receipts and positions come from Phoenix's public API. Weekender stores no user data.
- **Edge caching plus in-memory memoization.** Market data is cached for 15 s and weekend statistics for 10 min. The compare table loads in about 0.4 s from cache and about 13 s cold.
- **RPC failover.** The order is `RPC_URL` → `RPC_FALLBACKS` → publicnode → mainnet-beta, with retries on 429/401/403/5xx ([`rpcCall`](src/solana.ts#L24)). Phoenix calls use `withRetry` with backoff on 429.

---

## 7. What the transactions contain

| Transaction | Instructions | Built by |
|---|---|---|
| **Hedge** | Compute budget → Phoenix `placeIsolatedMarketOrderEnhanced`: move `transferAmount` = margin into a new isolated subaccount, then a **SELL** market order for `qty = notional / mark` with a worst-price limit `mark × (1 − slippage)` (IOC: any unfilled rest is cancelled). `allowCrossAndIsolatedForAsset: true`. No trigger orders. | [`buildHedge`](src/server.ts#L117) → [`buildHedgeIxs`](src/phoenix.ts#L185) |
| **Close** | Compute budget (1.2M CU) → reduce-only **BUY** market order for the full short, with `minBaseUnitsToFill` = full size (all-or-none) and limit `mark × (1 + slippage)` → `transferCollateralChildToParent` (margin back to the parent account) | [`buildUnwind`](src/server.ts#L232) → [`buildUnwindIxs`](src/phoenix.ts#L215) |
| **Deposit / Withdraw** | Rise `ixs.buildDepositIxs` / `buildWithdrawIxs` (USDC ↔ Phoenix collateral) | [`buildCollateral`](src/server.ts#L215) |

Every transaction is a v0 message with the user as fee payer and a fresh blockhash. Its size is checked against 1,232 bytes before it is returned.

---

## 8. The math (how every number is computed)

All of it lives in [`src/core.ts`](src/core.ts) and is covered by tests.

| Quantity | Formula | Code |
|---|---|---|
| Hedge notional | `min(MAX_NOTIONAL_USD, holdingValue × ratio)`, ratio ∈ [0.25, 1] | `hedgeNotional` |
| Margin | `notional / leverage`, sent as `transferAmount` in quote lots (1e6 per USD) | [`sizeHedge`](src/core.ts#L83) |
| Liquidation distance (estimate) | `1/leverage − MMR`, with MMR = 5%. Phoenix's own `estimatedLiquidationPriceUsd` replaces it in the summary when the SDK returns one. | `sizeHedge` |
| Worst fill | `mark × (1 − SLIPPAGE_BPS/10,000)`, default 100 bps | `sizeHedge` |
| Funding interval | Median spacing of funding timestamps, so an 8h series is not read as 1h. Phoenix is 1h (verified live). | [`fundingIntervalHours`](src/core.ts#L140) |
| Short funding cost over a weekend | `−(rate%/100) × notional × hours / interval`. A positive rate means longs pay shorts, so the short earns. The range comes from the p10/p90 rates. | [`shortFundingCostUsd`](src/core.ts#L157) |
| Weekend gap | `(Monday-open mark − Friday-close mark) / Friday-close mark`, from 1h candles, DST-aware. The "Friday" is the last real trading day (early closes at 13:00 ET), and the "Monday" is the next trading day after holidays. | [`gapEndingAt`](src/core.ts#L231), [`weekendGaps`](src/core.ts#L270) |
| Weekend high | The highest mark between the Friday close and the reopen. This is what can liquidate a short, not just the Monday open. | `gapEndingAt` |
| Liquidated that weekend? | `max(gap, weekendHigh) ≥ (1/leverage − MMR) × 100` | [`gapStats`](src/core.ts#L288) |
| Backtest per weekend | `unhedged = holding × gap`; `hedgePnl = −N × gap`, or `−N/leverage` if liquidated; `funding = N × rate × hours`; `fees = −2 × N × taker`. The swing reduction is `1 − sd(hedged)/sd(unhedged)`. | [`backtestWeekends`](src/core.ts#L602) |
| Suggested leverage | The highest step in {1, 1.5, 2, 2.5, 3} with `worstWeekendHigh / ((1/L − MMR) × 100) ≤ 60%` | [`suggestLeverage`](src/core.ts#L660) |
| Wallet exposure | For each reopen date, the sum of `value × gap` over holdings (unhedged) and of `value × gap − notional × gap` (hedged). Worst weekend and margin = `Σ notional / leverage`. | [`portfolioRisk`](src/core.ts#L675) |
| Next market break | Scans the NYSE calendar for the next non-trading stretch and returns close, reopen, hours, holidays, early close and "long" (> 70 h) | [`nextMarketBreak`](src/core.ts#L754) |
| Receipt | Entry and exit, realized P&L, funding and fees from Phoenix position history, plus weekends covered and an estimate of the same-size shares | [`toReceipt`](src/core.ts#L463) |

The replay, backtest and wallet-exposure figures ignore xStock/perp basis. The card says so (§15).

---

## 9. Security model and product guards

**Keys.** The server holds no keys and never signs. It builds unsigned transactions and relays bytes that are already signed. Nothing in this repo asks for a seed phrase or private key.

**Guards enforced server-side** (the UI cannot bypass them):

| Guard | What it does | Code |
|---|---|---|
| **No naked shorts** | Re-reads the wallet's xStock balance on every build and refuses a hedge larger than the holding's value (2% slack). The DEMO card never counts. | [`assertCoveredByHolding`](src/core.ts#L70), [call site](src/server.ts#L127) |
| **No stacking** | Shorts already open on the same market count against the same shares | [`src/server.ts#L130`](src/server.ts#L130) |
| **Caps** | Leverage ≤ 3x (hard ceiling, even if the env says more), notional ≤ `MAX_NOTIONAL_USD` (default $2,000), allow-listed symbols only, valid base58 owner | `validateHedge` in [`src/core.ts`](src/core.ts#L37) |
| **Market state** | Refuses closed, halted, paused, settling or delisted markets | [`src/server.ts#L121`](src/server.ts#L121) |
| **Worst-price limit** | Every order carries a price limit. Any unfilled rest is cancelled, and the summary explains a partial fill. | `sizeHedge`, `buildHedgeIxs` |
| **Atomic close** | Full size or nothing (`minBaseUnitsToFill`), reduce-only, with the margin sweep in the same transaction | `buildUnwindIxs` |
| **Rate limits** | 30 requests/min per IP on transaction routes; 6/min on the heavy `/api/doctor` and `/api/risk` | [`limiter`](src/server.ts#L385) |
| **Input checks** | Pubkey regex, signature regex on `/api/status`, signed transaction length bounds on `/api/send` | `src/server.ts` |

**Front-end hardening**
- No third-party scripts load at signing time. The web3.js bundle used to (de)serialize transactions is served from this app (`web/vendor/`).
- Security headers in `vercel.json`: `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and `Permissions-Policy`. There is deliberately no `script-src`, so that wallet injection keeps working.
- Read-only mode (`?wallet=`) shows no hedge, close, deposit or withdraw buttons; only the wallet-free quote.

**Residual trust.** You trust this server to build the transaction it describes. The mitigations: the summary is computed from the same sizing object as the transaction, the wallet shows what the transaction does before signing, and the code is open source and reproducible (`npm run build:vercel` produces `api/index.mjs`).

---

## 10. Verification: what is proven, and how

**Unit tests: 78, `npm test`**

| File | Covers |
|---|---|
| `test/core.test.ts` (42) | Caps and the 3x ceiling, sizing (qty, margin, `transferAmount`, limit, liquidation distance), funding stats, sign and interval inference, DST-aware gaps, weekend high, liquidation counting, the no-naked-short check, holdings matching, parsing of the real Phoenix trader snapshot shape, receipts, `.ics` reminders, earnings windows, backtest, the NYSE holiday and early-close calendar (Christmas, New Year, MLK), the partial-fill summary, and the last market reopen |
| `test/portfolio.test.ts` (6) | Suggested leverage (60% rule, cap, 1x fallback, empty history); wallet exposure summed by reopen date, per-hedge cap, empty wallet |
| `test/server.test.ts` (25) | Handlers with mocked Phoenix and RPC: build-hedge (isolated `transferAmount`, unsigned tx, caps before any SDK call, naked short, stacking, margin shortfall, in-app deposit), USDC moves, coverage and liquidation distance, unwind of the tapped subaccount, DEMO fallback, receipts, weekend stats, `.ics`, cache TTL and failed-entry retry, transaction status, wallet-free quote, the "weekend passed" flag, wallet risk, compare, next market break in config |
| `test/tx.test.ts` (5) | Compute-budget encoding and v0 compile, RPC failover (429, blocked endpoints, endpoint order), Phoenix 429 retry |

**Live doctor: `/doctor.html` or `npm run doctor -- <wallet>`** ([`src/doctor.ts`](src/doctor.ts))

It checks against mainnet:
- RPC and the six mints (exist, Token-2022, Jupiter price)
- Phoenix symbols and status strings
- Orderbook mid and basis
- Funding units, interval and sign
- Candle units and weekend coverage
- Trader snapshot and the position-history API

It then runs `simulateTransaction` (sigVerify off) on:
- a $10 isolated hedge
- the close of a real short, including the isolated-margin sweep
- a $1 deposit

Result on Dec 8 2026: **0 failures**. The hedge and the close "would succeed".

**Bugs the live checks caught and fixed before any user funds were involved:**
1. The trader snapshot returns signed `basePositionLots`, not `basePositionUnits`.
2. The close transaction needed a compute-budget instruction, because the 200k default is too low and Phoenix orders use about 0.75M CU.
3. An isolated order needs `allowCrossAndIsolatedForAsset` when the user also has a cross position on the same asset.
4. `api.mainnet-beta` returns 429 to Vercel IPs. This led to the RPC failover list.
5. The Phoenix API can return 429. This led to `withRetry` with backoff.
6. A public RPC blocked token-account reads from Vercel (401/403). These codes now fail over to the next endpoint.

**Smoke test: `npm run smoke`** ([`src/smoke.ts`](src/smoke.ts))

After every deploy it runs 10 checks against production: the pages, the vendored bundle, the OG image, caps, live NVDA market and funding, quote, SPY weekend statistics, `.ics`, and that leverage 9 is refused.

---

## 11. Data provenance: live vs sample

| Item | Source | Live? |
|---|---|---|
| Prices, funding, candles, orderbook, earnings dates | Phoenix Perpetuals API (mainnet) | Live |
| xStock balances | Solana RPC `getTokenAccountsByOwner` | Live |
| xStock price, basis | Jupiter Price API v3 (the Phoenix mark is used if Jupiter has no price, e.g. GOOGLx) | Live |
| Receipts, open positions | Phoenix position history and trader state | Live |
| `DEMO` holding card | Shown only when a wallet holds no supported xStock. Hedging is disabled for it. | **Sample** |
| `docs/screen-*-live.png` | Live site, Dec 8 2026 | Live |
| `docs/screen-*-sample-data.png` | Rendered with sample data | **Sample** |
| Backtest figures quoted in `SUBMISSION.md` | Phoenix data on Dec 8 2026 | Live at that time |

---

## 12. API reference

All responses are JSON. Errors are `{error, data?}` with status 400 for validation, 429 for rate limits and 500 otherwise. The `Cache` column is the edge `s-maxage`.

| Method and path | Purpose | Cache |
|---|---|---|
| `GET /api/config` | Caps, allow-list, next market break (holiday-aware) | – |
| `GET /api/holdings?owner=` | xStocks in a wallet | – |
| `GET /api/market?symbol=` | Mark, orderbook, funding (30 days), basis, earnings | 15 s |
| `GET /api/quote?symbol=&notional=&leverage=` | Wallet-free sizing and summary (no transaction) | 15 s |
| `GET /api/weekend-stats?symbol=&weeks=8` | `{gaps[], stats, suggested, fundingPer1k, earnings}` | 10 min |
| `GET /api/compare` | Every supported xStock side by side | 10 min |
| `GET /api/risk?owner=` | Whole-wallet weekend exposure, read-only (rate-limited) | – |
| `GET /api/replay?symbol=&value=&ratio=` | Last weekend unhedged vs hedged | 5 min |
| `GET /api/positions?owner=` | Open hedges with coverage %, liquidation distance, wallet USDC, "weekend passed" | – |
| `GET /api/receipts?owner=` · `GET /api/receipt?owner=&id=` | Protection receipts from Phoenix position history | – |
| `GET /api/reminder.ics?symbol=[&kind=earnings\|earnings-close]` | Calendar file | – |
| `GET /api/status?sig=` | Confirmation status of a sent transaction | – |
| `GET /api/doctor?owner=\|sample=1` | Live self-check (rate-limited) | – |
| `POST /api/build-hedge {owner, symbol, notionalUsd, leverage, withDeposit?}` | `{tx, txBytes, sizing, fundingCost, depositUsd, summary}`. A margin shortfall returns `400 {data: {needDepositUsd}}`. | – |
| `POST /api/build-unwind {owner, symbol, subaccountIndex?}` | `{tx, txBytes, summary}` | – |
| `POST /api/build-collateral {owner, direction: "deposit"\|"withdraw", usd}` | `{tx, summary}` | – |
| `POST /api/send {signedTx}` | Relays a signed transaction and returns `{signature, explorer}` | – |

---

## 13. Run it yourself

```bash
npm ci
cp .env.example .env         # all optional; a private RPC_URL is recommended
npm run typecheck && npm test
npm run doctor -- <WALLET>   # live self-check + simulations, writes doctor-report.txt
npm start                    # http://localhost:8787
npm run build:vercel         # rebuild api/index.mjs (the Vercel function) after changing src/
npm run smoke                # 10 checks against the live site
```

| Env var | Default | Meaning |
|---|---|---|
| `RPC_URL`, `RPC_FALLBACKS` | public endpoints | Solana RPC; fallbacks are tried on 429/401/403/5xx |
| `PHOENIX_API_URL` | `https://perp-api.phoenix.trade` | Phoenix public API |
| `MAX_NOTIONAL_USD` | 2000 | Per-hedge cap |
| `MAX_LEVERAGE` | 3 | Can only lower the hard 3x ceiling |
| `ALLOWED_SYMBOLS` | NVDA,TSLA,AAPL,SPY,QQQ,GOOGL | Allow-list |
| `SLIPPAGE_BPS` | 100 | Worst-price limit |
| `TRADER_PDA_INDEX` | 0 | Phoenix trader account index |
| `PUBLIC_BASE_URL` | – | Used in the Solflare deep link and `.ics` links |
| `JUP_API_KEY` | – | Optional Jupiter key |
| `DEMO_MODE` | 1 | Show a read-only DEMO card for wallets with no xStock |

**Hosted.** Importing the repo on Vercel needs no settings (`vercel.json`), and every push to `main` deploys.

**Local on a phone.** Expose the server over HTTPS (e.g. `cloudflared tunnel --url http://localhost:8787`), set `PUBLIC_BASE_URL`, and open `https://solflare.com/ul/v1/browse/<encoded-url>?ref=<encoded-url>`.

---

## 14. Repository guide

| Path | What it is |
|---|---|
| `src/`, `web/`, `config/`, `test/` | The product (see the code map in §6) |
| `api/index.mjs` | Prebuilt esbuild bundle of `src/vercel-entry.ts`, the Vercel function. It is generated, do not edit it. |
| `docs/` | Screenshots (live and labelled sample) and the demo video |
| `tools/demo-video/` | Scripts that captured and composed the demo video |
| `SUBMISSION.md` | Hackathon form copy |
| `VIDEO_SCRIPT.md` | Demo video script |
| `AGENTS.md`, `CLAUDE.md` | Handoff notes for AI coding agents and developers: status, hard rules, deployment |
| `BENIOKU.md`, `YAPILACAKLAR.md`, `T3_GOREVLER.md` | Turkish versions: README, the shared checklist, and task notes |

---

## 15. Honest limits

- **Protection is partial.** The xStock and the Phoenix perp can diverge (basis), especially over weekends, and there is funding, fees and slippage. The replay and wallet-exposure numbers ignore basis. The backtest includes funding and fees.
- **A very large up-move can liquidate the hedge.** You keep the xStock gain but lose that hedge's margin. Isolated margin caps the loss at exactly that amount.
- **A thin order book can fill the hedge only partly.** The hedge is then smaller, the margin is unchanged (so the cushion is larger), and the hedge list shows the real size.
- **Setup is needed.** The user needs a Phoenix trader account (created once at phoenix.trade) and USDC in the wallet or on Phoenix. Deposit and hedge take two approvals because they don't fit one transaction.
- **Closing is manual** (one tap, with a calendar reminder). Auto-unwind would need a delegated key, which is deliberately not used.
- **Some values are estimates.** The liquidation distance uses an assumed 5% maintenance margin unless Phoenix's SDK returns its own estimate. The mark price is the orderbook mid.
- **Calendar coverage.** The NYSE holiday and early-close calendar covers 2025–2027 and must be extended after that.
- **Eligibility.** Geofencing is a self-attestation checkbox. Availability follows the terms of Phoenix Perpetuals and xStocks. Not investment advice.
- **No public signed hedge yet.** The hedge, close and deposit paths are proven by on-chain simulation against mainnet with real Phoenix accounts. A signed hedge and receipt from the author's wallet is not shown in this repo.

---

## 16. Roadmap and business model

1. Optional auto-unwind at the Monday open through a narrowly scoped, revocable delegated key (user opt-in).
2. "Protect my whole wallet" in one flow, using the wallet exposure card's numbers.
3. Wallet Standard support beyond Solflare, Phantom and Backpack, and more xStocks as Phoenix lists more equity perps.
4. **Revenue:** a small builder/referral fee on hedge volume where the venue supports it. The product earns only when it protects someone.

Built during Dec 1–8 2026 for the Solana Foundation "Perps and Prediction Markets" hackathon. The public repo was created on Dec 8, so its commit history starts that day.
