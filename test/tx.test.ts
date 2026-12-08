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

describe("RPC fallback", () => {
  it("skips a rate-limited RPC and uses the next one; real RPC errors are not retried", async () => {
    const { rpcCall } = await import("../src/solana.js");
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      if (url.includes("a.test")) return new Response("busy", { status: 429 });
      if (url.includes("b.test")) return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "Too many requests" } });
      return Response.json({ jsonrpc: "2.0", id: 1, result: 42 });
    }) as unknown as typeof fetch;
    expect(await rpcCall<number>("https://a.test, https://b.test,https://c.test", "getSlot", [], f)).toBe(42);
    expect(calls).toEqual(["https://a.test", "https://b.test", "https://c.test"]);
    const bad = (async () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid params" } })) as unknown as typeof fetch;
    await expect(rpcCall(["https://x.test", "https://y.test"], "getSlot", [], bad)).rejects.toThrow(/Invalid params/);
  });
  it("orders RPC_URL, RPC_FALLBACKS, then public endpoints without duplicates", async () => {
    const { loadConfig } = await import("../src/config.js");
    const c = loadConfig({ RPC_URL: "https://my.rpc", RPC_FALLBACKS: "https://two.rpc, https://solana.drpc.org" } as NodeJS.ProcessEnv);
    expect(c.rpcUrl).toBe("https://my.rpc");
    expect(c.rpcUrls.slice(0, 3)).toEqual(["https://my.rpc", "https://two.rpc", "https://solana.drpc.org"]);
    expect(new Set(c.rpcUrls).size).toBe(c.rpcUrls.length);
  });
});
