/** Read-only chain/price lookups via plain JSON-RPC and HTTP (no keys held, nothing signed). */
import type { TokenBalance } from "./core.js";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

type Fetch = typeof fetch;

export const rpcCall = async <T>(rpcUrl: string, method: string, params: unknown[], f: Fetch = fetch): Promise<T> => {
  const res = await f(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = (await res.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
  return j.result as T;
};

interface ParsedAccounts {
  value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmount: number | null; uiAmountString?: string } } } } } }[];
}

/** SPL Token + Token-2022 balances of an owner (xStocks are Token-2022). */
export const getTokenBalances = async (rpcUrl: string, owner: string, f: Fetch = fetch): Promise<TokenBalance[]> => {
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

/** Relays an already-signed transaction. The server never signs. */
export const sendRawTx = (rpcUrl: string, signedTxBase64: string, f: Fetch = fetch): Promise<string> =>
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
