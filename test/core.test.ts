import { describe, expect, it } from "vitest";
import {
  demoHolding, fundingCostRange, fundingStats, hedgeNotional, lastWeekendGap, matchHoldings, replayWeekend,
  sizeHedge, validateHedge, ValidationError, type Bar,
  isUsDst, recentMondayOpens, usCloseUtc, weekendGaps, gapStats, weekendsCovered, toReceipt, icsReminder, usSessionCloseUtc, nextMarketBreak, isUsTradingDay } from "../src/core.js";
import { parseTrader } from "../src/phoenix.js";
import { loadConfig } from "../src/config.js";

const OWNER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const caps = { maxNotionalUsd: 2000, maxLeverage: 3, allowedSymbols: ["NVDA", "TSLA"] };

describe("validateHedge (caps)", () => {
  it("accepts a valid request and normalizes the symbol", () => {
    expect(validateHedge({ owner: OWNER, symbol: "nvda", notionalUsd: 500, leverage: 2 }, caps)).toEqual({ owner: OWNER, symbol: "NVDA", notionalUsd: 500, leverage: 2 });
  });
  it.each([
    [{ owner: "bad", symbol: "NVDA", notionalUsd: 500, leverage: 2 }, /owner/],
    [{ owner: OWNER, symbol: "AMZN", notionalUsd: 500, leverage: 2 }, /allow-listed/],
    [{ owner: OWNER, symbol: "NVDA", notionalUsd: 2500, leverage: 2 }, /cap/],
    [{ owner: OWNER, symbol: "NVDA", notionalUsd: 5, leverage: 2 }, /at least/],
    [{ owner: OWNER, symbol: "NVDA", notionalUsd: 500, leverage: 3.5 }, /3x cap/],
    [{ owner: OWNER, symbol: "NVDA", notionalUsd: 500, leverage: 0.5 }, /at least 1x/],
    [{ owner: OWNER, symbol: "NVDA", notionalUsd: "abc", leverage: 2 }, /notional/],
  ])("rejects %j", (req, re) => {
    expect(() => validateHedge(req, caps)).toThrow(ValidationError);
    expect(() => validateHedge(req, caps)).toThrow(re);
  });
  it("config never allows leverage above 3x", () => {
    expect(loadConfig({ MAX_LEVERAGE: "10" } as NodeJS.ProcessEnv).maxLeverage).toBe(3);
  });
});

describe("hedge sizing", () => {
  it("clamps ratio and caps notional", () => {
    expect(hedgeNotional(1000, 0.5, 2000)).toBe(500);
    expect(hedgeNotional(1000, 0.1, 2000)).toBe(250); // min 25%
    expect(hedgeNotional(1000, 2, 2000)).toBe(1000); // max 100%
    expect(hedgeNotional(10_000, 1, 2000)).toBe(2000);
  });
  it("computes qty, margin, transferAmount, limit and liq distance", () => {
    const s = sizeHedge(1000, 2, 200, 100);
    expect(s.qty).toBe(5);
    expect(s.marginUsd).toBe(500);
    expect(s.transferAmount).toBe(500_000_000);
    expect(s.limitPrice).toBeCloseTo(198);
    expect(s.liqDistance).toBeCloseTo(0.45);
    expect(s.estLiqPrice).toBeCloseTo(290);
    expect(sizeHedge(1000, 3, 200, 100).liqDistance).toBeCloseTo(1 / 3 - 0.05);
  });
  it("rounds transferAmount up to whole quote lots", () => {
    expect(sizeHedge(100, 3, 50, 50).transferAmount).toBe(33_333_334);
  });
  it("rejects a missing mark price", () => {
    expect(() => sizeHedge(100, 1, NaN, 50)).toThrow(ValidationError);
  });
});

describe("funding stats", () => {
  const pts = [0.001, 0.002, -0.001, 0.003, 0.0].map((r, i) => ({ timestamp: i, fundingRatePercentage: String(r) }));
  it("sum, mean, sign, quantiles", () => {
    const s = fundingStats(pts);
    expect(s.count).toBe(5);
    expect(s.sumPct).toBeCloseTo(0.005);
    expect(s.meanPct).toBeCloseTo(0.001);
    expect(s.sign).toBe("positive");
    expect(s.p10Pct).toBeCloseTo(-0.001);
    expect(s.p90Pct).toBeCloseTo(0.003);
  });
  it("empty and bad values", () => {
    expect(fundingStats([]).sign).toBe("flat");
    expect(fundingStats([{ timestamp: 0, fundingRatePercentage: "x" }]).count).toBe(0);
  });
  it("positive funding is income for a short (negative cost)", () => {
    const r = fundingCostRange(1000, fundingStats(pts), 64);
    expect(r.expected).toBeCloseTo(-(0.001 / 100) * 1000 * 64);
    expect(r.low).toBeLessThanOrEqual(r.high);
    expect(r.high).toBeGreaterThan(0); // p10 negative rate => short pays
  });
});

describe("weekend gap", () => {
  // now = Tue 2026-12-08 08:00 UTC; last weekend: Fri Dec 4, Sun Dec 6
  const now = Date.UTC(2026, 11, 8, 8);
  const H = 3_600_000;
  const bars: Bar[] = [];
  for (let t = Date.UTC(2026, 11, 3); t < now; t += H) bars.push({ time: t, open: 100, close: 100 });
  const set = (t: number, b: Partial<Bar>) => Object.assign(bars.find((x) => x.time === t)!, b);
  set(Date.UTC(2026, 11, 4, 20), { close: 100, markClose: 101 });
  set(Date.UTC(2026, 11, 6, 23), { open: 99, markOpen: 99 }); // Sunday internal pricing: must be ignored
  set(Date.UTC(2026, 11, 7, 15), { open: 95, markOpen: 96 }); // first bar after Mon 14:30 UTC (US open)
  it("uses Fri US close and Mon US open, not Sunday internal pricing (mark preferred)", () => {
    const g = lastWeekendGap(bars, now)!;
    expect(g.fridayClose).toBe(101);
    expect(g.reopenOpen).toBe(96);
    expect(g.gapPct).toBeCloseTo(((96 - 101) / 101) * 100);
  });
  it("returns null without data", () => {
    expect(lastWeekendGap([], now)).toBeNull();
  });
  it("replay: full hedge cancels the gap", () => {
    expect(replayWeekend(1000, 1000, -5)).toEqual({ unhedged: -50, hedged: 0, hedgePnl: 50 });
    expect(replayWeekend(1000, 500, -5).hedged).toBe(-25);
  });
});

describe("holdings matching", () => {
  const map = [
    { mint: MINT, xstock: "NVDAx", phoenix: "nvda", name: "NVIDIA" },
    { mint: "FILL_ME", xstock: "TSLAx", phoenix: "TSLA", name: "Tesla" },
  ];
  it("matches configured mints, sums accounts, skips zero and FILL_ME", () => {
    const h = matchHoldings(
      [
        { mint: MINT, uiAmount: 1.5, programId: "t22" },
        { mint: MINT, uiAmount: 0.5, programId: "t22" },
        { mint: "FILL_ME", uiAmount: 3, programId: "t" },
        { mint: OWNER, uiAmount: 9, programId: "t" },
      ],
      map
    );
    expect(h).toEqual([{ mint: MINT, xstock: "NVDAx", phoenix: "NVDA", name: "NVIDIA", amount: 2, demo: false }]);
    expect(matchHoldings([{ mint: MINT, uiAmount: 0, programId: "t" }], map)).toEqual([]);
  });
  it("demo holding is flagged", () => {
    expect(demoHolding(map).demo).toBe(true);
  });
});

describe("trader snapshot parsing", () => {
  it("finds isolated shorts and free collateral", () => {
    const v = parseTrader([
      { subaccountIndex: 0, collateral: "250000000", margin: { withdrawableQuoteCollateral: "240.5" }, positions: [] },
      { subaccountIndex: 2, collateral: "100000000", positions: [{ symbol: "NVDA-PERP", basePositionUnits: "-1.5", entryPriceUsd: "180" }], margin: { positions: { "NVDA-PERP": { liquidationPrice: "230" } } } },
    ]);
    expect(v.availableCollateralUsd).toBe(240.5);
    expect(v.positions).toEqual([{ symbol: "NVDA-PERP", subaccountIndex: 2, baseUnits: -1.5, entryPriceUsd: 180, liquidationPriceUsd: 230, unrealizedPnlUsd: null }]);
  });
});

describe("product guards and funding interval", () => {
  it("refuses a hedge with no holding or larger than the holding (no naked shorts)", async () => {
    const { assertCoveredByHolding } = await import("../src/core.js");
    expect(() => assertCoveredByHolding(100, 0)).toThrow(/nothing to protect/);
    expect(() => assertCoveredByHolding(200, 100)).toThrow(/larger than your holding/);
    expect(() => assertCoveredByHolding(101, 100)).not.toThrow();
  });
  it("infers the funding interval from timestamps (ms or s) and scales the cost", async () => {
    const { fundingIntervalHours, shortFundingCostUsd } = await import("../src/core.js");
    const H = 3_600_000;
    const eightH = [0, 1, 2, 3].map((i) => ({ timestamp: 1_765_000_000_000 + i * 8 * H, fundingRatePercentage: "0.01" }));
    expect(fundingIntervalHours(eightH)).toBe(8);
    const hourlySec = [0, 1, 2].map((i) => ({ timestamp: 1_765_000_000 + i * 3600, fundingRatePercentage: "0.01" }));
    expect(fundingIntervalHours(hourlySec)).toBe(1);
    // 0.01% per 8h on $1000 over 64h = 8 periods -> short earns $0.80
    expect(shortFundingCostUsd(1000, 0.01, 64, 8)).toBeCloseTo(-0.8);
  });
});

describe("multi-weekend stats (DST aware)", () => {
  it("knows US daylight time", () => {
    expect(isUsDst(Date.UTC(2026, 6, 1))).toBe(true);
    expect(isUsDst(Date.UTC(2026, 11, 1))).toBe(false);
    expect(isUsDst(Date.UTC(2026, 10, 1, 5))).toBe(true); // Sun Nov 1 2026, before 06:00 UTC
    expect(isUsDst(Date.UTC(2026, 10, 1, 7))).toBe(false);
  });
  it("lists Monday opens with the right UTC hour", () => {
    const now = Date.UTC(2026, 11, 8, 12); // Tue Dec 8
    const opens = recentMondayOpens(now, 8);
    expect(new Date(opens[0]!).toISOString()).toBe("2026-12-07T14:30:00.000Z");
    expect(new Date(opens[6]!).toISOString()).toBe("2026-10-26T13:30:00.000Z"); // still daylight time
  });
  it("measures each weekend and counts liquidations from the weekend high", () => {
    const bars: Bar[] = [];
    const now = Date.UTC(2026, 11, 8, 12);
    for (const [k, mon] of recentMondayOpens(now, 3).entries()) {
      const monDay = mon - (mon % 86_400_000);
      // Nov 27 2026 (day after Thanksgiving) closed early at 13:00 ET: use the real session close
      const fri = usSessionCloseUtc(monDay - 3 * 86_400_000);
      bars.push({ time: fri - 3_600_000, open: 100, close: 100 });
      bars.push({ time: fri + 24 * 3_600_000, open: 100, close: 100, high: k === 1 ? 140 : 101 });
      bars.push({ time: mon, open: [95, 110, 102][k]!, close: 100 });
    }
    const gaps = weekendGaps(bars, now, 3);
    expect(gaps.map((g) => Math.round(g.gapPct))).toEqual([-5, 10, 2]);
    const s = gapStats(gaps, [1, 2, 3])!;
    expect(s.maxAbsGapPct).toBeCloseTo(10);
    expect(s.downWeekends).toBe(1);
    expect(s.per1k.worstLossAvoided).toBeCloseTo(50);
    expect(s.liquidations.find((l) => l.leverage === 3)!.weekendsHit).toBe(1); // +40% intraweekend > 28.3%
    expect(s.liquidations.find((l) => l.leverage === 2)!.weekendsHit).toBe(0);
  });
  it("counts weekends covered and builds a receipt", () => {
    expect(weekendsCovered(Date.parse("2026-12-04T19:00:00Z"), Date.parse("2026-12-07T15:00:00Z"))).toBe(1);
    expect(weekendsCovered(Date.parse("2026-12-05T19:00:00Z"), Date.parse("2026-12-07T15:00:00Z"))).toBe(0);
    const r = toReceipt({ positionId: "a", marketSymbol: "NVDA-PERP", side: "short", status: "open", openedAt: "2026-12-04T19:00:00Z", closedAt: null, entrySize: "-1", avgEntryPrice: "200", exitSize: "0", avgExitPrice: null, realizedPnl: "0", fundingPayment: "0", fees: "0.1", netPnl: "-0.1" });
    expect(r.exit).toBeNull();
    expect(r.summary).toMatch(/open/);
  });
  it("schedules the reminder at the next Monday open + 15m", () => {
    const { at, ics } = icsReminder("NVDA", Date.UTC(2026, 11, 11, 18)); // Fri Dec 11
    expect(new Date(at).toISOString()).toBe("2026-12-14T14:45:00.000Z");
    expect(ics).toContain("DTSTART:20261214T144500Z");
    expect(ics.split("\r\n").length).toBeGreaterThan(10);
  });
});

describe("plain-language funding", () => {
  it("collapses equal ranges and names the direction", async () => {
    const { fundingWords } = await import("../src/core.js");
    expect(fundingWords({ expected: -0.36, low: -0.36, high: -0.36 })).toBe("you earn about $0.36");
    expect(fundingWords({ expected: -0.3, low: -0.5, high: -0.2 })).toBe("you earn about $0.30 (between $0.20 and $0.50)");
    expect(fundingWords({ expected: 0.1, low: -0.2, high: 0.4 })).toMatch(/earning \$0.20 to paying \$0.40/);
  });
});

describe("earnings (Phoenix metadata)", () => {
  it("finds the next report and its protect/gap window", async () => {
    const { nextEarnings, earningsWindow, earningsInfo, icsEarnings } = await import("../src/core.js");
    const now = Date.UTC(2026, 11, 8, 12);
    const list = [{ date: "2026-11-19", time: "amc" }, { date: "2027-02-24", time: "amc" }, { date: "bad", time: null }];
    expect(nextEarnings(list, now)).toEqual({ date: "2027-02-24", time: "amc" });
    // amc Wed Feb 24 (winter): protect by Wed 21:00 UTC, gap at Thu 14:30 UTC
    const w = earningsWindow({ date: "2027-02-24", time: "amc" });
    expect(new Date(w.protectBy).toISOString()).toBe("2027-02-24T21:00:00.000Z");
    expect(new Date(w.gapAt).toISOString()).toBe("2027-02-25T14:30:00.000Z");
    // bmo Monday: protect by the previous Friday close
    const b = earningsWindow({ date: "2027-03-01", time: "bmo" });
    expect(new Date(b.protectBy).toISOString()).toBe("2027-02-26T21:00:00.000Z");
    // amc Friday: gap prints Monday
    expect(new Date(earningsWindow({ date: "2027-01-29", time: "amc" }).gapAt).toISOString()).toBe("2027-02-01T14:30:00.000Z");
    const i = earningsInfo({ date: "2026-12-10", time: "amc" }, now)!;
    expect(i.soon).toBe(true);
    expect(i.daysToProtect).toBe(3);
    expect(icsEarnings("NVDA", { date: "2027-02-24", time: "amc" }, now).ics).toContain("DTSTART:20270224T200000Z");
  });
});

describe("parseTrader (real Phoenix snapshot shape, Dec 8 2026)", () => {
  it("reads signed base lots, entry from virtual quote, -1 liquidation as none, isolated uPnL", async () => {
    const { parseTrader } = await import("../src/phoenix.js");
    const subs = [
      {
        subaccountIndex: 0, collateral: "73293178",
        margin: { withdrawableQuoteCollateral: { value: 52567066, decimals: 6, ui: "52.567066" }, unrealizedPnl: { ui: "-0.11" },
          positions: { AAPL: { liquidationPrice: { value: -1, decimals: 0, ui: "-1" } } } },
        positions: [
          { symbol: "AAPL", basePositionLots: "9", virtualQuotePositionLots: "-3133620" },
          { symbol: "ADA", basePositionLots: "-4", virtualQuotePositionLots: "1035840" },
        ],
      },
      {
        subaccountIndex: 3, collateral: "250000000",
        margin: { unrealizedPnl: { ui: "1.90" }, positions: { NVDA: { liquidationPrice: { ui: "193.50" } } } },
        positions: [{ symbol: "NVDA", basePositionLots: "-2750", virtualQuotePositionLots: "365090000" }],
      },
    ];
    const t = parseTrader(subs as never, { AAPL: 3, ADA: 0, NVDA: 3 });
    expect(t.availableCollateralUsd).toBeCloseTo(52.567066);
    const nvda = t.positions.find((p) => p.symbol === "NVDA")!;
    expect(nvda.baseUnits).toBeCloseTo(-2.75);
    expect(nvda.entryPriceUsd).toBeCloseTo(132.76, 1);
    expect(nvda.liquidationPriceUsd).toBeCloseTo(193.5);
    expect(nvda.unrealizedPnlUsd).toBeCloseTo(1.9);
    const aapl = t.positions.find((p) => p.symbol === "AAPL")!;
    expect(aapl.baseUnits).toBeCloseTo(0.009);
    expect(aapl.liquidationPriceUsd).toBeNull();
    expect(aapl.unrealizedPnlUsd).toBeNull(); // shared cross account: per-position uPnL unknown
    expect(t.positions).toHaveLength(3);
  });
});

describe("backtest: hedge every weekend", () => {
  it("adds funding, fees and liquidation to the hedged result", async () => {
    const { backtestWeekends, avgFundingPctPerHour } = await import("../src/core.js");
    const H = 3_600_000;
    const g = (gapPct: number, maxUpPct: number, fundingPctPerHour: number | null) => ({ fridayCloseTime: 0, fridayClose: 100, reopenTime: 65.5 * H, reopenOpen: 100 + gapPct, gapPct, maxUpPct, fundingPctPerHour });
    const r = backtestWeekends([g(-10, 1, 0.002), g(40, 40, null)], { ratio: 0.5, leverage: 3, takerFee: 0.00035, fallbackFundingPctPerHour: 0.001 });
    // week 1: shares -100, hedge +50, funding 500*0.002%*65.5 = 0.655, fees -0.35
    expect(r.rows[0]!.hedged).toBeCloseTo(-100 + 50 + 0.655 - 0.35, 3);
    // week 2: +40% beats the 3x liquidation move (28.3%): hedge loses its margin 500/3, no funding
    expect(r.rows[1]!.liquidated).toBe(true);
    expect(r.rows[1]!.hedgePnl).toBeCloseTo(-500 / 3);
    expect(r.rows[1]!.fundingEstimated).toBe(true);
    expect(r.worst.unhedged).toBeCloseTo(-100);
    expect(r.liquidations).toBe(1);
    expect(avgFundingPctPerHour([{ timestamp: 1, fundingRatePercentage: "0.002" }, { timestamp: 2, fundingRatePercentage: "0.004" }], 0, 3000)).toBeCloseTo(0.003);
    expect(avgFundingPctPerHour([{ timestamp: 1, fundingRatePercentage: "0.002" }], 5000, 6000)).toBeNull();
  });
});

describe("earnings close reminder", () => {
  it("fires 15 min after the US open where the gap prints", async () => {
    const { icsEarningsClose } = await import("../src/core.js");
    const r = icsEarningsClose("NVDA", { date: "2027-02-24", time: "amc" }, Date.UTC(2026, 11, 8));
    expect(new Date(r.at).toISOString()).toBe("2027-02-25T14:45:00.000Z");
    expect(r.ics).toContain("SUMMARY:Weekend Shield: NVDA earnings gap has printed");
  });
});

describe("US market calendar", () => {
  const iso = (ms: number) => new Date(ms).toISOString();
  it("knows the Christmas 2026 long weekend: early close Thu Dec 24, reopen Mon Dec 28", () => {
    const b = nextMarketBreak(Date.UTC(2026, 11, 22, 12));
    expect(iso(b.closeAt)).toBe("2026-12-24T18:00:00.000Z"); // 13:00 ET
    expect(iso(b.reopenAt)).toBe("2026-12-28T14:30:00.000Z");
    expect(b.holidays).toEqual(["Christmas"]);
    expect(b.earlyClose).toBe(true);
    expect(b.long).toBe(true);
    expect(b.active).toBe(false);
  });
  it("plain weekend this week, and active during the break", () => {
    const b = nextMarketBreak(Date.UTC(2026, 11, 8, 12));
    expect(iso(b.closeAt)).toBe("2026-12-11T21:00:00.000Z");
    expect(iso(b.reopenAt)).toBe("2026-12-14T14:30:00.000Z");
    expect(b.holidays).toEqual([]);
    expect(b.long).toBe(false);
    expect(nextMarketBreak(Date.UTC(2026, 11, 12, 12)).active).toBe(true);
  });
  it("New Year 2027 (Friday) and MLK Day (Monday) breaks", () => {
    const ny = nextMarketBreak(Date.UTC(2026, 11, 29, 12));
    expect(iso(ny.closeAt)).toBe("2026-12-31T21:00:00.000Z");
    expect(iso(ny.reopenAt)).toBe("2027-01-04T14:30:00.000Z");
    expect(ny.holidays).toEqual(["New Year's Day"]);
    const mlk = nextMarketBreak(Date.UTC(2027, 0, 13, 12));
    expect(iso(mlk.reopenAt)).toBe("2027-01-19T14:30:00.000Z"); // Tuesday
    expect(isUsTradingDay(Date.UTC(2027, 0, 18))).toBe(false);
  });
  it("the Monday reminder moves to Tuesday after a Monday holiday", () => {
    expect(new Date(icsReminder("NVDA", Date.UTC(2027, 0, 13, 12)).at).toISOString()).toBe("2027-01-19T14:45:00.000Z");
  });
});

describe("earnings window follows the NYSE calendar", () => {
  it("after-close report on Christmas Eve: protect by the 13:00 ET early close, gap prints Monday", async () => {
    const { earningsWindow } = await import("../src/core.js");
    const w = earningsWindow({ date: "2026-12-24", time: "amc" });
    expect(new Date(w.protectBy).toISOString()).toBe("2026-12-24T18:00:00.000Z");
    expect(new Date(w.gapAt).toISOString()).toBe("2026-12-28T14:30:00.000Z");
  });
  it("before-open report after MLK Day: protect by Friday's close, gap prints Tuesday", async () => {
    const { earningsWindow } = await import("../src/core.js");
    const w = earningsWindow({ date: "2027-01-19", time: "bmo" });
    expect(new Date(w.protectBy).toISOString()).toBe("2027-01-15T21:00:00.000Z");
    expect(new Date(w.gapAt).toISOString()).toBe("2027-01-19T14:30:00.000Z");
  });
  it("says plainly that a thin book can fill the hedge only partly", async () => {
    const { hedgeSummary, sizeHedge } = await import("../src/core.js");
    expect(hedgeSummary("NVDA", sizeHedge(500, 2, 200, 50), 2, null)).toMatch(/fills only partly: the hedge is then smaller/);
  });
});

describe("last market reopen", () => {
  it("is Tuesday's open after MLK Day and Monday's open in a normal week", async () => {
    const { lastMarketReopen } = await import("../src/core.js");
    expect(new Date(lastMarketReopen(Date.UTC(2027, 0, 20, 12))).toISOString()).toBe("2027-01-19T14:30:00.000Z");
    expect(new Date(lastMarketReopen(Date.UTC(2027, 0, 18, 20))).toISOString()).toBe("2027-01-11T14:30:00.000Z"); // MLK Monday: still closed
    expect(new Date(lastMarketReopen(Date.UTC(2026, 11, 9, 12))).toISOString()).toBe("2026-12-07T14:30:00.000Z");
  });
});
