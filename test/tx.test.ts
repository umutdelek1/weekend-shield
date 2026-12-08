import { describe, expect, it } from "vitest";
import { address } from "@solana/kit";
import { computeBudgetIxs, isComputeBudgetIx, txSize } from "../src/tx.js";

describe("compute budget (Phoenix orders need ~0.75M CU)", () => {
  it("encodes SetComputeUnitLimit / SetComputeUnitPrice and compiles", () => {
    const ixs = computeBudgetIxs(1_200_000, 20_000);
    expect(ixs).toHaveLength(2);
    expect(ixs.every(isComputeBudgetIx)).toBe(true);
    const limit = ixs[0]!.data as Uint8Array;
    expect(limit[0]).toBe(2);
    expect(new DataView(limit.buffer).getUint32(1, true)).toBe(1_200_000);
    const price = ixs[1]!.data as Uint8Array;
    expect(price[0]).toBe(3);
    expect(new DataView(price.buffer).getBigUint64(1, true)).toBe(20_000n);
    expect(txSize(ixs, address("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"))).toBeLessThan(250);
  });
});
