/**
 * Pure logic (no network): validation/caps, hedge sizing, funding and weekend-gap
 * statistics, holdings matching, last-weekend replay. Everything here is unit-tested.
 */
import type { XStockEntry } from "./config.js";

export const MIN_RATIO = 0.25;
export const MAX_RATIO = 1;
/** Assumed maintenance-margin fraction for the liquidation-distance estimate (the SDK's estimatedLiquidationPriceUsd overrides it for a built hedge). TODO: read the per-market value. */
export const ASSUMED_MMR = 0.05;
/** Hours from Friday US close (21:00 UTC) to Monday US open (14:30 UTC), used for the funding-cost estimate. */
export const WEEKEND_HOURS = 65.5;

export class ValidationError extends Error {
  constructor(message: string, readonly data?: Record<string, unknown>) {
    super(message);
  }
}

export interface Caps {
  maxNotionalUsd: number;
  maxLeverage: number;
  allowedSymbols: string[];
}

export interface HedgeInput {
  owner: string;
  symbol: string;
  notionalUsd: number;
  leverage: number;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isPubkey = (s: unknown): s is string => typeof s === "string" && BASE58.test(s);

/** Validates and normalizes a hedge request; throws ValidationError with a user-readable message. */
export const validateHedge = (raw: unknown, caps: Caps): HedgeInput => {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!isPubkey(r.owner)) throw new ValidationError("owner must be a Solana address");
  const symbol = String(r.symbol ?? "").toUpperCase();
  if (!caps.allowedSymbols.includes(symbol)) throw new ValidationError(`symbol ${symbol || "(empty)"} is not allow-listed`);
  const notionalUsd = Number(r.notionalUsd);
  if (!Number.isFinite(notionalUsd) || notionalUsd < 10) throw new ValidationError("notionalUsd must be at least $10");
  if (notionalUsd > caps.maxNotionalUsd) throw new ValidationError(`notionalUsd exceeds the $${caps.maxNotionalUsd} cap`);
  const leverage = Number(r.leverage);
  if (!Number.isFinite(leverage) || leverage < 1) throw new ValidationError("leverage must be at least 1x");
  if (leverage > caps.maxLeverage) throw new ValidationError(`leverage exceeds the ${caps.maxLeverage}x cap`);
  return { owner: r.owner, symbol, notionalUsd, leverage };
};

export interface HedgeSizing {
  notionalUsd: number;
  qty: number;
  marginUsd: number;
  /** quote lots (1e6 per USD), integer, as the isolated-order transferAmount */
  transferAmount: number;
  /** worst acceptable fill price for the short (sell) */
  limitPrice: number;
  /** price rise (fraction) that would approximately liquidate the short */
  liqDistance: number;
  estLiqPrice: number;
}

export const QUOTE_LOTS_PER_USD = 1_000_000;

/**
 * The product hedges stock the user already owns; it must never become a naked short.
 * Allows 2% slack for price movement between the page load and the request.
 */
export const assertCoveredByHolding = (notionalUsd: number, holdingValueUsd: number): void => {
  if (!(holdingValueUsd > 0)) throw new ValidationError("This wallet holds none of this xStock, so there is nothing to protect.");
  if (notionalUsd > holdingValueUsd * 1.02) {
    throw new ValidationError(`The hedge (${fmtUsd(notionalUsd)}) is larger than your holding (${fmtUsd(holdingValueUsd)}). Weekend Shield only protects stock you own.`);
  }
};

/** Holding value * ratio, clamped to the notional cap. */
export const hedgeNotional = (holdingValueUsd: number, ratio: number, maxNotionalUsd: number): number => {
  const r = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
  return Math.min(maxNotionalUsd, Math.max(0, holdingValueUsd * r));
};

export const sizeHedge = (notionalUsd: number, leverage: number, markPrice: number, slippageBps: number): HedgeSizing => {
  if (!(markPrice > 0)) throw new ValidationError("no valid mark price");
  const marginUsd = notionalUsd / leverage;
  const liqDistance = Math.max(0, 1 / leverage - ASSUMED_MMR);
  return {
    notionalUsd,
    qty: notionalUsd / markPrice,
    marginUsd,
    transferAmount: Math.ceil(marginUsd * QUOTE_LOTS_PER_USD),
    limitPrice: markPrice * (1 - slippageBps / 10_000),
    liqDistance,
    estLiqPrice: markPrice * (1 + liqDistance),
  };
};

// ---------------------------------------------------------------- funding

export interface FundingPoint {
  timestamp: number;
  /** percent per funding interval, e.g. "0.0012" */
  fundingRatePercentage: string | number;
}

export interface FundingStats {
  count: number;
  sumPct: number;
  meanPct: number;
  p10Pct: number;
  p90Pct: number;
  sign: "positive" | "negative" | "flat";
}

const quantile = (sorted: number[], q: number): number => {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i]!;
};

export const fundingStats = (points: FundingPoint[]): FundingStats => {
  const xs = points.map((p) => Number(p.fundingRatePercentage)).filter(Number.isFinite);
  const sum = xs.reduce((a, b) => a + b, 0);
  const mean = xs.length ? sum / xs.length : 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return {
    count: xs.length,
    sumPct: sum,
    meanPct: mean,
    p10Pct: quantile(sorted, 0.1),
    p90Pct: quantile(sorted, 0.9),
    sign: Math.abs(mean) < 1e-9 ? "flat" : mean > 0 ? "positive" : "negative",
  };
};

/**
 * Median spacing between funding points in hours (Phoenix's interval is not hard-coded:
 * an 8h series would otherwise overstate the cost 8x). Falls back to 1h.
 */
export const fundingIntervalHours = (points: FundingPoint[]): number => {
  const ts = points.map((p) => Number(p.timestamp)).filter(Number.isFinite).sort((a, b) => a - b);
  if (ts.length < 2) return 1;
  // Accept seconds or milliseconds timestamps.
  const scale = ts[ts.length - 1]! < 1e12 ? 1000 : 1;
  const gaps = ts.slice(1).map((t, i) => ((t - ts[i]!) * scale) / HOUR).filter((g) => g > 0).sort((a, b) => a - b);
  if (!gaps.length) return 1;
  const med = gaps[Math.floor(gaps.length / 2)]!;
  return med > 0 && med <= 24 ? med : 1;
};

/**
 * Funding COST for a short over `hours` (positive = the short pays).
 * Convention: positive rate => longs pay shorts, so a short RECEIVES.
 * `intervalHours` is the length of one funding period (see fundingIntervalHours).
 * Verified live Dec 8 2026: Phoenix API rates are per 1h interval (timestamps in seconds); sign as above (Phoenix docs).
 */
export const shortFundingCostUsd = (notionalUsd: number, ratePct: number, hours = WEEKEND_HOURS, intervalHours = 1): number =>
  -(ratePct / 100) * notionalUsd * (hours / intervalHours);

export const fundingCostRange = (notionalUsd: number, s: FundingStats, hours = WEEKEND_HOURS, intervalHours = 1) => {
  const a = shortFundingCostUsd(notionalUsd, s.p10Pct, hours, intervalHours);
  const b = shortFundingCostUsd(notionalUsd, s.p90Pct, hours, intervalHours);
  return { expected: shortFundingCostUsd(notionalUsd, s.meanPct, hours, intervalHours), low: Math.min(a, b), high: Math.max(a, b) };
};

/** "you earn about $0.36 (between $0.20 and $0.50)" — positive cost = the short pays. */
export const fundingWords = (f: { expected: number; low: number; high: number }): string => {
  const verb = (x: number) => (x <= 0 ? "earn" : "pay");
  const head = `you ${verb(f.expected)} about ${fmtUsd(Math.abs(f.expected))}`;
  if (Math.abs(f.high - f.low) < 0.01) return head;
  if (f.low <= 0 && f.high <= 0) return `${head} (between ${fmtUsd(-f.high)} and ${fmtUsd(-f.low)})`;
  if (f.low >= 0 && f.high >= 0) return `${head} (between ${fmtUsd(f.low)} and ${fmtUsd(f.high)})`;
  return `${head} (anywhere from earning ${fmtUsd(-f.low)} to paying ${fmtUsd(f.high)})`;
};

// ---------------------------------------------------------------- weekend gap

export interface Bar {
  time: number; // ms, bar start
  open: number;
  close: number;
  high?: number;
  markOpen?: number;
  markClose?: number;
  markHigh?: number;
}

export interface WeekendGap {
  fridayCloseTime: number;
  fridayClose: number;
  reopenTime: number;
  reopenOpen: number;
  gapPct: number;
  /** Highest mark seen between Friday close and Monday open, vs Friday close (what can liquidate a short). */
  maxUpPct: number | null;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** n-th Sunday (1-based) of a month, as a UTC day number. */
const nthSunday = (y: number, m: number, n: number): number => {
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + (n - 1) * 7;
};

/** US daylight time: 2nd Sunday of March 07:00 UTC to 1st Sunday of November 06:00 UTC. */
export const isUsDst = (t: number): boolean => {
  const y = new Date(t).getUTCFullYear();
  const start = Date.UTC(y, 2, nthSunday(y, 2, 2), 7);
  const end = Date.UTC(y, 10, nthSunday(y, 10, 1), 6);
  return t >= start && t < end;
};

/** US cash session times in UTC, daylight-time aware: open 9:30 ET, close 16:00 ET. */
export const usOpenUtc = (dayStartUtc: number): number => dayStartUtc + (isUsDst(dayStartUtc + 12 * HOUR) ? 13.5 : 14.5) * HOUR;
export const usCloseUtc = (dayStartUtc: number): number => dayStartUtc + (isUsDst(dayStartUtc + 12 * HOUR) ? 20 : 21) * HOUR;

/** Monday US opens, most recent first, that are <= now. */
export const recentMondayOpens = (now: number, n: number): number[] => {
  const d = new Date(now);
  const daysSinceMon = (d.getUTCDay() + 6) % 7;
  let monDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMon);
  if (usOpenUtc(monDay) > now) monDay -= 7 * DAY;
  const out: number[] = [];
  for (let k = 0; k < n; k++) out.push(usOpenUtc(monDay - k * 7 * DAY));
  return out;
};

/** Gap for the weekend that ends at `reopenT` (a Monday US open). Bars must be sorted, <= 1h. */
const gapEndingAt = (sorted: Bar[], reopenT: number): WeekendGap | null => {
  const monDay = reopenT - (reopenT % DAY);
  // last session before the break (Thursday before Good Friday, early closes included)
  let prev = monDay - DAY;
  while (!isUsTradingDay(prev) && prev > monDay - 7 * DAY) prev -= DAY;
  const friCloseT = usSessionCloseUtc(prev);
  let fri: Bar | undefined;
  let re: Bar | undefined;
  let hi = -Infinity;
  for (const b of sorted) {
    if (b.time < friCloseT && b.time >= friCloseT - DAY) fri = b;
    if (b.time >= friCloseT && b.time < reopenT) hi = Math.max(hi, b.markHigh ?? b.high ?? -Infinity);
    if (!re && b.time >= reopenT && b.time < reopenT + DAY) re = b;
  }
  if (!fri || !re) return null;
  const fc = fri.markClose ?? fri.close;
  const ro = re.markOpen ?? re.open;
  if (!(fc > 0) || !(ro > 0)) return null;
  const top = Math.max(hi, ro);
  return { fridayCloseTime: fri.time, fridayClose: fc, reopenTime: re.time, reopenOpen: ro, gapPct: (ro - fc) / fc * 100, maxUpPct: Number.isFinite(top) ? (top - fc) / fc * 100 : null };
};

/**
 * Last completed weekend, measured as the risk an xStock holder actually carries:
 * Friday US cash close -> Monday US cash open (daylight-time aware). Phoenix RWA perps keep
 * trading on internal pricing while US markets are closed and snap to the external price when
 * they reopen, so a Sunday-evening reading would miss the snap. Uses mark prices when present.
 * NYSE holidays and early closes are handled: see reopenAfter (holiday Mondays) and usSessionCloseUtc (half days).
 */
export const lastWeekendGap = (bars: Bar[], now = Date.now()): WeekendGap | null => weekendGaps(bars, now, 1)[0] ?? null;

/** A Monday open on a market holiday (MLK, Presidents, Memorial, Labor Day...) moves to the next trading day's open. */
const reopenAfter = (mondayOpen: number): number => {
  let d = mondayOpen - (mondayOpen % DAY);
  while (!isUsTradingDay(d) && d < mondayOpen + 7 * DAY) d += DAY;
  return usOpenUtc(d);
};

/** The last `n` weekends, most recent first; weekends without data are skipped. */
export const weekendGaps = (bars: Bar[], now = Date.now(), n = 8): WeekendGap[] => {
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  return recentMondayOpens(now, n).map((t) => reopenAfter(t)).filter((t) => t <= now).map((t) => gapEndingAt(sorted, t)).filter((g): g is WeekendGap => g !== null);
};

export interface GapStats {
  weekends: number;
  meanAbsGapPct: number;
  maxAbsGapPct: number;
  worstDownPct: number;
  worstUpPct: number;
  downWeekends: number;
  /** For each leverage: the adverse move that liquidates the short, and how many weekends reached it. */
  liquidations: { leverage: number; liqMovePct: number; weekendsHit: number; worstUsedPct: number }[];
  /** Per $1,000 held, 100% hedge: average loss avoided on down weekends and gain given up on up weekends. */
  per1k: { avgLossAvoided: number; avgGainGivenUp: number; worstLossAvoided: number };
}

export const gapStats = (gaps: WeekendGap[], leverages = [1, 2, 3]): GapStats | null => {
  if (!gaps.length) return null;
  const g = gaps.map((x) => x.gapPct);
  const down = g.filter((x) => x < 0);
  const up = g.filter((x) => x > 0);
  const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  return {
    weekends: gaps.length,
    meanAbsGapPct: avg(g.map(Math.abs)),
    maxAbsGapPct: Math.max(...g.map(Math.abs)),
    worstDownPct: Math.min(0, ...g),
    worstUpPct: Math.max(0, ...g),
    downWeekends: down.length,
    liquidations: leverages.map((leverage) => {
      const liqMovePct = (1 / leverage - ASSUMED_MMR) * 100;
      const moves = gaps.map((x) => Math.max(x.gapPct, x.maxUpPct ?? x.gapPct));
      return { leverage, liqMovePct, weekendsHit: moves.filter((m) => m >= liqMovePct).length, worstUsedPct: Math.max(0, ...moves) / liqMovePct * 100 };
    }),
    per1k: {
      avgLossAvoided: avg(down.map((x) => -x * 10)),
      avgGainGivenUp: avg(up.map((x) => x * 10)),
      worstLossAvoided: Math.max(0, ...down.map((x) => -x * 10)),
    },
  };
};

/** Replay: P&L of the holding alone vs holding + short hedge over the gap (ignores basis, funding, fees). */
export const replayWeekend = (holdingValueUsd: number, hedgeNotionalUsd: number, gapPct: number) => {
  const unhedged = holdingValueUsd * gapPct / 100;
  const hedgePnl = -hedgeNotionalUsd * gapPct / 100;
  return { unhedged, hedged: unhedged + hedgePnl, hedgePnl };
};

// ---------------------------------------------------------------- holdings

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const walletUsdc = (balances: TokenBalance[]): number =>
  balances.filter((b) => b.mint === USDC_MINT).reduce((s, b) => s + b.uiAmount, 0);

/** USDC to move into Phoenix so a hedge needing `marginUsd` can open: shortfall + $0.50 buffer, cents rounded up. */
export const depositForHedge = (marginUsd: number, freeCollateralUsd: number): number => {
  const short = marginUsd - freeCollateralUsd;
  return short <= 0 ? 0 : Math.ceil((short + 0.5) * 100) / 100;
};

/** Validates a wallet <-> Phoenix USDC move. */
export const validateCollateralMove = (raw: unknown, walletUsd: number, phoenixFreeUsd: number, maxUsd: number) => {
  const b = (raw ?? {}) as { owner?: unknown; direction?: unknown; usd?: unknown };
  if (!isPubkey(b.owner)) throw new ValidationError("owner must be a Solana address");
  if (b.direction !== "deposit" && b.direction !== "withdraw") throw new ValidationError("direction must be deposit or withdraw");
  const usd = Math.floor(Number(b.usd) * 100) / 100;
  if (!(usd >= 1)) throw new ValidationError("amount must be at least $1");
  if (usd > maxUsd) throw new ValidationError(`amount is above the ${fmtUsd(maxUsd)} cap`);
  if (b.direction === "deposit" && usd > walletUsd + 1e-9) throw new ValidationError(`your wallet has ${fmtUsd(walletUsd)} USDC`);
  if (b.direction === "withdraw" && usd > phoenixFreeUsd + 1e-9) throw new ValidationError(`your Phoenix account has ${fmtUsd(phoenixFreeUsd)} free to withdraw`);
  return { owner: b.owner, direction: b.direction as "deposit" | "withdraw", usd };
};

export interface TokenBalance {
  mint: string;
  uiAmount: number;
  programId: string;
}

export interface Holding {
  mint: string;
  xstock: string;
  phoenix: string;
  name: string;
  amount: number;
  demo: boolean;
}

export const isConfiguredMint = (m: string): boolean => m !== "FILL_ME" && isPubkey(m);

/** Matches token balances against the configured xStock map; sums duplicate accounts; drops zero balances. */
export const matchHoldings = (balances: TokenBalance[], map: XStockEntry[]): Holding[] => {
  const byMint = new Map(map.filter((e) => isConfiguredMint(e.mint)).map((e) => [e.mint, e]));
  const acc = new Map<string, Holding>();
  for (const b of balances) {
    const e = byMint.get(b.mint);
    if (!e || !(b.uiAmount > 0)) continue;
    const h = acc.get(b.mint) ?? { mint: e.mint, xstock: e.xstock, phoenix: e.phoenix.toUpperCase(), name: e.name, amount: 0, demo: false };
    h.amount += b.uiAmount;
    acc.set(b.mint, h);
  }
  return [...acc.values()];
};

export const demoHolding = (map: XStockEntry[]): Holding => {
  const e = map[0] ?? { mint: "DEMO", xstock: "NVDAx", phoenix: "NVDA", name: "NVIDIA" };
  return { mint: "DEMO", xstock: e.xstock, phoenix: e.phoenix.toUpperCase(), name: e.name, amount: 5, demo: true };
};

// ---------------------------------------------------------------- summary text

export const fmtUsd = (n: number): string =>
  (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

export const hedgeSummary = (symbol: string, s: HedgeSizing, leverage: number, funding: ReturnType<typeof fundingCostRange> | null): string => {
  const lines = [
    `Open a SHORT of ${s.qty.toPrecision(4)} ${symbol} perp (~${fmtUsd(s.notionalUsd)}) on Phoenix, isolated margin ${fmtUsd(s.marginUsd)} at ${leverage}x.`,
    `If ${symbol} rises about ${(s.liqDistance * 100).toFixed(0)}% (to ~${fmtUsd(s.estLiqPrice)}), this short could be liquidated and you lose the ${fmtUsd(s.marginUsd)} margin; your xStock gains offset most of it. There is no stop-loss by design.`,
    funding
      ? `Funding over one weekend (~${WEEKEND_HOURS}h), from the last 30 days: ${fundingWords(funding)}.`
      : "Funding history unavailable; funding can cost or pay you while the hedge is open.",
    `Worst fill price accepted: ${fmtUsd(s.limitPrice)}. If the order book cannot fill all of it at that price, the order fills only partly: the hedge is then smaller (same margin, so more cushion), and your hedge list shows the real size.`,
    "Protection is partial: the perp and the xStock can move differently (basis), and the hedge does nothing once closed.",
  ];
  return lines.join("\n");
};

// ---------------------------------------------------------------- receipts & reminders

/** The fields of Phoenix's PositionSummary (GET /v1/users/{user}/positions) a receipt needs. Decimal strings. */
export interface PositionRecord {
  positionId: string;
  subaccountIndex?: number;
  marketSymbol: string;
  side: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  entrySize: string;
  avgEntryPrice: string;
  exitSize: string;
  avgExitPrice: string | null;
  realizedPnl: string;
  fundingPayment: string;
  fees: string;
  netPnl: string;
  closeReason?: string | null;
}

export interface Receipt {
  positionId: string;
  symbol: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  hours: number | null;
  size: number;
  notionalUsd: number;
  entry: number;
  exit: number | null;
  movePct: number | null;
  realizedPnl: number;
  funding: number;
  fees: number;
  netPnl: number;
  /** What the same-size xStock position did over the same window (perp prices; ignores basis). */
  sharesPnlEstimate: number | null;
  combinedEstimate: number | null;
  weekendsCovered: number;
  closeReason: string | null;
  summary: string;
}

const n0 = (s: string | null | undefined): number => {
  const v = Number(s);
  return Number.isFinite(v) ? v : 0;
};

/** Number of Friday-close -> Monday-open windows fully inside [open, close]. */
export const weekendsCovered = (openMs: number, closeMs: number): number => {
  if (!(closeMs > openMs)) return 0;
  let c = 0;
  for (const mon of recentMondayOpens(closeMs, 60)) {
    if (mon < openMs) break;
    const fri = usCloseUtc(mon - (mon % DAY) - 3 * DAY);
    if (fri >= openMs) c++;
  }
  return c;
};

export const toReceipt = (p: PositionRecord, now = Date.now()): Receipt => {
  const size = Math.abs(n0(p.entrySize));
  const entry = n0(p.avgEntryPrice);
  const exit = p.avgExitPrice ? n0(p.avgExitPrice) : null;
  const openMs = Date.parse(p.openedAt);
  const closeMs = p.closedAt ? Date.parse(p.closedAt) : now;
  const isShort = /short|ask|sell/i.test(p.side);
  const movePct = exit && entry ? (exit - entry) / entry * 100 : null;
  const sharesPnlEstimate = exit && isShort ? (exit - entry) * size : null;
  const netPnl = n0(p.netPnl);
  const combinedEstimate = sharesPnlEstimate === null ? null : sharesPnlEstimate + netPnl;
  const wk = Number.isFinite(openMs) ? weekendsCovered(openMs, closeMs) : 0;
  const r: Receipt = {
    positionId: p.positionId,
    symbol: p.marketSymbol,
    status: p.status,
    openedAt: p.openedAt,
    closedAt: p.closedAt,
    hours: Number.isFinite(openMs) ? (closeMs - openMs) / HOUR : null,
    size,
    notionalUsd: size * entry,
    entry,
    exit,
    movePct,
    realizedPnl: n0(p.realizedPnl),
    funding: n0(p.fundingPayment),
    fees: n0(p.fees),
    netPnl,
    sharesPnlEstimate,
    combinedEstimate,
    weekendsCovered: wk,
    closeReason: p.closeReason ?? null,
    summary: "",
  };
  r.summary = movePct === null || sharesPnlEstimate === null
    ? `${p.marketSymbol} hedge is open: ${size} short from ${fmtUsd(entry)}.`
    : movePct < 0
      ? `${p.marketSymbol} fell ${Math.abs(movePct).toFixed(2)}% while protected. The same amount of shares lost about ${fmtUsd(Math.abs(sharesPnlEstimate))}; the hedge returned ${fmtUsd(netPnl)} after ${fmtUsd(r.fees)} fees and ${fmtUsd(r.funding)} funding, so the net result was ${fmtUsd(combinedEstimate ?? 0)}.`
      : `${p.marketSymbol} rose ${Math.abs(movePct).toFixed(2)}% while protected. The shares gained about ${fmtUsd(sharesPnlEstimate)}; the hedge returned ${fmtUsd(netPnl)} (the price of protection), so the net result was ${fmtUsd(combinedEstimate ?? 0)}.`;
  return r;
};

const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Calendar reminder for the next Monday US open (+15 min): "unwind your hedge". RFC 5545, CRLF line endings. */
export const icsReminder = (symbol: string, now = Date.now(), url = ""): { ics: string; at: number } => {
  // the reopen after the current/next break: Tuesday after a Monday holiday, Monday after Christmas, ...
  const at = nextMarketBreak(now).reopenAt + 15 * 60_000;
  const sym = symbol.replace(/[^A-Za-z0-9-]/g, "").slice(0, 16);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Weekend Shield//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:ws-${sym}-${at}@weekend-shield`,
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(at)}`,
    `DTEND:${icsTime(at + 15 * 60_000)}`,
    `SUMMARY:Weekend Shield: review/close your ${sym} hedge`,
    `DESCRIPTION:US markets reopened 15 minutes ago. Open Weekend Shield and close the ${sym} short if you no longer need it (funding keeps running while it is open).${url ? "\\n" + url.replace(/[,;]/g, "") : ""}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0M", `DESCRIPTION:Close your ${sym} hedge?`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return { ics: lines.join("\r\n") + "\r\n", at };
};

// ---------------------------------------------------------------- earnings

/** Phoenix market metadata entry. time: "amc" = after market close, "bmo" = before market open, null = unknown. */
export interface EarningsDate { date: string; time: string | null }

const dayStart = (ymd: string): number => Date.parse(`${ymd}T00:00:00Z`);

/** First report whose gap has not happened yet. */
export const nextEarnings = (list: EarningsDate[], now = Date.now()): EarningsDate | null => {
  const ok = list.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e?.date ?? "")).sort((a, b) => a.date.localeCompare(b.date));
  return ok.find((e) => earningsWindow(e).gapAt > now) ?? null;
};

/**
 * Last US session close before the report (protect by then) and the US open where the gap prints.
 * Follows the NYSE calendar: weekends, holidays and early closes (13:00 ET) are skipped/honoured.
 */
export const earningsWindow = (e: EarningsDate): { protectBy: number; gapAt: number } => {
  const d = dayStart(e.date);
  const prevSession = (t: number) => { let x = t - DAY; while (!isUsTradingDay(x) && x > t - 10 * DAY) x -= DAY; return x; };
  const nextSession = (t: number) => { let x = t + DAY; while (!isUsTradingDay(x) && x < t + 10 * DAY) x += DAY; return x; };
  if (e.time === "amc") {
    // reported after the close of its day (or of the last session before it, if that day is a holiday)
    const day = isUsTradingDay(d) ? d : prevSession(d);
    return { protectBy: usSessionCloseUtc(day), gapAt: usOpenUtc(nextSession(day)) };
  }
  // bmo, or unknown time: assume the earliest risk (before the open of the report day's session)
  const day = isUsTradingDay(d) ? d : nextSession(d);
  return { protectBy: usSessionCloseUtc(prevSession(day)), gapAt: usOpenUtc(day) };
};

export const earningsInfo = (e: EarningsDate | null, now = Date.now()) => {
  if (!e) return null;
  const w = earningsWindow(e);
  const days = Math.ceil((w.protectBy - now) / DAY);
  const when = e.time === "amc" ? "after the close" : e.time === "bmo" ? "before the open" : "(time not announced)";
  return { ...e, ...w, daysToProtect: days, soon: days <= 7, text: `Earnings ${e.date} ${when}` };
};

/** Calendar event shortly before the protect-by close: "NVDA reports — protect?" */
export const icsEarnings = (symbol: string, e: EarningsDate, now = Date.now(), url = ""): { ics: string; at: number } => {
  const { protectBy } = earningsWindow(e);
  const at = protectBy - 60 * 60_000; // one hour before that close
  const sym = symbol.replace(/[^A-Za-z0-9-]/g, "").slice(0, 16);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Weekend Shield//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:ws-earn-${sym}-${e.date}@weekend-shield`,
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(at)}`,
    `DTEND:${icsTime(at + 30 * 60_000)}`,
    `SUMMARY:Weekend Shield: ${sym} reports ${e.time === "amc" ? "after today's close" : "before the next open"} — protect?`,
    `DESCRIPTION:US market closes in one hour. Open Weekend Shield to hedge your ${sym} xStocks through the earnings gap.${url ? "\\n" + url.replace(/[,;]/g, "") : ""}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0M", `DESCRIPTION:${sym} earnings — protect?`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return { ics: lines.join("\r\n") + "\r\n", at };
};

// ---------------------------------------------------------------- backtest

/** Average funding % per hour inside [from, to); null if no points there. Timestamps in s or ms. */
export const avgFundingPctPerHour = (rates: FundingPoint[], from: number, to: number, intervalHours = 1): number | null => {
  const inWin = rates.filter((r) => { const t = Number(r.timestamp) < 1e12 ? Number(r.timestamp) * 1000 : Number(r.timestamp); return t >= from && t < to; });
  if (!inWin.length) return null;
  return inWin.reduce((s, r) => s + Number(r.fundingRatePercentage), 0) / inWin.length / intervalHours;
};

export interface BacktestRow { reopenTime: number; gapPct: number; unhedged: number; hedgePnl: number; funding: number; fees: number; hedged: number; liquidated: boolean; fundingEstimated: boolean }

/**
 * "Hedge every weekend" on a $holding position: short notional = holding * ratio at `leverage`, opened at Friday close,
 * closed at Monday open. Funding: positive rate = shorts earn (Phoenix). A short is liquidated if the weekend high reached
 * the liquidation move; then the hedge loses its margin (notional / leverage). Fees: taker on open and close.
 */
export const backtestWeekends = (
  gaps: (WeekendGap & { fundingPctPerHour?: number | null })[],
  o: { holdingUsd?: number; ratio: number; leverage: number; takerFee?: number; fallbackFundingPctPerHour?: number },
) => {
  const holding = o.holdingUsd ?? 1000;
  const N = holding * o.ratio;
  const liqMove = (1 / o.leverage - ASSUMED_MMR) * 100;
  const fee = o.takerFee ?? 0.00035;
  const rows: BacktestRow[] = gaps.map((g) => {
    const hours = (g.reopenTime - g.fridayCloseTime) / HOUR;
    const unhedged = holding * g.gapPct / 100;
    const liquidated = Math.max(g.gapPct, g.maxUpPct ?? g.gapPct) >= liqMove;
    const hedgePnl = liquidated ? -N / o.leverage : -N * g.gapPct / 100;
    const est = g.fundingPctPerHour == null;
    const rate = g.fundingPctPerHour ?? o.fallbackFundingPctPerHour ?? 0;
    const funding = liquidated ? 0 : N * rate / 100 * hours;
    const fees = -2 * N * fee;
    return { reopenTime: g.reopenTime, gapPct: g.gapPct, unhedged, hedgePnl, funding, fees, hedged: unhedged + hedgePnl + funding + fees, liquidated, fundingEstimated: est };
  });
  const sum = (k: keyof BacktestRow) => rows.reduce((s, r) => s + (r[k] as number), 0);
  const sd = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / (xs.length || 1); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length || 1)); };
  return {
    rows,
    totals: { unhedged: sum("unhedged"), hedged: sum("hedged"), funding: sum("funding"), fees: sum("fees") },
    worst: { unhedged: Math.min(0, ...rows.map((r) => r.unhedged)), hedged: Math.min(0, ...rows.map((r) => r.hedged)) },
    swingCutPct: rows.length ? (1 - sd(rows.map((r) => r.hedged)) / (sd(rows.map((r) => r.unhedged)) || 1)) * 100 : 0,
    liquidations: rows.filter((r) => r.liquidated).length,
  };
};

/** Calendar event 15 minutes after the US open where the earnings gap prints: "close the hedge?" */
export const icsEarningsClose = (symbol: string, e: EarningsDate, now = Date.now(), url = ""): { ics: string; at: number } => {
  const at = earningsWindow(e).gapAt + 15 * 60_000;
  const sym = symbol.replace(/[^A-Za-z0-9-]/g, "").slice(0, 16);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Weekend Shield//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:ws-earnclose-${sym}-${e.date}@weekend-shield`,
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(at)}`,
    `DTEND:${icsTime(at + 15 * 60_000)}`,
    `SUMMARY:Weekend Shield: ${sym} earnings gap has printed — close the hedge?`,
    `DESCRIPTION:US market opened 15 minutes ago after ${sym} earnings. Open Weekend Shield and close the hedge if you no longer need it.${url ? "\\n" + url.replace(/[,;]/g, "") : ""}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0M", `DESCRIPTION:Close your ${sym} earnings hedge?`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return { ics: lines.join("\r\n") + "\r\n", at };
};

// ---------------------------------------------------------------- suggestion & portfolio

/** Leverage steps the page's slider offers. */
export const LEVERAGE_STEPS = [1, 1.5, 2, 2.5, 3];

/**
 * Suggested leverage: the highest step (≤ maxLeverage) whose liquidation cushion the worst weekend high of the
 * history used at most `maxUsePct` of. Higher leverage locks less margin but leaves a smaller cushion. Falls back to 1x.
 */
export const suggestLeverage = (gaps: Pick<WeekendGap, "gapPct" | "maxUpPct">[], maxLeverage: number, maxUsePct = 60) => {
  const worstUpPct = Math.max(0, ...gaps.map((g) => Math.max(g.gapPct, g.maxUpPct ?? g.gapPct)));
  const usedAt = (l: number) => (worstUpPct / ((1 / l - ASSUMED_MMR) * 100)) * 100;
  const steps = LEVERAGE_STEPS.filter((l) => l <= maxLeverage);
  const fit = steps.filter((l) => usedAt(l) <= maxUsePct);
  const leverage = fit.length ? fit[fit.length - 1]! : 1;
  return { leverage, worstUpPct, cushionUsedPct: usedAt(leverage), weekends: gaps.length, withinLimit: usedAt(leverage) <= maxUsePct, maxUsePct };
};

export interface PortfolioItem { symbol: string; xstock: string; valueUsd: number; gaps: Pick<WeekendGap, "reopenTime" | "gapPct">[] }

/**
 * Whole-wallet weekend risk: each past weekend's P&L summed across holdings (aligned by the reopen date), unhedged
 * vs. hedging every holding at `ratio`. Ignores basis, funding and fees; the per-card backtest covers those.
 */
export const portfolioRisk = (items: PortfolioItem[], o: { ratio: number; leverage: number; maxNotionalUsd: number }) => {
  const totalUsd = items.reduce((s, x) => s + x.valueUsd, 0);
  const weeks = new Map<string, { reopenTime: number; unhedged: number; hedged: number }>();
  const perItem = items.map((x) => {
    const notional = Math.min(o.maxNotionalUsd, x.valueUsd * o.ratio);
    let worstLossUsd = 0;
    for (const g of x.gaps) {
      const day = new Date(g.reopenTime).toISOString().slice(0, 10);
      const w = weeks.get(day) ?? { reopenTime: g.reopenTime, unhedged: 0, hedged: 0 };
      const un = (x.valueUsd * g.gapPct) / 100;
      w.unhedged += un;
      w.hedged += un - (notional * g.gapPct) / 100;
      weeks.set(day, w);
      worstLossUsd = Math.min(worstLossUsd, un);
    }
    return { symbol: x.symbol, xstock: x.xstock, valueUsd: x.valueUsd, sharePct: totalUsd > 0 ? (x.valueUsd / totalUsd) * 100 : 0, notionalUsd: notional, worstLossUsd };
  });
  const rows = [...weeks.values()].sort((a, b) => b.reopenTime - a.reopenTime);
  const worstUnhedged = rows.reduce((m, r) => (r.unhedged < m.unhedged ? r : m), rows[0] ?? { reopenTime: 0, unhedged: 0, hedged: 0 });
  const hedgeNotionalUsd = perItem.reduce((s, x) => s + x.notionalUsd, 0);
  return {
    totalUsd,
    weekends: rows.length,
    worstWeekend: { reopenTime: worstUnhedged.reopenTime, unhedgedUsd: Math.min(0, worstUnhedged.unhedged), hedgedUsd: Math.min(0, worstUnhedged.hedged) },
    worstHedgedUsd: Math.min(0, ...rows.map((r) => r.hedged)),
    downWeekends: rows.filter((r) => r.unhedged < 0).length,
    hedgeNotionalUsd,
    marginUsd: hedgeNotionalUsd / o.leverage,
    ratio: o.ratio,
    leverage: o.leverage,
    items: perItem.sort((a, b) => a.worstLossUsd - b.worstLossUsd),
  };
};

// ---------------------------------------------------------------- US market calendar (holidays, long weekends)

/** NYSE full closures, from the NYSE Group holiday calendar (2025–2027). Dates are New York calendar days. */
export const US_MARKET_HOLIDAYS: Record<string, string> = {
  "2025-01-01": "New Year's Day", "2025-01-09": "National Day of Mourning", "2025-01-20": "Martin Luther King Jr. Day",
  "2025-02-17": "Washington's Birthday", "2025-04-18": "Good Friday", "2025-05-26": "Memorial Day", "2025-06-19": "Juneteenth",
  "2025-07-04": "Independence Day", "2025-09-01": "Labor Day", "2025-11-27": "Thanksgiving", "2025-12-25": "Christmas",
  "2026-01-01": "New Year's Day", "2026-01-19": "Martin Luther King Jr. Day", "2026-02-16": "Washington's Birthday",
  "2026-04-03": "Good Friday", "2026-05-25": "Memorial Day", "2026-06-19": "Juneteenth", "2026-07-03": "Independence Day",
  "2026-09-07": "Labor Day", "2026-11-26": "Thanksgiving", "2026-12-25": "Christmas",
  "2027-01-01": "New Year's Day", "2027-01-18": "Martin Luther King Jr. Day", "2027-02-15": "Washington's Birthday",
  "2027-03-26": "Good Friday", "2027-05-31": "Memorial Day", "2027-06-18": "Juneteenth", "2027-07-05": "Independence Day",
  "2027-09-06": "Labor Day", "2027-11-25": "Thanksgiving", "2027-12-24": "Christmas",
};
/** NYSE early closes at 13:00 ET. */
export const US_EARLY_CLOSES = new Set(["2025-07-03", "2025-11-28", "2025-12-24", "2026-11-27", "2026-12-24", "2027-11-26"]);

const ymd = (dayStartUtc: number) => new Date(dayStartUtc).toISOString().slice(0, 10);
export const isUsTradingDay = (dayStartUtc: number): boolean => {
  const wd = new Date(dayStartUtc).getUTCDay();
  return wd !== 0 && wd !== 6 && !(ymd(dayStartUtc) in US_MARKET_HOLIDAYS);
};
/** Session close in UTC for a trading day, early closes (13:00 ET) included. */
export const usSessionCloseUtc = (dayStartUtc: number): number =>
  US_EARLY_CLOSES.has(ymd(dayStartUtc)) ? dayStartUtc + (isUsDst(dayStartUtc + 12 * HOUR) ? 17 : 18) * HOUR : usCloseUtc(dayStartUtc);

export interface MarketBreak {
  /** last US session close before the break */
  closeAt: number;
  /** first US session open after it: when the gap prints */
  reopenAt: number;
  hours: number;
  /** holidays inside the break, e.g. ["Christmas"]; empty for a plain weekend */
  holidays: string[];
  earlyClose: boolean;
  /** true while US markets are closed for this break */
  active: boolean;
  /** "long weekend" when longer than a normal Fri->Mon weekend */
  long: boolean;
}

/**
 * The current or next US market break that spans at least one non-trading day (a weekend or a holiday):
 * xStocks keep trading through it, the shares don't, and the whole move prints at `reopenAt`.
 */
export const nextMarketBreak = (now = Date.now()): MarketBreak => {
  const today = now - (now % DAY);
  for (let d = today - 7 * DAY; d < today + 40 * DAY; d += DAY) {
    if (!isUsTradingDay(d)) continue;
    let n = d + DAY;
    while (!isUsTradingDay(n)) n += DAY;
    if (n - d === DAY) continue; // ordinary overnight
    const closeAt = usSessionCloseUtc(d);
    const reopenAt = usOpenUtc(n);
    if (reopenAt <= now) continue;
    const holidays: string[] = [];
    for (let x = d + DAY; x < n; x += DAY) { const h = US_MARKET_HOLIDAYS[ymd(x)]; if (h && !holidays.includes(h)) holidays.push(h); }
    const hours = (reopenAt - closeAt) / HOUR;
    return { closeAt, reopenAt, hours, holidays, earlyClose: US_EARLY_CLOSES.has(ymd(d)), active: now >= closeAt, long: hours > 70 };
  }
  // calendar exhausted: fall back to the plain weekend rule
  const reopenAt = recentMondayOpens(now + 7 * DAY, 1)[0]!;
  const closeAt = usCloseUtc(reopenAt - (reopenAt % DAY) - 3 * DAY);
  return { closeAt, reopenAt, hours: (reopenAt - closeAt) / HOUR, holidays: [], earlyClose: false, active: now >= closeAt, long: false };
};

/** The most recent US reopen after a weekend/holiday break that is <= now (Tuesday after a Monday holiday, …). */
export const lastMarketReopen = (now = Date.now()): number => {
  let last = 0;
  for (let t = now - 14 * DAY, i = 0; i < 6; i++) {
    const b = nextMarketBreak(t);
    if (b.reopenAt > now) break;
    last = b.reopenAt;
    t = b.reopenAt + 1;
  }
  return last || recentMondayOpens(now, 1)[0]!;
};
