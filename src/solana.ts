/** Read-only chain/price lookups via plain JSON-RPC and HTTP (no keys held, nothing signed). */
import type { TokenBalance } from "./core.js";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

type Fetch = typeof fetch;

/** One URL, a comma-separated list, or an array. */
export type RpcUrls = string | readonly string[];
export const rpcList = (u: RpcUrls): string[] =>
  (typeof u === "string" ? u.split(",") : [...u]).map((x) => x.trim()).filter(Boolean);

// "blocked"/403/401/api-key: a public endpoint refusing this method or this IP (verified live Dec 8: publicnode answers
// getTokenAccountsByOwner from Vercel with "Request blocked"), so the next endpoint is tried.
const RETRYABLE = /rate limit|too many|429|timeout|timed out|fetch failed|ECONN|ENOTFOUND|socket|503|502|504|blocked|forbidden|403|401|unauthori[sz]ed|api key|not allowed/i;

/**
 * JSON-RPC with fallback: on a network error, HTTP 401/403/429/5xx, a rate-limit or a "blocked" error, the next URL is
 * tried; if every URL failed that way, the list is tried once more after a short pause (public RPCs rate-limit in bursts).
 * Verified live Dec 8 2026: api.mainnet-beta.solana.com returns 429 to shared serverless IPs.
 * Real RPC errors (bad params, blockhash not found, …) are thrown as-is.
 */
export const rpcCall = async <T>(urls: RpcUrls, method: string, params: unknown[], f: Fetch = fetch): Promise<T> => {
  const list = rpcList(urls);
  let last: unknown = new Error("no RPC URL configured");
  for (let pass = 0; pass < 2; pass++) {
  if (pass) await new Promise((r) => setTimeout(r, 700));
  for (const url of list) {
    try {
      const res = await f(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 || res.status === 401 || res.status === 403 || res.status >= 500) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      const j = (await res.json()) as { result?: T; error?: { code?: number; message: string } };
      if (j.error) {
        const e = new Error(`RPC ${method}: ${j.error.message}`);
        if (j.error.code === -32429 || j.error.code === -32005 || RETRYABLE.test(j.error.message)) throw Object.assign(e, { retry: true });
        throw Object.assign(e, { retry: false });
      }
      return j.result as T;
    } catch (e) {
      last = e;
      const retry = (e as { retry?: boolean }).retry ?? RETRYABLE.test(String((e as Error)?.message ?? e));
      if (!retry) throw e;
    }
  }
  }
  throw last;
};

/** Minimal blockhash source for buildUnsignedTx, with the same fallback. */
export const blockhashRpc = (urls: RpcUrls, f: Fetch = fetch) => ({
  getLatestBlockhash: () => ({
    send: async () => {
      const r = await rpcCall<{ value: { blockhash: string; lastValidBlockHeight: number } }>(urls, "getLatestBlockhash", [{ commitment: "confirmed" }], f);
      return { value: { blockhash: r.value.blockhash, lastValidBlockHeight: BigInt(r.value.lastValidBlockHeight) } };
    },
  }),
});

interface ParsedAccounts {
  value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmount: number | null; uiAmountString?: string } } } } } }[];
}

/** SPL Token + Token-2022 balances of an owner (xStocks are Token-2022). */
export const getTokenBalances = async (rpcUrl: RpcUrls, owner: string, f: Fetch = fetch): Promise<TokenBalance[]> => {
  const out: TokenBalance[] = [];
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const r = await rpcCall<ParsedAccounts>(rpcUrl, "getTokenAccountsByOwner", [owner, { programId }, { encoding: "jsonParsed" }], f);
    for (const a of r.value) {
      const info = a.account.data.parsed.info;
      out.push({ mint: info.mint, uiAmount: Number(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount ?? 0), programId });
    }
  }
  return out;
};

/** Landing status of a sent transaction: null until an RPC has seen it. */
export const txStatus = async (rpcUrl: RpcUrls, signature: string, f: Fetch = fetch): Promise<{ confirmation: string | null; err: unknown }> => {
  const r = await rpcCall<{ value: ({ confirmationStatus?: string; err: unknown } | null)[] }>(rpcUrl, "getSignatureStatuses", [[signature], { searchTransactionHistory: false }], f);
  const v = r.value?.[0];
  return { confirmation: v?.confirmationStatus ?? null, err: v?.err ?? null };
};

/** Relays an already-signed transaction. The server never signs. */
export const sendRawTx = (rpcUrl: RpcUrls, signedTxBase64: string, f: Fetch = fetch): Promise<string> =>
  rpcCall<string>(rpcUrl, "sendTransaction", [signedTxBase64, { encoding: "base64", skipPreflight: false, maxRetries: 3 }], f);

/** Jupiter Price API v3. Returns null on any failure (price is informational only). */
export const jupiterPrice = async (mint: string, apiKey = "", f: Fetch = fetch): Promise<number | null> => {
  try {
    const res = await f(`https://api.jup.ag/price/v3?ids=${encodeURIComponent(mint)}`, {
      headers: apiKey ? { "x-api-key": apiKey } : {},
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as Record<string, { usdPrice?: number } | undefined>;
    const p = Number(j[mint]?.usdPrice);
    return Number.isFinite(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
};
