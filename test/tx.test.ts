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
  it("falls back when a public RPC blocks the method, and retries the list once after a pause", async () => {
    const { rpcCall } = await import("../src/solana.js");
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      if (url.includes("a.test")) return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "Request blocked" } });
      if (url.includes("b.test") && calls.length < 3) return new Response("forbidden", { status: 403 });
      return Response.json({ jsonrpc: "2.0", id: 1, result: 7 });
    }) as unknown as typeof fetch;
    expect(await rpcCall<number>(["https://a.test", "https://b.test"], "getTokenAccountsByOwner", [], f)).toBe(7);
    expect(calls).toEqual(["https://a.test", "https://b.test", "https://a.test", "https://b.test"]);
  });
  it("orders RPC_URL, RPC_FALLBACKS, then public endpoints without duplicates", async () => {
    const { loadConfig } = await import("../src/config.js");
    const c = loadConfig({ RPC_URL: "https://my.rpc", RPC_FALLBACKS: "https://two.rpc, https://solana-rpc.publicnode.com" } as NodeJS.ProcessEnv);
    expect(c.rpcUrl).toBe("https://my.rpc");
    expect(c.rpcUrls.slice(0, 3)).toEqual(["https://my.rpc", "https://two.rpc", "https://solana-rpc.publicnode.com"]);
    expect(new Set(c.rpcUrls).size).toBe(c.rpcUrls.length);
  });
});

describe("Phoenix 429 retry", () => {
  it("retries rate-limited calls and rethrows other errors immediately", async () => {
    const { withRetry } = await import("../src/phoenix.js");
    let n = 0;
    expect(await withRetry(async () => { if (++n < 3) throw new Error('HTTP 429 {"error":"rate_limited"}'); return "ok"; }, 3, 1)).toBe("ok");
    expect(n).toBe(3);
    let m = 0;
    await expect(withRetry(async () => { m++; throw new Error("HTTP 400 bad"); }, 3, 1)).rejects.toThrow(/400/);
    expect(m).toBe(1);
  });
});
