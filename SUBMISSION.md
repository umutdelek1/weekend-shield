# Submission copy (paste into the form)

Fill the `<…>` placeholders: video URL, receipt URL, traction. Delete any line you can't back with your own live run (no receipt → delete that link line; no replies → delete the two traction lines).

**Project name:** Weekend Shield

**One-liner (≤ 140 chars):**
One-tap weekend & earnings-gap protection for xStocks holders: a small Phoenix perp short, signed in Solflare, with a receipt.

**Track:** Main track (Solana Foundation) · built on Phoenix Perpetuals, signed in Solflare (Phantom and Backpack also detected) · RWA / tokenized equities

**Links**
- Live app: https://weekend-shield.vercel.app (any browser shows a live preview without a wallet; open in Solflare to hedge)
- Live self-check against mainnet: https://weekend-shield.vercel.app/doctor.html
- Code: https://github.com/umutdelek1/weekend-shield
- Demo video: <VIDEO_URL>
- Live protection receipt: <RECEIPT_URL> *(only if you ran a live hedge)*

---

### What problem does it solve? (who, and why now)
Solana wallets hold tokenized US stocks (xStocks such as NVDAx, TSLAx, SPYx). The tokens trade 24/7, but the shares behind them don't: the US market is closed from Friday 16:00 to Monday 09:30 ET, and earnings land after the close, so the real price move arrives in one jump at the reopen. A holder who wants to reduce that risk can only sell the token (spread, taxable, loses the position) or build a perp hedge by hand: sizing, margin, funding, liquidation math, and remembering to close it on Monday. Almost nobody does that, so they simply carry the gap.

### What did you build?
A mobile page that runs inside Solflare's in-app browser:
1. Reads the xStocks in your wallet and matches each one to its Phoenix equity perp.
2. Shows the risk and the cost in plain language: the last 8 weekend gaps (Friday close → Monday open, daylight-time aware), how often a 1x/2x/3x short would have been liquidated (using the highest mark *during* the weekend), and what funding a short earns or pays per $1k over one weekend.
3. "Reduce weekend risk": choose 25–100% of your position and 1–3x leverage, read a one-paragraph summary (size, margin, liquidation distance, funding, worst fill), sign once. It's an isolated-margin short with no stop-loss, by design: a stop would remove the hedge exactly when the gap happens.
   Not enough margin on Phoenix? "Add $N USDC and hedge" moves it from your wallet first, then opens the hedge (two approvals: together they exceed Solana's transaction size limit).
   A backtest on the card answers "why bother?" with real data: hedging 50% of $1,000 NVDAx at 2x every weekend for the last 8 weekends would have cut the worst weekend from −$69 to −$34 and halved weekend swings, while the hedge earned $3.75 in funding against $2.80 in fees (Phoenix data, Dec 8). It also gives up half the gains in up weeks, and the card says so.
4. Earnings are on the card too, from Phoenix's own market metadata ("reports Feb 24 after the close — protect before the US close"), with a warning banner in the final week and a calendar reminder.
5. **Your whole wallet at a glance:** one card sums every past weekend across all your xStocks (for one real xStocks wallet on Dec 8: "$25k held, the worst of the last 8 weekends cost $449, $207 with half of it protected, $7.2k USDC margin protects it all"). Each holding gets a **suggested leverage**: the highest one that kept a safe liquidation cushion through every one of those weekends, applied with one tap.
6. **Check any wallet, read-only:** paste an address or share `weekend-shield.vercel.app/?wallet=<address>` to see that wallet's weekend exposure without connecting. Useful for a friend's wallet or a public whale, and for showing the problem before anyone signs anything. A side-by-side table shows which xStock gaps the most.
7. **Real US market calendar:** holidays and early closes are built in, so the page knows that Christmas 2026 is a 92-hour gap (US markets close Thu Dec 24 at 1:00 pm ET, reopen Mon Dec 28) and says "Long weekend ahead: protect before the close". Reminders move to Tuesday after a Monday holiday.
8. One tap adds a Monday-open reminder to your phone's calendar (.ics, no account, no bot).
9. "Close hedge" is one atomic transaction: a reduce-only buy plus a margin sweep, all or nothing.
10. Every closed hedge gets a shareable **protection receipt** built only from Phoenix's public position history: without hedge vs with hedge, realized P&L, funding, fees and weekends covered. We store nothing.

### Why Solana / partner integration
- **Phoenix (Rise SDK 0.13):** markets, orderbook, funding history, candles, trader state and position history; USDC deposit/withdraw (`buildDepositIxs`/`buildWithdrawIxs`); isolated market order with `transferAmount` and a price limit; reduce-only close plus child→parent collateral transfer. Phoenix's equity perps keep trading while US markets are closed, which is exactly what makes a weekend hedge possible.
- **Solflare:** the page is opened through Solflare's universal browse link and every transaction is signed in the wallet. The server builds unsigned v0 transactions (`@solana/kit`) and never holds a key. Phantom's and Backpack's in-app browsers are detected too, so the same flow works there.
- **xStocks (Token-2022):** holdings are read directly from the wallet; Jupiter Price API supplies the xStock price and the perp/xStock basis.

### Safety and product guards
No naked shorts: the server re-reads your balance and refuses a hedge larger than the stock you hold, counting hedges already open. Open hedges show coverage of your shares and distance to liquidation, with warnings. Leverage is capped at 3x, notional is capped per hedge, symbols are allow-listed, the hedge order has a worst-price limit (any unfilled rest is cancelled, and the summary says a thin book can fill it only partly), the close is all-or-nothing, and no third-party scripts are loaded at signing time. The page shows plain risk disclosures: protection is partial (basis, funding, liquidation).

### Execution and quality
TypeScript, about 2.9k lines including the front-end. 78 unit tests cover sizing, the NYSE holiday/early-close calendar, wallet-level weekend exposure, the leverage suggestion, DST-aware gap math, liquidation counting, funding interval inference, receipts and server guards. A built-in live check (`/doctor.html`, or `npm run doctor`) verifies every external assumption against mainnet and **simulates the hedge, the close and the USDC deposit on-chain without signing anything**. Running it against real Phoenix accounts caught and fixed five integration issues before any user funds were involved (position parsing, compute budget on the close, cross+isolated flag, RPC and API rate limits); on Dec 8 evening the live smoke checks caught a sixth (a public RPC blocking token-account reads from Vercel, now failing over to the next endpoint). As of Dec 8: 0 failures; the hedge, the close and the isolated-margin sweep all "would succeed".

### Traction / validation *(write only what is true for you)*
- <e.g. "Opened and closed a live NVDA hedge on mainnet on Dec 8 — receipt linked above.">
- <e.g. "Showed it to N xStock holders; M said they'd use it before earnings.">

### Built during the hackathon
Everything in the repo was written for this hackathon (Dec 1–8 2026); nothing is carried over from an earlier product. The public GitHub repo was created on Dec 8, so its commit history starts that day. Open-source dependencies: Phoenix Rise SDK, `@solana/kit`, `@solana/web3.js` (vendored for the signing page).

### What's next
Opt-in auto-unwind at Monday open through a narrowly scoped revocable delegate, Wallet Standard support, more symbols as Phoenix lists them. Revenue: a builder/referral fee on hedge volume where the venue supports it.

### Honest limits
Protection is partial (the xStock and the perp can diverge). It needs a Phoenix trader account (created once) and USDC. Unwind is manual (one tap, with a reminder). Region restrictions of Phoenix and xStocks apply. Not investment advice.
