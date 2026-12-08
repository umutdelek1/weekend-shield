import html as H
def esc(s): return H.escape(s)
CODE_HEDGE='''<span class=c>// src/phoenix.ts · open the hedge (Phoenix Rise SDK)</span>
<b>const</b> request = {
  authority: owner, feePayer: owner, symbol,
  side: <s>"sell"</s>,                        <span class=c>// a short on the equity perp</span>
  numBaseLots, maxPriceInTicks,        <span class=c>// IOC, worst-fill limit</span>
  transferAmount,                      <span class=c>// isolated margin for this hedge only</span>
  allowCrossAndIsolatedForAsset: <b>true</b>, <span class=c>// verified live on mainnet</span>
  <span class=c>// no stop-loss by design: a stop would fire inside the gap</span>
};
<b>const</b> res = <b>await</b> withRetry(() =>
  client.api.orders().placeIsolatedMarketOrderEnhanced(request));
<b>return</b> { ixs: res.instructions, estLiqPrice: res.estimatedLiquidationPriceUsd };'''
CODE_CLOSE='''<span class=c>// src/phoenix.ts · close on Monday, all or nothing</span>
<b>const</b> packet = <b>await</b> client.orderPackets.buildMarketOrderPacket({
  symbol, side: Side.Bid,
  baseUnits: size, priceLimitUsd: limit,
  minBaseUnitsToFill: size,             <span class=c>// all-or-none</span>
  orderFlags: OrderFlags.ReduceOnly,
});
<b>const</b> ixs = [...computeBudgetIxs(<n>1_200_000</n>),
  ...<b>await</b> client.ixs.buildPlaceMarketOrder({ ...base, orderPacket: packet })];
ixs.push(...<b>await</b> client.ixs.buildTransferCollateralChildToParent({
  authority: owner, traderPdaIndex, childSubaccountIndex }));
<span class=c>// one v0 transaction, 606 bytes, simulated "would succeed" on mainnet</span>'''
ARCH='''<div class=arch>
<div class=box><small>Wallet</small><b>Solflare</b><p>in-app browser or extension.<br>The only place anything is signed.</p></div>
<div class=arr>⇄</div>
<div class=box><small>Web</small><b>Weekender UI</b><p>static HTML + JS,<br>reads Token-2022 xStocks</p></div>
<div class=arr>⇄</div>
<div class=box hl><small>API · TypeScript · Vercel</small><b>Weekender server</b><p>builds <u>unsigned</u> v0 transactions,<br>risk, backtests, receipts</p></div>
<div class=arr>⇄</div>
<div class=col><div class=box><small>Perps</small><b>Phoenix Rise SDK</b><p>orders, candles, funding, markets</p></div><div class=box><small>Chain</small><b>Solana RPC</b><p>fallback list, simulate, send</p></div></div>
</div>'''
S=[
 dict(k="Technical walkthrough",t="Weekender",b="How a weekend hedge is built, signed and verified on Solana mainnet.",big=True,
  n="This is the technical walkthrough of Weekender: how a weekend hedge is built, signed, and verified on Solana mainnet."),
 dict(k="Architecture",t="The server never signs",html=ARCH,
  n="The architecture is simple. The web app runs inside Solflare. A TypeScript API on Vercel talks to Phoenix through the Rise SDK and to Solana RPC. It only ever builds unsigned version-zero transactions. The wallet signs, and the server relays the signed bytes."),
 dict(k="Opening the hedge",t="One isolated short, sized to the holding",code=CODE_HEDGE,
  n="Opening the hedge is one isolated market order on the matching Phoenix equity perp. The margin lives in its own subaccount, so a bad weekend can never touch the rest of the account. We verified on mainnet that this flag is needed when the user also holds a cross position. And there is deliberately no stop-loss, because a stop would fire inside the very gap we are hedging."),
 dict(k="Closing on Monday",t="Close and sweep, atomically",code=CODE_CLOSE,
  n="Closing on Monday is a reduce-only, all-or-none buy, plus a transfer of the isolated margin back to the parent account, in a single transaction. Either the short is fully closed and the margin is home, or nothing happens. Phoenix orders need about seven hundred fifty thousand compute units, so we set the budget explicitly."),
 dict(k="Data and risk model",t="Every number comes from Phoenix",bul=["Weekend gaps: Phoenix candles, Friday US close → Monday US open, holiday-aware calendar","Backtest of 8 weekends: hedged vs unhedged P&amp;L, liquidation check per leverage, fees and funding","Funding: hourly Phoenix rates; positive means shorts get paid","Earnings: Phoenix market metadata (earningsDatesV2) with calendar reminders","Wallet risk: reads the wallet's xStocks and sizes a hedge for each"],
  n="Every number on screen comes from Phoenix. Weekend gaps come from perp candles, Friday close to Monday open, with a holiday-aware calendar. The backtest replays eight weekends, checks liquidation at each leverage, and charges real fees and funding. Earnings dates come from Phoenix market metadata."),
 dict(k="Reliability",t="Built for flaky public infrastructure",bul=["RPC fallback chain: configured RPC → fallbacks → public endpoints","Retry with backoff on Phoenix 429 rate limits","Short-lived memo cache for market data","Explicit compute budgets: 1.2M CU close, 400k CU collateral moves","Every transaction checked against the 1,232-byte limit"],
  n="It is built for flaky public infrastructure: an RPC fallback chain, retries on Phoenix rate limits, a short cache for market data, explicit compute budgets, and a size check on every transaction."),
 dict(k="Verified on mainnet",t="A doctor anyone can run",img="doctor.jpg",bul=["/api/doctor and /doctor.html","Live Phoenix data checks","simulateTransaction of the hedge, the close + isolated sweep, and a deposit","Nothing is signed or sent","Latest run: 0 failures"],
  n="Finally, a built-in doctor that anyone can run. It checks live Phoenix data and simulates the hedge, the close with the margin sweep, and a deposit against real mainnet accounts. Nothing is signed or sent. The latest run had zero failures."),
 dict(k="Code",t="<span style=\"font-size:88px\">github.com/umutdelek1/weekend-shield</span>",b="TypeScript · 78 tests · strict tsc · live at weekender-sol.vercel.app",big=True,
  n="Seventy-eight tests, strict type checking, and the full source is on GitHub. Thanks for watching."),
]
