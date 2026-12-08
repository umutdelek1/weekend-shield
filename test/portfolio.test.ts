import { describe, expect, it } from "vitest";
import { portfolioRisk, suggestLeverage } from "../src/core.js";

const D = (day: number) => Date.UTC(2026, 10, day, 14, 30);

describe("suggestLeverage", () => {
  it("picks the highest step whose cushion the worst weekend high used at most 60% of", () => {
    // worst move +10%: 2x cushion = 45% (22% used), 3x cushion = 28.3% (35% used) -> 3x
    expect(suggestLeverage([{ gapPct: 4, maxUpPct: 10 }, { gapPct: -3, maxUpPct: 1 }], 3).leverage).toBe(3);
    // worst move +25%: 3x uses 88%, 2.5x 71%, 2x 56% -> 2x
    const s = suggestLeverage([{ gapPct: 25, maxUpPct: null }], 3);
    expect(s.leverage).toBe(2);
    expect(s.cushionUsedPct).toBeCloseTo(55.6, 1);
    expect(s.withinLimit).toBe(true);
  });
  it("respects the leverage cap and falls back to 1x on extreme history", () => {
    expect(suggestLeverage([{ gapPct: 1, maxUpPct: 1 }], 2).leverage).toBe(2);
    const s = suggestLeverage([{ gapPct: 80, maxUpPct: 90 }], 3);
    expect(s.leverage).toBe(1);
    expect(s.withinLimit).toBe(false);
  });
  it("treats an empty history as no move", () => {
    expect(suggestLeverage([], 3)).toMatchObject({ leverage: 3, worstUpPct: 0, weekends: 0 });
  });
});

describe("portfolioRisk", () => {
  const items = [
    { symbol: "NVDA", xstock: "NVDAx", valueUsd: 1000, gaps: [{ reopenTime: D(23), gapPct: -10 }, { reopenTime: D(30), gapPct: 5 }] },
    { symbol: "TSLA", xstock: "TSLAx", valueUsd: 500, gaps: [{ reopenTime: D(23) + 60_000, gapPct: -4 }, { reopenTime: D(30), gapPct: -24 }] },
  ];
  it("sums each weekend across holdings and finds the worst one", () => {
    const p = portfolioRisk(items, { ratio: 0.5, leverage: 2, maxNotionalUsd: 2000 });
    expect(p.totalUsd).toBe(1500);
    expect(p.weekends).toBe(2);
    // Nov 23: -100 + -20 = -120; Nov 30: +50 + -120 = -70
    expect(p.worstWeekend.unhedgedUsd).toBeCloseTo(-120);
    expect(p.worstWeekend.hedgedUsd).toBeCloseTo(-60);
    expect(p.worstWeekend.reopenTime).toBe(D(23));
    expect(p.downWeekends).toBe(2);
    expect(p.hedgeNotionalUsd).toBe(750);
    expect(p.marginUsd).toBe(375);
    expect(p.items[0]!.symbol).toBe("TSLA"); // worst single-holding loss first (-120 vs -100)
    expect(p.items.find((x) => x.symbol === "NVDA")!.sharePct).toBeCloseTo(66.7, 1);
  });
  it("caps each hedge at the per-hedge notional limit", () => {
    const p = portfolioRisk([{ ...items[0]!, valueUsd: 10_000 }], { ratio: 1, leverage: 2, maxNotionalUsd: 2000 });
    expect(p.hedgeNotionalUsd).toBe(2000);
    expect(p.worstWeekend.hedgedUsd).toBeCloseTo(-800);
  });
  it("handles an empty wallet", () => {
    expect(portfolioRisk([], { ratio: 0.5, leverage: 2, maxNotionalUsd: 2000 })).toMatchObject({ totalUsd: 0, weekends: 0, marginUsd: 0 });
  });
});
