# Weekend Shield

**Live:** https://weekend-shield.vercel.app (opens a wallet-free preview with live Phoenix data; connect in Solflare to hedge) · **Live check:** https://weekend-shield.vercel.app/doctor.html

**One-tap weekend and earnings-gap protection for people who hold tokenized stocks on Solana — inside Solflare, signed by you.**

> You hold NVDAx. It's Friday 15:55 in New York. The market closes for 65 hours and NVIDIA can gap on Monday.
> Weekend Shield shows you how big the last 8 weekend gaps were, what protection costs (funding, per $1k), and opens a
> small, low-leverage short on the matching Phoenix equity perp. On Monday you get a calendar nudge, close it in one tap,
> and get a shareable receipt: *without hedge −$15.67 · with hedge −$0.18*.

## Problem
Solana wallets hold xStocks (NVDAx, TSLAx, SPYx, …). The tokens trade 24/7, but the shares behind them do not: US markets close Friday 16:00 ET and reopen Monday 09:30 ET, and earnings land after the close. Price discovery happens in one jump at the reopen. Today a holder who wants to reduce that risk has two bad options: sell the token (spread, tax event, lose the position) or go to a perp exchange and build a hedge by hand (sizing, margin, funding, liquidation math, remembering to close it).

## Solution
A single page, opened in Solflare's in-app browser, that turns "protect my shares this weekend" into: **see the risk → see the cost → sign once → get reminded → close once → get a receipt.**

## Why Solana, why this stack
- **xStocks are Solana tokens** (Token-2022) — holdings are read straight from the wallet, no linking or KYC on our side.
- **Phoenix Perpetuals** lists equity perps that keep trading on internal pricing while US markets are closed, so a hedge can be opened over the weekend; isolated margin keeps each hedge's risk separate.
- **Solflare** is where xStock holders already are; the page runs in its in-app browser and every transaction is signed there. The server never holds keys.
- Sub-second, sub-cent transactions make a "hedge for one weekend" economically sensible at $20–$2,000 sizes.

## Screenshots
Live site, live Phoenix data, Dec 8 2026 (mobile, 390 px wide):

| Hero + countdown | Holding card (suggested leverage, backtest) |
|---|---|
| <img src="docs/screen-hero-live.png" width="300"> | <img src="docs/screen-card-live.png" width="300"> |

| A real xStocks wallet, checked read-only (`/?wallet=`) | Which xStock gaps the most? |
|---|---|
| <img src="docs/screen-wallet-risk-live.png" width="300"> | <img src="docs/screen-compare-live.png" width="300"> |

The receipt page has no live example yet (no hedge has been closed with a real wallet): `docs/screen-receipt-sample-data.png` shows it with **sample data**. `docs/screen-main-sample-data.png` is an older sample-data render of the main page.

## How it works
1. Open the page in the Solflare in-app browser and connect.
2. The page reads your wallet's SPL Token / Token-2022 balances and matches them to xStocks (`config/xstocks.json`).
3. For each holding it shows the matching Phoenix Perpetuals equity perp: mark price, what a short would have earned or paid in funding per $1k over one weekend (30-day history, funding interval inferred from the data), last weekend's gap (Friday US close vs Monday US open, from candles — Phoenix RWA perps run on internal pricing while US markets are closed and snap at the reopen), xStock price from Jupiter and the basis.
4. **Reduce weekend risk**: choose a hedge ratio (25–100 %) and leverage (1–3x). The server builds an **unsigned** transaction: an isolated-margin SHORT market order on Phoenix, margin = notional / leverage (`transferAmount`), a worst-price limit (any unfilled rest is cancelled; a thin book can fill it only partly, and the summary says so), **no stop-loss by design** (a stop would remove the hedge exactly in the gap it exists for). Before signing you see a plain-English summary: size, margin, approximate liquidation distance, expected weekend funding cost range.
5. You sign in Solflare; the signed transaction is relayed to RPC; you get a Solscan link. If your Phoenix account lacks margin but your wallet has USDC, the page offers **"Add $N USDC and hedge"**: the deposit and the short go into the same approval (or two approvals if they don't fit one transaction).
6. **Close hedge**: a reduce-only buy closes the isolated short and moves its margin back to your Phoenix account. **Deposit / Withdraw** moves USDC between your wallet and Phoenix from the same page. Each open hedge shows how much of your shares it covers and how far price is from its liquidation, with a warning if you sold shares (hedge now larger than the holding) or price nears liquidation.
7. **Replay last weekend**: unhedged vs hedged P&L over last weekend's gap.
8. **Last 8 weekends** (per holding): a small gap chart, average / worst moves, the loss a 100 % hedge would have avoided per $1k, and — for the leverage you picked — on how many of those weekends the short would have been liquidated, measured from the **highest mark during the weekend** (not just the Monday open). Friday close / Monday open are US daylight-time aware.
9. **Earnings**: the next report date and timing (before open / after close) from Phoenix market metadata, a warning banner in the final week, and a "remind me before earnings" calendar event set one hour before the last US close ahead of the gap.
10. **Monday reminder**: after a hedge is sent (and on every open hedge) a one-tap `.ics` calendar event for Monday US open + 15 min: "close your hedge?". Works on iOS/Android calendars, no account, no bot.
11. **Protection receipts**: every closed hedge gets a shareable page (`/receipt.html?owner=&id=`) built only from Phoenix's public position history — entry/exit, realized P&L, funding, fees, net, weekends covered, and an estimate of what the same-size shares did, i.e. "shares + hedge together". Nothing is stored by Weekend Shield; anyone can verify it.
12. **Wallet weekend exposure**: one card on top sums every past weekend across all your xStocks (aligned by the reopen date): total value, the worst of the last 8 weekends in dollars, the same weekend with 50 % protected, and the USDC margin needed to protect it all.
13. **Suggested leverage**: per holding, the highest leverage whose liquidation cushion the worst weekend high of the last 8 weekends used at most 60 % of. One tap applies it.
14. **Check any wallet** (read-only): paste an address or share `/?wallet=<address>` to see that wallet's weekend exposure without connecting. Nothing can be signed in this view.
15. **US market calendar (NYSE holidays and early closes, 2025–2027)**: the countdown, the Monday reminder and the weekend statistics follow the real session calendar. Christmas 2026: "US markets close Thu Dec 24 at 1:00 pm ET (early close) and stay shut 92 h until Mon Dec 28"; after a Monday holiday the reminder moves to Tuesday's open; Thanksgiving's half-day Friday is measured from its real 13:00 ET close.
16. **Which xStock gaps the most?**: all supported xStocks side by side (average and worst weekend moves, short funding per $1k per weekend, suggested leverage).

## On-chain vs off-chain
| On-chain (always signed by the user's wallet) | Off-chain (read-only) |
|---|---|
| Isolated short position on Phoenix Perpetuals | Holdings lookup (RPC `getTokenAccountsByOwner`) |
| Margin transfer into the isolated subaccount | Phoenix markets, orderbook, funding history, candles, trader state |
| Unwind (reduce-only close + margin sweep) | Jupiter price for the xStock, basis, replay math |

The server holds **no keys**, never signs, and only builds unsigned transactions within hard caps: leverage ≤ 3x, notional ≤ `MAX_NOTIONAL_USD` (default $2,000), allow-listed symbols only.

## Honest limits
- Partial protection only: perp vs xStock basis, funding, fill slippage, and the perp can be liquidated in a very large up-move (you keep the xStock gain, but lose that margin).
- Requires a Phoenix trader account (created once at phoenix.trade) and USDC in the wallet or in Phoenix.
- Phoenix must list the equity perp. xStock mints in `config/xstocks.json` were checked against Solflare's verified token pages. With no matching holding, a read-only `DEMO` card is shown; hedging is disabled for it.
- SDK calls are typechecked against `@ellipsis-labs/rise@0.13.0` and unit-tested with mocks (78 tests). **`/doctor.html` (or `npm run doctor -- <wallet>`) checks every external assumption against mainnet** (symbols, status strings, funding units/interval/sign, candle units, trader snapshot, position history) and **simulates the hedge, the close and a USDC deposit on-chain without signing or sending anything**. On Dec 8 it reported 0 failures; hedge and close "would succeed" with real Phoenix accounts.
- Availability follows the terms of Phoenix Perpetuals and xStocks; the page asks the user to confirm eligibility. Not investment advice.

Built during Dec 1–8 2026 for the Solana Foundation "Perps and Prediction Markets" hackathon. The public repo was created on Dec 8, so its commit history starts that day.

## Setup
```bash
npm install
cp .env.example .env      # set RPC_URL (private RPC recommended)
# xStock mints are already set in config/xstocks.json
npm run typecheck && npm test
npm run doctor -- <WALLET> # live self-check + simulated hedge, writes doctor-report.txt
npm start                  # http://localhost:8787
npm run build:vercel       # rebuild the Vercel function bundle (api/index.mjs) after changing src/
```
**Hosted:** importing the repo on Vercel needs no settings (`vercel.json`); `/doctor.html` runs the live check in the browser.
**Local:** expose over HTTPS (e.g. `cloudflared tunnel --url http://localhost:8787`), set `PUBLIC_BASE_URL`, and open
`https://solflare.com/ul/v1/browse/<encoded-url>?ref=<encoded-url>` on your phone.

## API
- `GET /api/holdings?owner=` · `GET /api/market?symbol=` · `GET /api/positions?owner=` · `GET /api/replay?symbol=&value=&ratio=`
- `GET /api/weekend-stats?symbol=&weeks=8` → `{gaps[], stats}` (1h candles fetched in 1000-bar chunks, cached 10 min)
- `GET /api/receipts?owner=` · `GET /api/receipt?owner=&id=` → receipts from `GET /v1/users/{user}/positions` (shorts on allow-listed markets only)
- `GET /api/reminder.ics?symbol=` → calendar file
- `GET /api/risk?owner=` → whole-wallet weekend exposure (`core.portfolioRisk`), read-only, any address
- `GET /api/compare` → every supported xStock side by side with a suggested leverage (`core.suggestLeverage`), edge-cached 10 min
- `POST /api/build-hedge {owner, symbol, notionalUsd, leverage}` → `{tx (base64 unsigned v0), summary, sizing, fundingCost}`
- `POST /api/build-unwind {owner, symbol}` → `{tx, summary}`
- `POST /api/build-collateral {owner, direction: "deposit"|"withdraw", usd}` → `{tx, summary}` (Rise `ixs.buildDepositIxs` / `buildWithdrawIxs`)
- `build-hedge` accepts `withDeposit: true`; without it, a margin shortfall returns `400 {error, data: {needDepositUsd}}`
- `POST /api/send {signedTx}` → `{signature, explorer}`

## Code map
`src/doctor.ts` live self-check · `src/core.ts` pure logic (tested) · `src/phoenix.ts` all Rise SDK calls · `src/solana.ts` RPC/Jupiter reads + relay · `src/tx.ts` unsigned v0 tx · `src/server.ts` HTTP · `web/` no-build front-end.


## Product guards (enforced server-side)

- **No naked shorts.** The server re-reads the wallet's xStock balance before building a hedge and refuses any hedge larger than the holding's value (2% slack). Weekend Shield protects stock you own; it is not a shorting tool.
- **No stacking.** Hedges already open on the same market count against the same shares.
- **Rate limit.** Transaction-building routes are limited per IP.
- **Caps.** Max leverage 3x (hard ceiling), max notional per hedge `MAX_NOTIONAL_USD` (default $2,000), allow-listed symbols only.
- **Atomic close.** The unwind is all-or-none: the whole short closes and its margin is swept back to the Phoenix parent account in the same transaction, or nothing happens.
- **No stop on the hedge, by design.** A stop would remove the protection exactly when the stock gaps up.
- **No external scripts at signing time.** The web3.js browser bundle used to (de)serialize transactions is served from this app (`web/vendor`).

## Known limits (honest list)

- Hedge margin is USDC in the user's Phoenix account (moved from the wallet in-page); the wallet needs a Phoenix trader account, created once at phoenix.trade.
- Unwinding is manual (one approval). Automatic unwind would need a delegated key — deliberately not used in this version.
- Basis risk: the xStock and the Phoenix perp can diverge, especially over weekends; protection is partial.
- Funding sign convention and Phoenix market status strings are verified only at first live use (marked `TODO(live)` in `src/phoenix.ts`).
- Geofencing is a self-attestation checkbox in this MVP.

## Roadmap
1. Optional auto-unwind at Monday open through a narrowly scoped, revocable delegated key (user opt-in).
2. Wallet Standard support beyond Solflare; more xStocks as Phoenix lists more equity perps.
3. Revenue: a small builder/referral fee on hedge volume where the venue supports it — the product only earns when it protects someone.
