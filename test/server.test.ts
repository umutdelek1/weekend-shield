import { describe, expect, it, vi } from "vitest";
import { handlers, type Deps } from "../src/server.js";
import { loadConfig } from "../src/config.js";
import type { PhoenixGateway } from "../src/phoenix.js";

const OWNER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const market = { symbol: "NVDA-PERP", status: "active", markPrice: 200, tickSize: 0.01, baseLotsDecimals: 3 };

const CLOSED = {
  positionId: "p1", marketSymbol: "NVDA-PERP", side: "short", status: "closed",
  openedAt: "2026-12-04T19:00:00Z", closedAt: "2026-12-07T15:00:00Z",
  entrySize: "-2", avgEntryPrice: "200", exitSize: "2", avgExitPrice: "190",
  realizedPnl: "20", fundingPayment: "-0.3", fees: "0.4", netPnl: "19.3", closeReason: "closed",
};
const NVDA_MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const mkDeps = (collateral = 1000, heldNvdax = 5, walletUsd = 0): Deps => {
  const phoenix: PhoenixGateway = {
    resolveSymbol: async (s) => `${s}-PERP`,
    getMarket: async () => market,
    getFundingRates: async () => [{ timestamp: 0, fundingRatePercentage: "0.001" }],
    getCandles: async () => [],
    getTrader: async () => ({ exists: true, availableCollateralUsd: collateral, positions: [{ symbol: "NVDA-PERP", subaccountIndex: 1, baseUnits: -2, entryPriceUsd: 190, liquidationPriceUsd: 260, unrealizedPnlUsd: -3 }] }),
    listPositions: async () => [CLOSED, { ...CLOSED, positionId: "p2", marketSymbol: "SOL-PERP" }],
    getPosition: async (_o, id) => (id === "p1" ? CLOSED : { ...CLOSED, positionId: id, side: "long" }),
    buildHedgeIxs: vi.fn(async () => ({ ixs: [], estLiqPrice: 275 })),
    buildUnwindIxs: vi.fn(async () => []),
    buildCollateralIxs: vi.fn(async () => []),
  };
  const rpc = { getLatestBlockhash: () => ({ send: async () => ({ value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1n } }) }) };
  return {
    cfg: { ...loadConfig({} as NodeJS.ProcessEnv), demoMode: true, xstocks: [{ mint: NVDA_MINT, xstock: "NVDAx", phoenix: "NVDA", name: "NVIDIA" }] },
    phoenix,
    rpc: rpc as never,
    getBalances: async () => [...(heldNvdax ? [{ mint: NVDA_MINT, uiAmount: heldNvdax, programId: "x" }] : []), { mint: USDC, uiAmount: walletUsd, programId: "x" }],
    price: async () => null,
    send: async () => "sig",
  };
};

describe("handlers (mocked Phoenix/RPC)", () => {
  it("build-hedge passes isolated margin as transferAmount and returns an unsigned tx", async () => {
    const d = mkDeps();
    const r = await handlers(d).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 600, leverage: 3 });
    expect(d.phoenix.buildHedgeIxs).toHaveBeenCalledWith(expect.objectContaining({ owner: OWNER, qty: 3, transferAmount: 200_000_000 }));
    expect(typeof r.tx).toBe("string");
    expect(r.summary).toMatch(/SHORT/);
    expect(r.sizing.estLiqPrice).toBe(275);
  });
  it("build-hedge refuses when Phoenix collateral is insufficient", async () => {
    await expect(handlers(mkDeps(10)).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 600, leverage: 3 })).rejects.toThrow(/Lower the size/);
  });
  it("offers an in-app deposit when the wallet has USDC, and bundles it on request", async () => {
    const d = mkDeps(10, 5, 500);
    const e = await handlers(d).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 600, leverage: 3 }).catch((x) => x);
    expect(e.data.needDepositUsd).toBeCloseTo(190.5);
    const r = await handlers(d).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 600, leverage: 3, withDeposit: true });
    expect(r.depositUsd).toBeCloseTo(190.5);
    expect(r.summary).toMatch(/^First moves \$190.50 USDC/);
    expect(d.phoenix.buildCollateralIxs).toHaveBeenCalledWith({ owner: OWNER, usd: 190.5, direction: "deposit" });
  });
  it("counts existing hedges against the holding (no stacking)", async () => {
    // holds 3 NVDAx = $600, already short 2 = $400; another $300 would exceed
    await expect(handlers(mkDeps(1000, 3)).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 300, leverage: 2 })).rejects.toThrow(/already hedge/);
    expect((await handlers(mkDeps(1000, 3)).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 150, leverage: 2 })).sizing).toBeTruthy();
  });
  it("validates wallet <-> Phoenix USDC moves", async () => {
    const h = handlers(mkDeps(50, 5, 20));
    await expect(h.buildCollateral({ owner: OWNER, direction: "deposit", usd: 25 })).rejects.toThrow(/wallet has \$20.00/);
    await expect(h.buildCollateral({ owner: OWNER, direction: "withdraw", usd: 60 })).rejects.toThrow(/\$50.00 free/);
    await expect(h.buildCollateral({ owner: OWNER, direction: "sideways", usd: 5 })).rejects.toThrow(/direction/);
    expect((await h.buildCollateral({ owner: OWNER, direction: "deposit", usd: 19.999 })).summary).toMatch(/\$19.99 USDC from your wallet/);
  });
  it("reports hedge coverage and distance to liquidation", async () => {
    const p = await handlers(mkDeps(50, 4, 20)).positions(OWNER);
    expect(p.walletUsdc).toBe(20);
    expect(p.hedges[0]!.coveragePct).toBeCloseTo(50);
    expect(p.hedges[0]!.liqDistancePct).toBeCloseTo(30);
  });
  it("build-hedge enforces caps before any SDK call", async () => {
    const d = mkDeps();
    await expect(handlers(d).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 5000, leverage: 2 })).rejects.toThrow(/cap/);
    expect(d.phoenix.buildHedgeIxs).not.toHaveBeenCalled();
  });
  it("build-unwind targets the open short's subaccount", async () => {
    const d = mkDeps();
    await handlers(d).buildUnwind({ owner: OWNER, symbol: "NVDA" });
    expect(d.phoenix.buildUnwindIxs).toHaveBeenCalledWith(expect.objectContaining({ position: expect.objectContaining({ subaccountIndex: 1, baseUnits: -2 }) }));
  });
  it("build-hedge refuses a naked short (hedge larger than the holding, or no holding)", async () => {
    // 5 NVDAx at the $200 fallback price = $1000 holding
    await expect(handlers(mkDeps(1000, 5)).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 1500, leverage: 3 })).rejects.toThrow(/larger than your holding/);
    await expect(handlers(mkDeps(1000, 0)).buildHedge({ owner: OWNER, symbol: "NVDA", notionalUsd: 100, leverage: 3 })).rejects.toThrow(/nothing to protect/);
  });
  it("holdings falls back to a DEMO holding", async () => {
    const r = await handlers(mkDeps(1000, 0)).holdings(OWNER);
    expect(r.holdings[0]?.demo).toBe(true);
  });
});

describe("receipts, stats, reminder", () => {
  it("lists only allow-listed shorts as receipts", async () => {
    const r = await handlers(mkDeps()).receipts(OWNER);
    expect(r.receipts).toHaveLength(1);
    expect(r.receipts[0]!.combinedEstimate).toBeCloseTo(-20 + 19.3);
    expect(r.receipts[0]!.weekendsCovered).toBe(1);
  });
  it("refuses a receipt for a non-hedge position and bad ids", async () => {
    await expect(handlers(mkDeps()).receipt(OWNER, "p9")).rejects.toThrow(/not a Weekend Shield hedge/);
    await expect(handlers(mkDeps()).receipt(OWNER, "../x")).rejects.toThrow(/bad position id/);
  });
  it("weekend stats rejects non-allow-listed symbols and returns null stats without data", async () => {
    await expect(handlers(mkDeps()).weekendStats("DOGE", 8)).rejects.toThrow(/allow-listed/);
    const s = (await handlers(mkDeps()).weekendStats("NVDA", 8)) as { stats: unknown; gaps: unknown[] };
    expect(s.gaps).toEqual([]);
    expect(s.stats).toBeNull();
  });
  it("builds an .ics for allow-listed symbols", async () => {
    const r = await handlers(mkDeps()).reminder("nvda");
    expect(r.ics).toContain("BEGIN:VEVENT");
    expect(r.ics).toContain("NVDA");
  });
});

describe("market cache", () => {
  it("serves repeated /api/market calls from one Phoenix fetch within the TTL", async () => {
    const d = mkDeps();
    let calls = 0;
    const orig = d.phoenix.getMarket;
    d.phoenix.getMarket = async (s) => { calls++; return orig(s); };
    const h = handlers(d);
    await Promise.all([h.market("NVDA"), h.market("nvda"), h.market("NVDA")]);
    expect(calls).toBe(1);
    await h.market("TSLA");
    expect(calls).toBe(2);
  });
  it("memo drops failed entries so the next call retries", async () => {
    const { memo } = await import("../src/server.js");
    const m = memo<number>(10_000);
    let n = 0;
    await expect(m("k", async () => { n++; throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await m("k", async () => { n++; return 7; })).toBe(7);
    expect(n).toBe(2);
  });
});

describe("transaction status", () => {
  const SIG = "5".repeat(87);
  it("reports confirmed, failed and unknown", async () => {
    const d = mkDeps();
    d.status = async () => ({ confirmation: "confirmed", err: null });
    expect((await handlers(d).status(SIG)).ok).toBe(true);
    d.status = async () => ({ confirmation: "confirmed", err: { InstructionError: [1, { Custom: 6028 }] } });
    expect((await handlers(d).status(SIG)).ok).toBe(false);
    d.status = async () => ({ confirmation: null, err: null });
    expect((await handlers(d).status(SIG)).ok).toBe(false);
    await expect(handlers(d).status("not-a-sig")).rejects.toThrow(/bad signature/);
  });
});

describe("wallet-free quote", () => {
  it("returns sizing and summary without a wallet or transaction, and enforces caps", async () => {
    const d = mkDeps();
    const r = await handlers(d).quote("NVDA", 500, 2);
    expect(r.summary).toMatch(/SHORT/);
    expect(r.sizing.marginUsd).toBeCloseTo(250);
    expect(d.phoenix.buildHedgeIxs).not.toHaveBeenCalled();
    await expect(handlers(d).quote("NVDA", 500, 5)).rejects.toThrow(/cap/);
    await expect(handlers(d).quote("DOGE", 500, 2)).rejects.toThrow(/allow-listed/);
  });
});

describe("weekend-passed flag on open hedges", () => {
  it("is true only for hedges opened before the last Monday US open", async () => {
    const d = mkDeps(50, 4, 20);
    d.phoenix.listPositions = async () => [{ ...CLOSED, status: "open", subaccountIndex: 1, openedAt: "2020-01-03T19:00:00Z", closedAt: null }] as never;
    expect((await handlers(d).positions(OWNER)).hedges[0]!.weekendPassed).toBe(true);
    d.phoenix.listPositions = async () => [{ ...CLOSED, status: "open", subaccountIndex: 1, openedAt: new Date().toISOString(), closedAt: null }] as never;
    expect((await handlers(d).positions(OWNER)).hedges[0]!.weekendPassed).toBe(false);
    d.phoenix.listPositions = async () => [];
    expect((await handlers(d).positions(OWNER)).hedges[0]!.weekendPassed).toBe(false);
  });
});

describe("wallet risk and xStock comparison", () => {
  it("risk values real holdings and suggests protecting them; read-only for any address", async () => {
    const r = await handlers(mkDeps(1000, 5)).risk(OWNER);
    expect(r.portfolio!.totalUsd).toBe(1000);
    expect(r.portfolio!.items[0]!.symbol).toBe("NVDA");
    expect(r.portfolio!.hedgeNotionalUsd).toBe(500);
    expect(r.portfolio!.leverage).toBeLessThanOrEqual(2);
  });
  it("risk ignores the DEMO card (no holdings -> no portfolio)", async () => {
    expect((await handlers(mkDeps(1000, 0)).risk(OWNER)).portfolio).toBeNull();
    await expect(handlers(mkDeps()).risk("nope")).rejects.toThrow(/Solana address/);
  });
  it("compare lists every configured xStock with a suggested leverage", async () => {
    const c = (await handlers(mkDeps()).compare()) as { rows: { symbol: string; suggestedLeverage: number }[] };
    expect(c.rows.map((r) => r.symbol)).toEqual(["NVDA"]);
    expect(c.rows[0]!.suggestedLeverage).toBe(3);
    expect(typeof (c.rows[0] as unknown as { fundingPer1k: number }).fundingPer1k).toBe("number");
  });
  it("weekend-stats includes the suggested leverage", async () => {
    const s = await handlers(mkDeps()).weekendStats("NVDA", 8);
    expect(s.suggested).toMatchObject({ leverage: 3, weekends: 0 });
  });
});

describe("unwind picks the tapped hedge", () => {
  it("closes the requested subaccount and refuses one that does not exist", async () => {
    const d = mkDeps();
    const r = await handlers(d).buildUnwind({ owner: OWNER, symbol: "NVDA", subaccountIndex: 1 });
    expect(r.summary).toMatch(/Close \(reduce-only buy\) your 2 NVDA-PERP short/);
    expect(d.phoenix.buildUnwindIxs).toHaveBeenCalledWith(expect.objectContaining({ position: expect.objectContaining({ subaccountIndex: 1 }) }));
    await expect(handlers(mkDeps()).buildUnwind({ owner: OWNER, symbol: "NVDA", subaccountIndex: 2 })).rejects.toThrow(/No open NVDA-PERP short/);
  });
  it("config exposes the next US market break", async () => {
    const { nextMarketBreak } = await import("../src/core.js");
    expect(nextMarketBreak().reopenAt).toBeGreaterThan(Date.now());
  });
});
