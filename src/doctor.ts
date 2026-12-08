/**
 * Live self-check, shared by the CLI (`npm run doctor -- <wallet>`) and the web page (/doctor.html -> GET /api/doctor).
 * Verifies every live assumption (originally marked TODO(live)) against the real Phoenix / Solana / Jupiter APIs, and simulates a $1 deposit
 * and a $10 hedge on-chain (simulateTransaction, sigVerify off). Nothing is ever signed or sent.
 */
import { address } from "@solana/kit";
import { createPhoenixClient } from "@ellipsis-labs/rise";
import type { Config } from "./config.js";
import { fundingIntervalHours, fundingStats, gapStats, isPubkey, matchHoldings, sizeHedge, weekendGaps } from "./core.js";
import { RisePhoenixGateway } from "./phoenix.js";
import { blockhashRpc, getTokenBalances, jupiterPrice, rpcCall, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./solana.js";
import { buildUnsignedTx } from "./tx.js";

export interface DoctorResult { lines: string[]; fails: number; warns: number; report: string }

/**
 * opts.sample: with no wallet given, borrow a recently active Phoenix trader's PUBLIC address (fee payer of a recent NVDA fill)
 * to run the account/simulation checks. Simulation only, nothing signed; the address is masked in the report.
 */
export const runDoctor = async (cfg: Config, owner = "", log: (s: string) => void = () => {}, opts: { sample?: boolean } = {}): Promise<DoctorResult> => {
const lines: string[] = [];
let fails = 0;
let warns = 0;
const out = (s: string) => { lines.push(s); log(s); };
const ok = (name: string, detail = "") => out(`PASS  ${name}${detail ? "  — " + detail : ""}`);
const warn = (name: string, detail: string) => { warns++; out(`WARN  ${name}  — ${detail}`); };
const fail = (name: string, detail: string) => { fails++; out(`FAIL  ${name}  — ${detail}`); };
const short = (v: unknown, n = 600) => { const s = JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)); return s.length > n ? s.slice(0, n) + "…" : s; };
const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); } catch (e) { fail(name, e instanceof Error ? e.message : String(e)); }
};

const client = createPhoenixClient({ apiUrl: cfg.phoenixApiUrl, rpcUrl: cfg.rpcUrl, ws: false });
const gw = new RisePhoenixGateway(client, cfg.traderPdaIndex);
const rpc = blockhashRpc(cfg.rpcUrls);

out(`Weekend Shield doctor · ${new Date().toISOString()} · node ${process.version}`);
out(`RPC ${cfg.rpcUrls.map((u) => new URL(u).host).join(" → ")} · Phoenix ${cfg.phoenixApiUrl} · wallet ${owner || "(none: pass your address for account checks)"}`);
out("");

await step("Solana RPC", async () => {
  for (const u of cfg.rpcUrls) {
    const host = new URL(u).host;
    try {
      const r = await rpcCall<{ value: { blockhash: string } }>([u], "getLatestBlockhash", []);
      ok(`RPC ${host}`, `blockhash ${r.value.blockhash.slice(0, 8)}…`);
    } catch (e) {
      warn(`RPC ${host}`, `${(e as Error).message.slice(0, 120)} (the next RPC in the list is used automatically)`);
    }
  }
  const { value } = await rpc.getLatestBlockhash().send();
  ok("Solana RPC with fallback", `blockhash ${value.blockhash.slice(0, 8)}…`);
});

await step("xStock mints", async () => {
  for (const x of cfg.xstocks) {
    if (!isPubkey(x.mint)) { fail(`mint ${x.xstock}`, "not a valid address"); continue; }
    const r = await rpcCall<{ value: { owner: string } | null }>(cfg.rpcUrls, "getAccountInfo", [x.mint, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
    const prog = r.value?.owner;
    const price = await jupiterPrice(x.mint, cfg.jupApiKey);
    if (!prog) fail(`mint ${x.xstock}`, "account not found on chain");
    else if (prog !== TOKEN_2022_PROGRAM && prog !== TOKEN_PROGRAM) fail(`mint ${x.xstock}`, `owned by ${prog}, not a token program`);
    else if (price === null) warn(`mint ${x.xstock}`, `on chain (${prog === TOKEN_2022_PROGRAM ? "Token-2022" : "SPL"}) but Jupiter has no price — set JUP_API_KEY?`);
    else ok(`mint ${x.xstock}`, `${prog === TOKEN_2022_PROGRAM ? "Token-2022" : "SPL"}, Jupiter $${price}`);
  }
});

let markets: { symbol: string; marketStatus?: string }[] = [];
await step("Phoenix markets", async () => {
  markets = (await client.api.markets().getMarkets()) as unknown as typeof markets;
  ok("Phoenix markets", `${markets.length} markets`);
  out(`      allow-listed found: ${cfg.allowedSymbols.filter((x) => markets.some((m) => m.symbol === x)).join(", ")} (of ${markets.length} markets)`);
  out(`      status values seen: ${[...new Set(markets.map((m) => m.marketStatus))].join(", ")}`);

});

const resolved: Record<string, string> = {};
for (const sym of cfg.allowedSymbols) {
  await step(`market ${sym}`, async () => {
    const m = await gw.getMarket(sym);
    resolved[sym] = m.symbol;
    const x = cfg.xstocks.find((e) => e.phoenix === sym);
    const xp = x ? await jupiterPrice(x.mint, cfg.jupApiKey) : null;
    const basis = xp && m.markPrice > 0 ? ((m.markPrice - xp) / xp) * 100 : null;
    const detail = `${m.symbol} status=${m.status} mid=$${m.markPrice} tick=${m.tickSize} lotsDec=${m.baseLotsDecimals}${basis === null ? "" : ` basis=${basis.toFixed(2)}%`}`;
    if (!(m.markPrice > 0)) fail(`market ${sym}`, `${detail} (no orderbook mid)`);
    else if (basis !== null && Math.abs(basis) > 5) warn(`market ${sym}`, `${detail} (basis > 5%: wrong market or units?)`);
    else ok(`market ${sym}`, detail);
  });
}

const probe = cfg.allowedSymbols.find((s) => resolved[s]) ?? "NVDA";
await step(`funding ${probe}`, async () => {
  const rates = await gw.getFundingRates(probe, 30);
  if (!rates.length) return warn(`funding ${probe}`, "no funding history returned");
  const ts = rates.map((r) => Number(r.timestamp));
  const st = fundingStats(rates);
  const unit = Math.max(...ts) > 1e12 ? "ms" : "s";
  ok(`funding ${probe}`, `${rates.length} points, timestamps in ${unit}, interval ~${fundingIntervalHours(rates)}h, mean ${st.meanPct.toFixed(5)}%/interval`);
  out(`      newest 3 raw: ${short(rates.slice(-3))}`);
  out(`      sign convention: positive = longs pay shorts, paid hourly (Phoenix formula, same as Hyperliquid) — verified Dec 8 2026`);
});

await step(`candles ${probe}`, async () => {
  const now = Date.now();
  const bars = await gw.getCandles(probe, "1h", now - 60 * 86_400_000, now);
  if (!bars.length) return fail(`candles ${probe}`, "no bars");
  const unit = bars[0]!.time > 1e12 ? "ms" : "s (!! code expects ms)";
  const gaps = weekendGaps(bars, now, 8);
  const s = gapStats(gaps, [1, 2, 3]);
  const hasMark = bars.some((b) => b.markClose !== undefined);
  (gaps.length >= 6 ? ok : warn)(`candles ${probe}`, `${bars.length} bars, time in ${unit}, mark fields ${hasMark ? "present" : "absent"}, ${gaps.length}/8 weekends measured`);
  if (s) out(`      8w: mean |gap| ${s.meanAbsGapPct.toFixed(2)}%, worst down ${s.worstDownPct.toFixed(2)}%, worst up ${s.worstUpPct.toFixed(2)}%, liq hits 1x/2x/3x = ${s.liquidations.map((l) => l.weekendsHit).join("/")}`);
  out(`      gaps: ${gaps.map((g) => `${new Date(g.reopenTime).toISOString().slice(5, 10)} ${g.gapPct.toFixed(2)}%`).join(" · ")}`);
});

let sampleMode = false;
if (!owner && opts.sample) {
  await step("sample trader", async () => {
    // Look through recent fills on the allow-listed equity perps. Best: an account with an ISOLATED short (subaccount > 0),
    // so the close + child->parent margin sweep can be simulated too. Then: any short. Then: any funded account.
    const wanted = new Set(Object.values(resolved));
    const seen = new Set<string>();
    let fallback = "";
    let crossShort = "";
    const t0 = Date.now();
    outer: for (const sym of cfg.allowedSymbols.map((x) => resolved[x]).filter(Boolean) as string[]) {
      const fills = await client.api.trades().getMarketFills(sym, { limit: 25 } as never).catch(() => ({ data: [] }));
      for (const f of fills.data.slice(0, 6)) {
        if (Date.now() - t0 > 30_000 || seen.size >= 15) break outer;
        const sig = (f as { transactionSignature?: string }).transactionSignature;
        if (!sig) continue;
        const tx = await rpcCall<{ transaction?: { message?: { accountKeys?: string[] } } } | null>(cfg.rpcUrls, "getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 0 }]).catch(() => null);
        const payer = tx?.transaction?.message?.accountKeys?.[0];
        if (!payer || seen.has(payer)) continue;
        seen.add(payer);
        const t = await gw.getTrader(payer).catch(() => null);
        if (!t?.exists || t.availableCollateralUsd < 6) continue;
        fallback ||= payer;
        // Any isolated short (any market) exercises the close + child->parent margin sweep, which is market-independent.
        if (t.positions.some((p) => p.baseUnits < 0 && p.subaccountIndex > 0)) { owner = payer; break outer; }
        if (t.positions.some((p) => wanted.has(p.symbol) && p.baseUnits < 0)) crossShort ||= payer;
      }
    }
    owner ||= crossShort || fallback;
    out(`      searched ${seen.size} recent traders`);
    if (!owner) return warn("sample trader", "no recent trader with free collateral found; pass your own wallet instead");
    sampleMode = true;
    ok("sample trader", `using a recently active Phoenix trader ${owner.slice(0, 4)}…${owner.slice(-4)} (public address, simulation only)`);
  });
}

if (owner) {
  if (!isPubkey(owner)) fail("wallet", "not a valid Solana address");
  else {
    if (!sampleMode) await step("wallet holdings", async () => {
      const h = matchHoldings(await getTokenBalances(cfg.rpcUrls, owner), cfg.xstocks);
      (h.length ? ok : warn)("wallet holdings", h.length ? h.map((x) => `${x.xstock} ${x.amount}`).join(", ") : "no supported xStock in this wallet (hedging will be refused: buy a little NVDAx first)");
    });
    let collateral = 0;
    await step("trader snapshot shape", async () => {
      const snap = await client.api.traders().getTraderStateSnapshot(owner, { traderPdaIndex: cfg.traderPdaIndex });
      const subs = (snap as unknown as { snapshot: { subaccounts: Record<string, unknown>[] } }).snapshot.subaccounts ?? [];
      ok("trader snapshot shape", `${subs.length} subaccounts; keys of first: ${Object.keys(subs[0] ?? {}).join(", ")}`);
      const row = subs.flatMap((s) => (Array.isArray(s.positions) ? (s.positions as unknown[]) : []))[0];
      if (row) out(`      first position row: ${short(row, 700)}`);
    });
    await step("Phoenix account", async () => {
      const t = await gw.getTrader(owner);
      collateral = t.availableCollateralUsd;
      if (!t.exists) return warn("Phoenix account", "no Phoenix account for this wallet yet: register + deposit USDC at phoenix.trade");
      (collateral >= 6 ? ok : warn)("Phoenix account", `free collateral $${collateral.toFixed(2)}, open positions: ${t.positions.length ? t.positions.slice(0, 8).map((p) => `${p.symbol} ${p.baseUnits}`).join(", ") + (t.positions.length > 8 ? ` … (+${t.positions.length - 8} more)` : "") : "none"}`);
    });
    await step("position history API", async () => {
      const ps = await gw.listPositions(owner, { limit: 5 });
      ok("position history API", `${ps.length} positions returned`);
      if (ps[0]) out(`      newest raw: ${short(sampleMode ? { ...ps[0], userPubkey: "(masked)" } : ps[0], 900)}`);
    });
    await step("SIMULATED $1 USDC deposit (not signed, not sent)", async () => {
      const ixs = await gw.buildCollateralIxs({ owner, usd: 1, direction: "deposit" });
      const { tx, size } = await buildUnsignedTx(rpc, ixs, address(owner));
      const sim = await rpcCall<{ value: { err: unknown; logs: string[] | null } }>(cfg.rpcUrls, "simulateTransaction", [tx, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }]);
      if (sim.value.err === null) ok("SIMULATED $1 deposit", `${ixs.length} ixs, ${size} bytes — would succeed`);
      else warn("SIMULATED $1 deposit", `${ixs.length} ixs, ${size} bytes, error ${short(sim.value.err)} (expected if the wallet has no USDC)\n        ${(sim.value.logs ?? []).slice(-8).join("\n        ")}`);
    });
    await step("SIMULATED close of an existing short (not signed, not sent)", async () => {
      const t = await gw.getTrader(owner);
      const syms = new Set(Object.values(resolved));
      // prefer an isolated short (exercises the child->parent margin sweep), then any short on an allow-listed market
      const shorts = t.positions.filter((p) => p.baseUnits < 0);
      // prefer: isolated short on an allow-listed market > isolated short on any market (same sweep path) > cross short
      const pos =
        shorts.find((p) => p.subaccountIndex > 0 && syms.has(p.symbol)) ??
        shorts.find((p) => p.subaccountIndex > 0) ??
        shorts.filter((p) => syms.has(p.symbol)).sort((a, b) => b.subaccountIndex - a.subaccountIndex)[0];
      if (!pos) return ok("SIMULATED close", "no suitable open short on this account; skipped");
      const base = Object.keys(resolved).find((k) => resolved[k] === pos.symbol) ?? pos.symbol;
      const m = await gw.getMarket(base);
      const ixs = await gw.buildUnwindIxs({ owner, market: m, position: pos, limitPrice: m.markPrice * (1 + cfg.slippageBps / 10_000) });
      const { tx, size } = await buildUnsignedTx(rpc, ixs, address(owner));
      const sim = await rpcCall<{ value: { err: unknown; logs: string[] | null; unitsConsumed?: number } }>(cfg.rpcUrls, "simulateTransaction", [tx, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }]);
      const kind = pos.subaccountIndex > 0 ? "ISOLATED (close + margin sweep to parent)" : "cross";
      if (sim.value.err === null) ok("SIMULATED close", `${m.symbol} short ${pos.baseUnits}, ${kind}, subaccount ${pos.subaccountIndex}: ${ixs.length} ixs, ${size} bytes, ${sim.value.unitsConsumed ?? "?"} CU — would succeed`);
      else fail("SIMULATED close", `${m.symbol} ${kind}: ${ixs.length} ixs, ${size} bytes, error ${short(sim.value.err)}\n        ${(sim.value.logs ?? []).slice(-12).join("\n        ")}`);
    });
    await step("SIMULATED $10 hedge (not signed, not sent)", async () => {
      const m = await gw.getMarket(probe);
      const s = sizeHedge(10, 2, m.markPrice, cfg.slippageBps);
      const { ixs } = await gw.buildHedgeIxs({ owner, market: m, qty: s.qty, limitPrice: s.limitPrice, transferAmount: s.transferAmount });
      const { tx, size } = await buildUnsignedTx(rpc, ixs, address(owner));
      const sim = await rpcCall<{ value: { err: unknown; logs: string[] | null; unitsConsumed?: number } }>(cfg.rpcUrls, "simulateTransaction", [tx, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }]);
      const logs = (sim.value.logs ?? []).slice(-12).join("\n        ");
      if (sim.value.err === null) ok("SIMULATED $10 hedge", `${ixs.length} ixs, ${size} bytes, ${sim.value.unitsConsumed ?? "?"} CU — would succeed`);
      else (collateral < 6 ? warn : fail)("SIMULATED $10 hedge", `${ixs.length} ixs, ${size} bytes, error ${short(sim.value.err)}${collateral < 6 ? " (expected without USDC in Phoenix)" : ""}\n        ${logs}`);
    });
  }
}

out("");
out(`RESULT: ${fails} FAIL, ${warns} WARN. ${fails + warns ? "Send this report to Claude / your agent." : "All good: you can record the demo."}`);
return { lines, fails, warns, report: lines.join("\n") + "\n" };
};
