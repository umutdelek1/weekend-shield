/**
 * Every Phoenix Rise SDK (v0.13.0) call lives in this file.
 * Names verified against node_modules/@ellipsis-labs/rise/src:
 *   - api.markets().getMarkets, api.orderbook().getOrderbook
 *   - api.funding().getFundingRateHistory(symbol, {startTime,endTime,limit})  -> GET /v1/funding/{symbol}/rates
 *   - api.candles().getCandlesV2(symbol, {timeframe, from, to, limit})         -> GET /v1/candles_v2/{symbol}
 *   - api.orders().placeIsolatedMarketOrderEnhanced(PlaceIsolatedMarketOrderRequest) (transferAmount, maxPriceInTicks)
 *   - api.traders().getTraderStateSnapshot(owner, {traderPdaIndex})
 *   - ixs.buildPlaceMarketOrder (+ OrderFlags.ReduceOnly packet), ixs.buildTransferCollateralChildToParent
 * Assumptions first marked TODO(live) were checked against mainnet on Dec 8 2026 by src/doctor.ts (live data + simulateTransaction);
 * the comments below say which are verified and which remain open.
 */
import {
  baseUnitsToBaseLotsWithMarketParams,
  createPhoenixClient,
  orderPriceUsdToTicksWithMarketParams,
  OrderFlags,
  Side,
  type PhoenixClient,
} from "@ellipsis-labs/rise";
import { nextEarnings, type Bar, type EarningsDate, type FundingPoint, type PositionRecord } from "./core.js";
import { computeBudgetIxs, isComputeBudgetIx, type Ix } from "./tx.js";

export const QUOTE_LOTS_PER_USD = 1_000_000;
const TF_MS: Record<string, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000 };

export interface MarketInfo {
  symbol: string; // exchange symbol
  status: string;
  markPrice: number;
  tickSize: number;
  baseLotsDecimals: number;
  /** Taker fee as a fraction (Phoenix metadata, e.g. 0.00035). */
  takerFee?: number;
  /** Next earnings report from Phoenix market metadata, if any. */
  nextEarnings?: EarningsDate | null;
}

export interface HedgePosition {
  symbol: string;
  subaccountIndex: number;
  baseUnits: number; // negative = short
  entryPriceUsd: number | null;
  liquidationPriceUsd: number | null;
  unrealizedPnlUsd: number | null;
}

export interface TraderView {
  exists: boolean;
  /** USD collateral in the cross/parent subaccount that can fund an isolated hedge */
  availableCollateralUsd: number;
  positions: HedgePosition[];
}

export interface PhoenixGateway {
  resolveSymbol(symbol: string): Promise<string>;
  getMarket(symbol: string): Promise<MarketInfo>;
  getFundingRates(symbol: string, days: number): Promise<FundingPoint[]>;
  getCandles(symbol: string, timeframe: string, fromMs: number, toMs: number): Promise<Bar[]>;
  getTrader(owner: string): Promise<TraderView>;
  /** Position history (open first, then closed, newest first). GET /v1/users/{user}/positions */
  listPositions(owner: string, opts?: { symbol?: string; status?: "open" | "closed"; limit?: number }): Promise<PositionRecord[]>;
  /** One position. GET /v1/users/{user}/positions/{id} */
  getPosition(owner: string, positionId: string): Promise<PositionRecord>;
  /** Isolated SHORT market order, user is authority and fee payer, no stop by design. */
  buildHedgeIxs(p: { owner: string; market: MarketInfo; qty: number; limitPrice: number; transferAmount: number }): Promise<{ ixs: Ix[]; estLiqPrice: number | null }>;
  /** Move USDC between the user's wallet and the Phoenix cross account (Rise ixs.buildDepositIxs / buildWithdrawIxs). */
  buildCollateralIxs(p: { owner: string; usd: number; direction: "deposit" | "withdraw" }): Promise<Ix[]>;
  /** Reduce-only BUY that closes the isolated short, then sweep the child margin back to the parent account. */
  buildUnwindIxs(p: { owner: string; market: MarketInfo; position: HedgePosition; limitPrice: number }): Promise<Ix[]>;
}

const flat = (x: unknown): Ix[] => (Array.isArray(x) ? (x as Ix[]) : [x as Ix]);
export const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "object" && "ui" in (v as object) ? Number((v as { ui: string }).ui) : Number(v);
  return Number.isFinite(n) ? n : null;
};
/** Retry Phoenix API calls that hit its rate limit (verified live: HTTP 429 {"error":"rate_limited"}). */
export const withRetry = async <T>(fn: () => Promise<T>, tries = 3, baseMs = 700): Promise<T> => {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i + 1 >= tries || !/429|rate.?limit/i.test(String((e as Error)?.message ?? e))) throw e;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
    }
  }
};
export const dec = (v: number, digits = 9): string => {
  const s = v.toFixed(digits);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};

interface MarketCfg {
  symbol: string;
  marketStatus: string;
  tickSize: number;
  baseLotsDecimals: number;
  takerFee?: number;
  /** Phoenix market metadata (verified live Dec 8 2026): earningsDatesV2 = [{date:"YYYY-MM-DD", time:"amc"|"bmo"|null}] */
  metadata?: { earningsDatesV2?: EarningsDate[] | null };
}

export class RisePhoenixGateway implements PhoenixGateway {
  private cache: { at: number; markets: MarketCfg[] } | null = null;
  constructor(private readonly client: PhoenixClient, private readonly pdaIndex = 0) {}

  private async markets(): Promise<MarketCfg[]> {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.markets;
    const markets = (await withRetry(() => this.client.api.markets().getMarkets())) as unknown as MarketCfg[];
    this.cache = { at: Date.now(), markets };
    return markets;
  }

  async resolveSymbol(symbol: string): Promise<string> {
    const want = symbol.toUpperCase();
    const markets = await this.markets();
    for (const c of [want, `${want}-PERP`, `${want}PERP`, `${want}-USD`, `${want}X`]) {
      const hit = markets.find((m) => m.symbol.toUpperCase() === c);
      if (hit) return hit.symbol;
    }
    throw new Error(`No Phoenix perp for ${symbol} (markets: ${markets.map((m) => m.symbol).join(", ")})`);
  }

  async getMarket(symbol: string): Promise<MarketInfo> {
    const s = await this.resolveSymbol(symbol);
    const m = (await this.markets()).find((x) => x.symbol === s)!;
    // Open: prefer an explicit mark price field if getMarkets/exchange exposes one; mid is a proxy.
    const ob = await withRetry(() => this.client.api.orderbook().getOrderbook(s));
    const bid = ob.bids.map((l) => Number(l[0])).sort((a, b) => b - a)[0];
    const ask = ob.asks.map((l) => Number(l[0])).sort((a, b) => a - b)[0];
    const mid = num(ob.mid) ?? (bid && ask ? (bid + ask) / 2 : NaN);
    return { symbol: s, status: m.marketStatus, markPrice: mid, tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals, takerFee: m.takerFee, nextEarnings: nextEarnings(m.metadata?.earningsDatesV2 ?? []) };
  }

  async getFundingRates(symbol: string, days: number): Promise<FundingPoint[]> {
    const s = await this.resolveSymbol(symbol);
    // Verified live: startTime/endTime in ms, hourly points, max 1000 per page -> page in 30-day chunks.
    const endTime = Date.now();
    const out = new Map<number, FundingPoint>();
    for (let to = endTime; to > endTime - days * 86_400_000; to -= 30 * 86_400_000) {
      const from = Math.max(endTime - days * 86_400_000, to - 30 * 86_400_000);
      const r = await withRetry(() => this.client.api.funding().getFundingRateHistory(s, { startTime: from, endTime: to, limit: 1000 }));
      for (const p of r.rates) out.set(Number(p.timestamp), p);
    }
    return [...out.values()].sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  }

  async getCandles(symbol: string, timeframe: string, fromMs: number, toMs: number): Promise<Bar[]> {
    const s = await this.resolveSymbol(symbol);
    // The API caps a page at 1000 bars: walk the range in chunks (60 days of 1h bars = 2 calls).
    const stepMs = (TF_MS[timeframe] ?? 3_600_000) * 1000;
    const out = new Map<number, Bar>();
    for (let from = fromMs; from < toMs; from += stepMs) {
      const r = await withRetry(() => this.client.api.candles().getCandlesV2(s, { timeframe, from, to: Math.min(toMs, from + stepMs), limit: 1000 }));
      for (const b of r.bars) out.set(b.time, b);
    }
    return [...out.values()].sort((a, b) => a.time - b.time);
  }

  async listPositions(owner: string, opts: { symbol?: string; status?: "open" | "closed"; limit?: number } = {}): Promise<PositionRecord[]> {
    const marketSymbol = opts.symbol ? await this.resolveSymbol(opts.symbol) : undefined;
    const r = await withRetry(() => this.client.api.positions().getUserPositions(owner, { traderPdaIndex: this.pdaIndex, marketSymbol, status: opts.status, limit: opts.limit ?? 25 }));
    return r.data;
  }

  async getPosition(owner: string, positionId: string): Promise<PositionRecord> {
    return withRetry(() => this.client.api.positions().getUserPosition(owner, positionId, this.pdaIndex));
  }

  async getTrader(owner: string): Promise<TraderView> {
    // The snapshot throws/404s for a wallet that never used Phoenix; treated as empty.
    let subs: RawSub[];
    try {
      const res = await withRetry(() => this.client.api.traders().getTraderStateSnapshot(owner, { traderPdaIndex: this.pdaIndex }));
      subs = res.snapshot.subaccounts as unknown as RawSub[];
    } catch {
      return { exists: false, availableCollateralUsd: 0, positions: [] };
    }
    const dec = Object.fromEntries((await this.markets()).map((m) => [m.symbol, m.baseLotsDecimals]));
    return parseTrader(subs, dec);
  }

  async buildHedgeIxs(p: { owner: string; market: MarketInfo; qty: number; limitPrice: number; transferAmount: number }) {
    const params = { tickSize: p.market.tickSize, baseLotsDecimals: p.market.baseLotsDecimals };
    const request = {
      authority: p.owner,
      feePayer: p.owner,
      symbol: p.market.symbol,
      // Verified live Dec 8 2026 (simulated $10 isolated hedge: would succeed): the isolated v2 path takes "buy"/"sell" strings.
      side: "sell",
      numBaseLots: Number(baseUnitsToBaseLotsWithMarketParams(dec(p.qty), params)),
      // IOC within the limit; may fill partially (the hedge is then smaller, margin unchanged). For a sell this is the lowest acceptable price.
      maxPriceInTicks: Number(orderPriceUsdToTicksWithMarketParams(dec(p.limitPrice, 6), params, Side.Ask)),
      transferAmount: p.transferAmount,
      pdaIndex: this.pdaIndex,
      // Verified live Dec 8 2026: without this, Phoenix rejects the isolated hedge when the user also has a cross position
      // on the same asset ("Cross margin position already exists"). The no-naked-short check counts every subaccount.
      allowCrossAndIsolatedForAsset: true,
      // No greaterTrigger/lessTrigger: no stop by design (a stop would remove the hedge in the gap it exists for).
    };
    const res = await withRetry(() => this.client.api.orders().placeIsolatedMarketOrderEnhanced(request as never));
    return { ixs: res.instructions as Ix[], estLiqPrice: res.estimatedLiquidationPriceUsd };
  }

  async buildCollateralIxs(p: { owner: string; usd: number; direction: "deposit" | "withdraw" }): Promise<Ix[]> {
    // USDC has 6 decimals; the SDK converts USDC <-> Phoenix canonical token (Ember) inside the same flow.
    const input = { authority: p.owner as never, amount: BigInt(Math.round(p.usd * 1_000_000)), traderPdaIndex: this.pdaIndex };
    const r = p.direction === "deposit" ? await this.client.ixs.buildDepositIxs(input) : await this.client.ixs.buildWithdrawIxs(input);
    const ixs = r.instructions as Ix[];
    return ixs.some(isComputeBudgetIx) ? ixs : [...computeBudgetIxs(400_000), ...ixs];
  }

  async buildUnwindIxs(p: { owner: string; market: MarketInfo; position: HedgePosition; limitPrice: number }): Promise<Ix[]> {
    const base = {
      authority: p.owner as never,
      symbol: p.market.symbol as never,
      traderPdaIndex: this.pdaIndex,
      traderSubaccountIndex: p.position.subaccountIndex,
    };
    const packet = await this.client.orderPackets.buildMarketOrderPacket({
      symbol: p.market.symbol,
      side: Side.Bid,
      baseUnits: dec(Math.abs(p.position.baseUnits)),
      priceLimitUsd: dec(p.limitPrice, 6),
      // All-or-none: either the whole short closes and its margin is swept back, or nothing happens.
      minBaseUnitsToFill: dec(Math.abs(p.position.baseUnits)),
      orderFlags: OrderFlags.ReduceOnly,
    });
    // The SDK's raw order ix carries no compute budget; Phoenix orders need ~0.75M CU (verified live).
    const ixs = [...computeBudgetIxs(1_200_000), ...flat(await this.client.ixs.buildPlaceMarketOrder({ ...base, orderPacket: packet }))];
    if (p.position.subaccountIndex > 0) {
      // Margin goes back to the Phoenix parent account (withdraw to wallet from Phoenix app).
      // Verified live Dec 8 2026 (simulated close of a real isolated short, 606 B): the sweep succeeds in the same tx.
      ixs.push(
        ...flat(
          await this.client.ixs.buildTransferCollateralChildToParent({
            authority: p.owner as never,
            traderPdaIndex: this.pdaIndex,
            childSubaccountIndex: p.position.subaccountIndex,
          })
        )
      );
    }
    return ixs;
  }
}

type Amt = string | number | { ui?: string; value?: number; decimals?: number } | null | undefined;
interface RawSub {
  subaccountIndex: number;
  collateral: string;
  margin?: {
    withdrawableQuoteCollateral?: Amt;
    unrealizedPnl?: Amt;
    positions?: Record<string, { liquidationPrice?: Amt; positionValue?: Amt }>;
  };
  // Verified live Dec 8 2026: an ARRAY of rows; basePositionUnits / entryPriceUsd are optional and usually absent,
  // basePositionLots (signed) and virtualQuotePositionLots are always present.
  positions?: { symbol: string; basePositionLots?: string; basePositionUnits?: string; entryPriceUsd?: string; virtualQuotePositionLots?: string }[];
}

/** Pure: trader snapshot -> hedge-relevant view. `lotsDecimals[symbol]` converts base lots to units. */
export const parseTrader = (subs: RawSub[], lotsDecimals: Record<string, number> = {}): TraderView => {
  const positions: HedgePosition[] = [];
  let available = 0;
  for (const s of subs) {
    if (s.subaccountIndex === 0) available = num(s.margin?.withdrawableQuoteCollateral) ?? (num(s.collateral) ?? 0) / QUOTE_LOTS_PER_USD;
    const rows = Array.isArray(s.positions) ? s.positions : [];
    for (const p of rows) {
      const dec = lotsDecimals[p.symbol];
      const u = num(p.basePositionUnits) ?? (dec !== undefined ? (num(p.basePositionLots) ?? 0) / 10 ** dec : null);
      if (!u) continue;
      const m = s.margin?.positions?.[p.symbol];
      const vq = num(p.virtualQuotePositionLots);
      const entry = num(p.entryPriceUsd) ?? (vq !== null ? Math.abs(vq) / QUOTE_LOTS_PER_USD / Math.abs(u) : null);
      const liq = num(m?.liquidationPrice);
      positions.push({
        symbol: p.symbol,
        subaccountIndex: s.subaccountIndex,
        baseUnits: u,
        entryPriceUsd: entry,
        liquidationPriceUsd: liq !== null && liq > 0 ? liq : null,
        // exact for isolated subaccounts (one position each); unknown for the shared cross account
        unrealizedPnlUsd: rows.length === 1 ? num(s.margin?.unrealizedPnl) : null,
      });
    }
  }
  return { exists: subs.length > 0, availableCollateralUsd: available, positions };
};

export const createGateway = (apiUrl: string, rpcUrl: string, pdaIndex: number): PhoenixGateway =>
  new RisePhoenixGateway(createPhoenixClient({ apiUrl, rpcUrl, ws: false }), pdaIndex);
