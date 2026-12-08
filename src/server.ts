/**
 * Weekend Shield HTTP server: static web/ + JSON API. The server never holds keys and never signs:
 * it returns UNSIGNED transactions that the user signs in Solflare, and optionally relays signed ones.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, normalize, extname } from "node:path";
import { address } from "@solana/kit";
import { loadConfig, loadDotEnv, ROOT, type Config } from "./config.js";
import {
  assertCoveredByHolding, avgFundingPctPerHour, icsEarningsClose, backtestWeekends, demoHolding, recentMondayOpens, earningsInfo, icsEarnings, depositForHedge, validateCollateralMove, walletUsdc, gapStats, icsReminder, toReceipt, weekendGaps, fundingCostRange, fundingIntervalHours, fundingStats, hedgeSummary, isPubkey, lastWeekendGap, matchHoldings,
  replayWeekend, sizeHedge, validateHedge, ValidationError, fmtUsd, suggestLeverage, portfolioRisk, nextMarketBreak, lastMarketReopen,
} from "./core.js";
import { createGateway, type PhoenixGateway } from "./phoenix.js";
import { blockhashRpc, getTokenBalances, jupiterPrice, sendRawTx, txStatus } from "./solana.js";
import { runDoctor } from "./doctor.js";
import { buildUnsignedTx, isComputeBudgetIx, type Rpc } from "./tx.js";

export interface Deps {
  cfg: Config;
  phoenix: PhoenixGateway;
  rpc: Rpc;
  getBalances: typeof getTokenBalances;
  price: typeof jupiterPrice;
  send: typeof sendRawTx;
  status?: typeof txStatus;
}

/** cacheSeconds > 0: public data only (never wallet-specific), cached at the Vercel edge across instances. */
const json = (res: ServerResponse, code: number, body: unknown, cacheSeconds = 0) => {
  const cc = code === 200 && cacheSeconds > 0 ? `public, max-age=0, s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds * 2}` : "no-store";
  res.writeHead(code, { "content-type": "application/json", "cache-control": cc });
  res.end(JSON.stringify(body));
};

/** In-memory TTL cache with in-flight de-duplication (one Phoenix fetch per key per TTL per instance). */
export const memo = <T>(ttlMs: number) => {
  const store = new Map<string, { at: number; p: Promise<T> }>();
  return (key: string, fn: () => Promise<T>): Promise<T> => {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.p;
    const p = fn().catch((e) => { store.delete(key); throw e; });
    store.set(key, { at: Date.now(), p });
    if (store.size > 500) store.clear();
    return p;
  };
};

const readBody = async (req: IncomingMessage): Promise<unknown> => {
  // Vercel's Node runtime may already have parsed the body.
  const pre = (req as IncomingMessage & { body?: unknown }).body;
  if (pre !== undefined && pre !== null && pre !== "") {
    if (typeof pre === "string" || Buffer.isBuffer(pre)) {
      try { return JSON.parse(String(pre)); } catch { throw new ValidationError("invalid JSON"); }
    }
    return pre;
  }
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 64_000) throw new ValidationError("body too large");
  }
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    throw new ValidationError("invalid JSON");
  }
};

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

export const handlers = (d: Deps) => {
  const allowed = (s: string) => d.cfg.allowedSymbols.includes(s.toUpperCase());
  const xstockFor = (phoenixSym: string) => d.cfg.xstocks.find((x) => x.phoenix.toUpperCase() === phoenixSym.toUpperCase());

  const holdings = async (owner: string) => {
    if (!isPubkey(owner)) throw new ValidationError("owner must be a Solana address");
    let list = matchHoldings(await d.getBalances(d.cfg.rpcUrls, owner), d.cfg.xstocks).filter((h) => allowed(h.phoenix));
    if (list.length === 0 && d.cfg.demoMode) list = [demoHolding(d.cfg.xstocks)];
    return { owner, holdings: list };
  };

  const marketCache = memo<unknown>(15_000);
  const market = (symbol: string) => {
    const sym = symbol.toUpperCase();
    if (!allowed(sym)) throw new ValidationError(`symbol ${sym} is not allow-listed`);
    return marketCache(sym, () => marketUncached(sym)) as ReturnType<typeof marketUncached>;
  };
  const marketUncached = async (sym: string) => {
    const now = Date.now();
    const [m, rates, bars] = await Promise.all([
      d.phoenix.getMarket(sym),
      d.phoenix.getFundingRates(sym, 30).catch(() => []),
      d.phoenix.getCandles(sym, "1h", now - 10 * 86_400_000, now).catch(() => []),
    ]);
    const x = xstockFor(sym);
    const xPrice = x && x.mint !== "FILL_ME" ? await d.price(x.mint, d.cfg.jupApiKey) : null;
    const funding = fundingStats(rates);
    const gap = lastWeekendGap(bars, now);
    return {
      symbol: sym,
      exchangeSymbol: m.symbol,
      status: m.status,
      markPrice: m.markPrice,
      xstock: x?.xstock ?? null,
      xstockPrice: xPrice,
      basisPct: xPrice && m.markPrice > 0 ? ((m.markPrice - xPrice) / xPrice) * 100 : null,
      funding30d: funding,
      fundingIntervalHours: fundingIntervalHours(rates),
      weekendCostPer1kUsd: rates.length ? fundingCostRange(1000, funding, undefined, fundingIntervalHours(rates)) : null,
      lastWeekendGap: gap,
      earnings: earningsInfo(m.nextEarnings ?? null, now),
      caps: { maxNotionalUsd: d.cfg.maxNotionalUsd, maxLeverage: d.cfg.maxLeverage },
    };
  };

  const buildHedge = async (body: unknown) => {
    const h = validateHedge(body, d.cfg);
    const m = await d.phoenix.getMarket(h.symbol);
    // Phoenix reports "active" for open markets (verified live Dec 8 2026); block only obviously closed states.
    if (/clos|halt|pause|settl|delist/i.test(m.status ?? "")) throw new ValidationError(`market ${m.symbol} is not active (${m.status})`);
    // Only real holdings count here (never the DEMO card): no naked shorts.
    const balances = await d.getBalances(d.cfg.rpcUrls, h.owner);
    const owned = matchHoldings(balances, d.cfg.xstocks).find((x) => x.phoenix === h.symbol);
    const xs = xstockFor(h.symbol);
    const unitPrice = (xs && xs.mint !== "FILL_ME" ? await d.price(xs.mint, d.cfg.jupApiKey) : null) ?? m.markPrice;
    assertCoveredByHolding(h.notionalUsd, (owned?.amount ?? 0) * unitPrice);
    const trader = await d.phoenix.getTrader(h.owner);
    // Hedges already open on this market count against the same shares: no stacking into a naked short.
    const alreadyShortUsd = trader.positions.filter((p) => p.symbol === m.symbol && p.baseUnits < 0).reduce((s, p) => s + Math.abs(p.baseUnits) * m.markPrice, 0);
    if (alreadyShortUsd > 0 && h.notionalUsd + alreadyShortUsd > (owned?.amount ?? 0) * unitPrice * 1.02) {
      throw new ValidationError(`You already hedge ${fmtUsd(alreadyShortUsd)} of ${m.symbol}; adding ${fmtUsd(h.notionalUsd)} would exceed the shares you hold. Close or keep the existing hedge.`);
    }
    const sizing = sizeHedge(h.notionalUsd, h.leverage, m.markPrice, d.cfg.slippageBps);
    const deposit = depositForHedge(sizing.marginUsd, trader.availableCollateralUsd);
    const withDeposit = (body as { withDeposit?: unknown })?.withDeposit === true;
    if (deposit > 0) {
      if (!trader.exists) throw new ValidationError("No Phoenix account for this wallet yet. Open phoenix.trade once to create it, then come back.");
      const usdc = walletUsdc(balances);
      if (usdc < deposit) {
        throw new ValidationError(
          `This hedge needs ${fmtUsd(sizing.marginUsd)} margin; your Phoenix account has ${fmtUsd(trader.availableCollateralUsd)} free and your wallet ${fmtUsd(usdc)} USDC. Lower the size or raise leverage.`
        );
      }
      if (!withDeposit) {
        throw new ValidationError(`This hedge needs ${fmtUsd(deposit)} more USDC in your Phoenix account. It can be moved from your wallet in the same approval.`, { needDepositUsd: deposit, walletUsdc: usdc });
      }
    }
    const rates = await d.phoenix.getFundingRates(h.symbol, 30).catch(() => []);
    const fr = rates.length ? fundingCostRange(h.notionalUsd, fundingStats(rates), undefined, fundingIntervalHours(rates)) : null;
    const { ixs, estLiqPrice } = await d.phoenix.buildHedgeIxs({ owner: h.owner, market: m, qty: sizing.qty, limitPrice: sizing.limitPrice, transferAmount: sizing.transferAmount });
    const pre = deposit > 0 ? await d.phoenix.buildCollateralIxs({ owner: h.owner, usd: deposit, direction: "deposit" }) : [];
    let built: { tx: string; size: number };
    try {
      // one compute-budget set per transaction: keep the order's (higher) limit, drop the deposit's
      const preNoBudget = ixs.some(isComputeBudgetIx) ? pre.filter((ix) => !isComputeBudgetIx(ix)) : pre;
      built = await buildUnsignedTx(d.rpc, [...preNoBudget, ...ixs], address(h.owner));
    } catch (e) {
      // Deposit + order may not fit one transaction: ask the UI to deposit first (two approvals).
      if (pre.length && e instanceof Error && /bytes/.test(e.message)) {
        throw new ValidationError(`Moving ${fmtUsd(deposit)} USDC and opening the hedge don't fit one transaction: approve the deposit first, then the hedge.`, { needDepositUsd: deposit, separate: true });
      }
      throw e;
    }
    if (estLiqPrice) sizing.estLiqPrice = estLiqPrice;
    const summary = (deposit > 0 ? `First moves ${fmtUsd(deposit)} USDC from your wallet into your Phoenix account (same approval).\n` : "") + hedgeSummary(m.symbol, sizing, h.leverage, fr);
    return { tx: built.tx, txBytes: built.size, sizing, fundingCost: fr, depositUsd: deposit, summary };
  };

  /** Wallet-free quote: the same sizing + summary as build-hedge, without a transaction (preview mode). */
  const quote = async (symbol: string, notionalUsd: number, leverage: number) => {
    const h = validateHedge({ owner: "11111111111111111111111111111111", symbol, notionalUsd, leverage }, d.cfg);
    const m = await d.phoenix.getMarket(h.symbol);
    const sizing = sizeHedge(h.notionalUsd, h.leverage, m.markPrice, d.cfg.slippageBps);
    const rates = await d.phoenix.getFundingRates(h.symbol, 30).catch(() => []);
    const fr = rates.length ? fundingCostRange(h.notionalUsd, fundingStats(rates), undefined, fundingIntervalHours(rates)) : null;
    return { sizing, fundingCost: fr, summary: hedgeSummary(m.symbol, sizing, h.leverage, fr) };
  };

  const positions = async (owner: string) => {
    if (!isPubkey(owner)) throw new ValidationError("owner must be a Solana address");
    const [t, balances, open] = await Promise.all([
      d.phoenix.getTrader(owner),
      d.getBalances(d.cfg.rpcUrls, owner).catch(() => []),
      d.phoenix.listPositions(owner, { status: "open", limit: 50 }).catch(() => []),
    ]);
    const held = matchHoldings(balances, d.cfg.xstocks);
    const openedAt = new Map(open.map((p) => [`${p.marketSymbol}:${(p as { subaccountIndex?: number }).subaccountIndex ?? -1}`, p.openedAt]));
    // the last reopen after a weekend/holiday break (Tuesday after a Monday holiday)
    const lastMondayOpen = lastMarketReopen(Date.now());
    const hedges = await Promise.all(
      t.positions.filter((p) => p.baseUnits < 0).map(async (p) => {
        const sym = d.cfg.allowedSymbols.find((s) => p.symbol.toUpperCase().startsWith(s));
        const mark = sym ? await d.phoenix.getMarket(sym).then((m) => m.markPrice).catch(() => null) : null;
        const h = held.find((x) => x.phoenix === sym);
        const shortUnits = Math.abs(p.baseUnits);
        return {
          ...p,
          baseSymbol: sym ?? null,
          markPrice: mark,
          /** % rise from here that reaches the liquidation price */
          liqDistancePct: mark && p.liquidationPriceUsd ? ((p.liquidationPriceUsd - mark) / mark) * 100 : null,
          /** hedge size as % of the shares still held (xStock 1:1 with the share) */
          coveragePct: h && h.amount > 0 ? (shortUnits / h.amount) * 100 : null,
          heldUnits: h?.amount ?? 0,
          openedAt: openedAt.get(`${p.symbol}:${p.subaccountIndex}`) ?? null,
          /** opened before the last Monday open, i.e. it already carried the user through a weekend gap */
          weekendPassed: (() => { const o = openedAt.get(`${p.symbol}:${p.subaccountIndex}`); return o ? Date.parse(o) < lastMondayOpen : false; })(),
        };
      })
    );
    return { ...t, walletUsdc: walletUsdc(balances), hedges };
  };

  const buildCollateral = async (body: unknown) => {
    const owner = (body as { owner?: unknown })?.owner;
    if (!isPubkey(owner)) throw new ValidationError("owner must be a Solana address");
    const [t, balances] = await Promise.all([d.phoenix.getTrader(owner), d.getBalances(d.cfg.rpcUrls, owner)]);
    if (!t.exists) throw new ValidationError("No Phoenix account for this wallet yet. Open phoenix.trade once to create it, then come back.");
    const v = validateCollateralMove(body, walletUsdc(balances), t.availableCollateralUsd, Math.max(d.cfg.maxNotionalUsd, 100));
    const ixs = await d.phoenix.buildCollateralIxs(v);
    const { tx, size } = await buildUnsignedTx(d.rpc, ixs, address(v.owner));
    return {
      tx,
      txBytes: size,
      summary: v.direction === "deposit"
        ? `Move ${fmtUsd(v.usd)} USDC from your wallet into your Phoenix account (used as hedge margin).`
        : `Move ${fmtUsd(v.usd)} USDC from your Phoenix account back to your wallet.`,
    };
  };

  const buildUnwind = async (body: unknown) => {
    const b = (body ?? {}) as { owner?: unknown; symbol?: unknown; subaccountIndex?: unknown };
    if (!isPubkey(b.owner)) throw new ValidationError("owner must be a Solana address");
    const sym = String(b.symbol ?? "").toUpperCase();
    if (!allowed(sym)) throw new ValidationError(`symbol ${sym} is not allow-listed`);
    const m = await d.phoenix.getMarket(sym);
    const t = await d.phoenix.getTrader(b.owner);
    // the hedge the user tapped (by subaccount); otherwise the newest isolated one
    const wanted = Number.isInteger(b.subaccountIndex) ? (b.subaccountIndex as number) : null;
    const pos = t.positions.filter((p) => p.symbol === m.symbol && p.baseUnits < 0 && (wanted === null || p.subaccountIndex === wanted)).sort((a, b2) => b2.subaccountIndex - a.subaccountIndex)[0];
    if (!pos) throw new ValidationError(`No open ${m.symbol} short found`);
    const limitPrice = m.markPrice * (1 + d.cfg.slippageBps / 10_000);
    const ixs = await d.phoenix.buildUnwindIxs({ owner: b.owner, market: m, position: pos, limitPrice });
    const { tx, size } = await buildUnsignedTx(d.rpc, ixs, address(b.owner));
    return {
      tx,
      txBytes: size,
      summary: `Close (reduce-only buy) your ${Math.abs(pos.baseUnits)} ${m.symbol} short at a price no worse than ${fmtUsd(limitPrice)}, then move its margin back to your Phoenix account (withdraw to wallet in the Phoenix app).`,
    };
  };

  const replay = async (symbol: string, holdingValueUsd: number, ratio: number) => {
    const now = Date.now();
    const bars = await d.phoenix.getCandles(symbol.toUpperCase(), "1h", now - 10 * 86_400_000, now);
    const gap = lastWeekendGap(bars, now);
    if (!gap) return { gap: null };
    return { gap, ...replayWeekend(holdingValueUsd, holdingValueUsd * ratio, gap.gapPct) };
  };

  // Last N weekends: how big the gaps were and whether a 1x/2x/3x short would have survived them.
  const statsCache = memo<Awaited<ReturnType<typeof weekendStatsUncached>>>(10 * 60_000);
  const weekendStats = async (symbol: string, weeks: number) => {
    const sym = symbol.toUpperCase();
    if (!allowed(sym)) throw new ValidationError(`symbol ${sym} is not allow-listed`);
    const n = Math.min(12, Math.max(2, Math.floor(weeks) || 8));
    return statsCache(`${sym}:${n}`, () => weekendStatsUncached(sym, n));
  };
  const weekendStatsUncached = async (sym: string, n: number) => {
    const now = Date.now();
    const from = now - (n * 7 + 4) * 86_400_000;
    const [bars, rates, m] = await Promise.all([
      d.phoenix.getCandles(sym, "1h", from, now),
      d.phoenix.getFundingRates(sym, n * 7 + 4).catch(() => []),
      d.phoenix.getMarket(sym).catch(() => null),
    ]);
    const interval = rates.length ? fundingIntervalHours(rates) : 1;
    const gaps = weekendGaps(bars, now, n).map((g) => ({ ...g, fundingPctPerHour: avgFundingPctPerHour(rates, g.fridayCloseTime, g.reopenTime, interval) }));
    const meanFundingPctPerHour = rates.length ? fundingStats(rates).meanPct / interval : 0;
    const body = {
      symbol: sym, gaps, stats: gapStats(gaps, [1, 2, d.cfg.maxLeverage].filter((v, i, a) => a.indexOf(v) === i)),
      meanFundingPctPerHour, takerFee: m?.takerFee ?? 0.00035,
      // default strategy shown on the card (the page recomputes it live with the sliders)
      backtest: backtestWeekends(gaps, { ratio: 0.5, leverage: 2, takerFee: m?.takerFee, fallbackFundingPctPerHour: meanFundingPctPerHour }),
      // highest leverage whose liquidation cushion the worst weekend high used at most 60% of
      suggested: suggestLeverage(gaps, d.cfg.maxLeverage),
      // for /api/compare: funding for a short per $1k over one weekend (this window's mean) and the next report
      fundingPer1k: rates.length ? fundingCostRange(1000, fundingStats(rates), undefined, interval).expected : null,
      earnings: earningsInfo(m?.nextEarnings ?? null, now),
    };
    return body;
  };

  // Whole-wallet weekend risk (read-only, works for any address): value, worst past weekend, margin to protect it all.
  const risk = async (owner: string) => {
    const { holdings: list } = await holdings(owner);
    const real = list.filter((h) => !h.demo);
    if (!real.length) return { owner, portfolio: null };
    const rows = await Promise.all(real.map(async (h) => {
      const [m, st] = await Promise.all([market(h.phoenix), weekendStats(h.phoenix, 8)]);
      const price = m.xstockPrice ?? m.markPrice;
      return { symbol: h.phoenix, xstock: h.xstock, valueUsd: h.amount * price, gaps: st.gaps, suggested: st.suggested.leverage };
    }));
    // one leverage for the whole wallet: the most conservative per-holding suggestion
    const leverage = Math.min(2, ...rows.map((r) => r.suggested));
    return { owner, portfolio: portfolioRisk(rows, { ratio: 0.5, leverage, maxNotionalUsd: d.cfg.maxNotionalUsd }) };
  };

  // Every supported xStock side by side: weekend gap size, funding for a short, suggested leverage. Public data.
  const compareCache = memo<unknown>(10 * 60_000);
  const compare = () => compareCache("all", async () => {
    const syms = d.cfg.xstocks.map((x) => x.phoenix.toUpperCase()).filter((s, i, a) => allowed(s) && a.indexOf(s) === i);
    // weekend-stats alone carries every column (one Phoenix fetch set per symbol instead of two)
    const row = async (sym: string) => {
      try {
        const st = await weekendStats(sym, 8);
        const x = xstockFor(sym);
        return {
          symbol: sym, xstock: x?.xstock ?? sym, name: x?.name ?? sym,
          weekends: st.stats?.weekends ?? 0, meanAbsGapPct: st.stats?.meanAbsGapPct ?? null,
          worstDownPct: st.stats?.worstDownPct ?? null, worstUpPct: st.stats?.worstUpPct ?? null,
          lastGapPct: st.gaps[0]?.gapPct ?? null,
          fundingPer1k: st.fundingPer1k,
          suggestedLeverage: st.suggested.leverage,
          earnings: st.earnings ? { date: st.earnings.date, soon: st.earnings.soon } : null,
        };
      } catch (e) {
        return { symbol: sym, error: (e as Error).message };
      }
    };
    // three symbols at a time: fast on a cold cache, still gentle on the Phoenix API rate limit
    const rows: Awaited<ReturnType<typeof row>>[] = [];
    for (let i = 0; i < syms.length; i += 3) rows.push(...(await Promise.all(syms.slice(i, i + 3).map(row))));
    // (Phoenix 429s are retried with backoff inside the gateway)
    return { rows, at: Date.now() };
  });

  const isHedgeRecord = (p: { marketSymbol: string; side: string }) =>
    p.side === "short" && d.cfg.allowedSymbols.some((s) => p.marketSymbol.toUpperCase().startsWith(s));

  // Protection receipts: Phoenix's own position history (realized PnL, funding, fees), nothing stored by us.
  const receipts = async (owner: string) => {
    if (!isPubkey(owner)) throw new ValidationError("owner must be a Solana address");
    const list = await d.phoenix.listPositions(owner, { limit: 50 }).catch(() => []);
    return { owner, receipts: list.filter(isHedgeRecord).map((p) => toReceipt(p)) };
  };

  const receipt = async (owner: string, id: string) => {
    if (!isPubkey(owner)) throw new ValidationError("owner must be a Solana address");
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(id)) throw new ValidationError("bad position id");
    const p = await d.phoenix.getPosition(owner, id);
    if (!isHedgeRecord(p)) throw new ValidationError("not a Weekend Shield hedge (short on an allow-listed market)");
    return { owner, receipt: toReceipt(p) };
  };

  const reminder = async (symbol: string, kind = "monday") => {
    const sym = symbol.toUpperCase();
    if (!allowed(sym)) throw new ValidationError(`symbol ${sym} is not allow-listed`);
    if (kind === "earnings" || kind === "earnings-close") {
      const e = (await d.phoenix.getMarket(sym)).nextEarnings;
      if (!e) throw new ValidationError(`No upcoming earnings date for ${sym}`);
      return (kind === "earnings" ? icsEarnings : icsEarningsClose)(sym, e, Date.now(), d.cfg.publicBaseUrl ?? "");
    }
    return icsReminder(sym, Date.now(), d.cfg.publicBaseUrl ?? "");
  };

  const send = async (body: unknown) => {
    const s = (body as { signedTx?: unknown })?.signedTx;
    if (typeof s !== "string" || s.length < 100 || s.length > 4000) throw new ValidationError("signedTx must be base64");
    const signature = await d.send(d.cfg.rpcUrls, s);
    return { signature, explorer: `https://solscan.io/tx/${signature}` };
  };

  /** Poll target for the UI after /api/send: has the transaction landed, and did it fail? */
  const status = async (sig: string) => {
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) throw new ValidationError("bad signature");
    const s = await (d.status ?? txStatus)(d.cfg.rpcUrls, sig);
    return { signature: sig, ...s, ok: s.err === null && (s.confirmation === "confirmed" || s.confirmation === "finalized") };
  };

  return { holdings, market, quote, buildHedge, buildUnwind, buildCollateral, positions, replay, send, status, weekendStats, risk, compare, receipts, receipt, reminder };
};

/** Tiny per-IP limiter for transaction-building routes (no keys at risk, but keeps RPC/API quotas sane). */
const limiter = (perMinute: number) => {
  const hits = new Map<string, number[]>();
  return (ip: string): boolean => {
    const now = Date.now();
    const arr = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    arr.push(now);
    hits.set(ip, arr);
    if (hits.size > 10_000) hits.clear();
    return arr.length <= perMinute;
  };
};

/** One request handler for both the local node:http server and the Vercel function (api/index.mjs). */
export const createRequestHandler = (d: Deps, opts: { serveStatic?: boolean } = {}) => {
  const h = handlers(d);
  const allow = limiter(30);
  const allowDoctor = limiter(6);
  const webDir = join(ROOT, "web");
  return async (req: IncomingMessage, res: ServerResponse): Promise<unknown> => {
    const url = new URL(req.url ?? "/", "http://x");
    // Vercel rewrite /api/:path* -> /api?__path=:path* (in case the platform hands us the rewritten URL)
    const viaRewrite = url.searchParams.get("__path");
    if (viaRewrite !== null && /^\/api(\/index(\.mjs|\.js)?)?\/?$/.test(url.pathname)) {
      url.pathname = `/api/${viaRewrite}`;
      url.searchParams.delete("__path");
    }
    const q = (k: string) => url.searchParams.get(k) ?? "";
    try {
      if (url.pathname.startsWith("/api/")) {
        const route = `${req.method} ${url.pathname}`;
        if (req.method === "POST" && !allow(ip(req))) return json(res, 429, { error: "Too many requests, wait a minute." });
        switch (route) {
          case "GET /api/config":
            return json(res, 200, { caps: { maxNotionalUsd: d.cfg.maxNotionalUsd, maxLeverage: d.cfg.maxLeverage }, allowedSymbols: d.cfg.allowedSymbols, publicBaseUrl: d.cfg.publicBaseUrl, demoMode: d.cfg.demoMode, marketBreak: nextMarketBreak() });
          case "GET /api/holdings": return json(res, 200, await h.holdings(q("owner")));
          case "GET /api/market": return json(res, 200, await h.market(q("symbol")), 15);
          case "GET /api/positions": return json(res, 200, await h.positions(q("owner")));
          case "GET /api/replay": return json(res, 200, await h.replay(q("symbol"), Number(q("value")) || 1000, Number(q("ratio")) || 1), 300);
          case "GET /api/doctor": {
            if (!allowDoctor(ip(req))) return json(res, 429, { error: "Too many checks, wait a minute." });
            const owner = q("owner");
            if (owner && !isPubkey(owner)) throw new ValidationError("owner must be a Solana address");
            return json(res, 200, await runDoctor(d.cfg, owner, undefined, { sample: !owner && q("sample") === "1" }));
          }
          case "GET /api/risk": {
            // heavy (several Phoenix fetches per holding) and not used by the page: same budget as the doctor
            if (!allowDoctor(ip(req))) return json(res, 429, { error: "Too many requests, wait a minute." });
            return json(res, 200, await h.risk(q("owner")));
          }
          case "GET /api/compare": return json(res, 200, await h.compare(), 600);
          case "GET /api/weekend-stats": return json(res, 200, await h.weekendStats(q("symbol"), Number(q("weeks")) || 8), 600);
          case "GET /api/quote": return json(res, 200, await h.quote(q("symbol"), Number(q("notional")), Number(q("leverage"))), 15);
          case "GET /api/status": return json(res, 200, await h.status(q("sig")));
          case "GET /api/receipts": return json(res, 200, await h.receipts(q("owner")));
          case "GET /api/receipt": return json(res, 200, await h.receipt(q("owner"), q("id")));
          case "GET /api/reminder.ics": {
            const kind = ["earnings", "earnings-close"].includes(q("kind")) ? q("kind") : "monday";
            const r = await h.reminder(q("symbol"), kind);
            res.writeHead(200, { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="weekend-shield-${q("symbol").toUpperCase().replace(/[^A-Z0-9]/g, "")}-${kind}.ics"` });
            return res.end(r.ics);
          }
          case "POST /api/build-hedge": return json(res, 200, await h.buildHedge(await readBody(req)));
          case "POST /api/build-collateral": return json(res, 200, await h.buildCollateral(await readBody(req)));
          case "POST /api/build-unwind": return json(res, 200, await h.buildUnwind(await readBody(req)));
          case "POST /api/send": return json(res, 200, await h.send(await readBody(req)));
          default: return json(res, 404, { error: "not found" });
        }
      }
      if (!opts.serveStatic) return json(res, 404, { error: "not found" });
      const rel = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\.\.[/\\])+/, "");
      const file = join(webDir, rel);
      if (!file.startsWith(webDir)) return json(res, 403, { error: "forbidden" });
      const buf = await readFile(file).catch(() => null);
      if (!buf) return json(res, 404, { error: "not found" });
      // Same security headers as vercel.json. No script-src restriction on purpose: wallet in-app browsers inject providers.
      res.writeHead(200, {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
        "content-security-policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
      });
      res.end(buf);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      json(res, e instanceof ValidationError ? 400 : 502, { error: msg, ...(e instanceof ValidationError && e.data ? { data: e.data } : {}) });
    }
  };
};

const ip = (req: IncomingMessage): string =>
  String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim() || req.socket?.remoteAddress || "?";

export const makeServer = (d: Deps) => createServer(createRequestHandler(d, { serveStatic: true }));

/** Production dependencies (real RPC, Phoenix, Jupiter). */
export const prodDeps = (cfg: Config): Deps => ({
  cfg,
  phoenix: createGateway(cfg.phoenixApiUrl, cfg.rpcUrl, cfg.traderPdaIndex),
  rpc: blockhashRpc(cfg.rpcUrls),
  getBalances: getTokenBalances,
  price: jupiterPrice,
  send: sendRawTx,
  status: txStatus,
});

const isMain = !process.env.VERCEL && process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop()!);
if (isMain) {
  loadDotEnv();
  const cfg = loadConfig();
  const deps = prodDeps(cfg);
  makeServer(deps).listen(cfg.port, () => {
    console.log(`Weekend Shield on http://localhost:${cfg.port}`);
    if (cfg.publicBaseUrl) {
      const u = encodeURIComponent(cfg.publicBaseUrl);
      console.log(`Solflare link: https://solflare.com/ul/v1/browse/${u}?ref=${u}`);
    }
  });
}
