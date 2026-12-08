import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface XStockEntry {
  mint: string;
  xstock: string;
  phoenix: string;
  name: string;
}

export interface Config {
  /** Primary RPC (also given to the Phoenix SDK). */
  rpcUrl: string;
  /** Primary + fallbacks, tried in order on rate limits / network errors. */
  rpcUrls: string[];
  phoenixApiUrl: string;
  port: number;
  maxNotionalUsd: number;
  maxLeverage: number;
  allowedSymbols: string[];
  publicBaseUrl: string;
  slippageBps: number;
  traderPdaIndex: number;
  jupApiKey: string;
  demoMode: boolean;
  xstocks: XStockEntry[];
}

/** Minimal .env loader (no dependency). Existing process env wins. */
export const loadDotEnv = (path = join(ROOT, ".env")): void => {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]!] !== undefined) continue;
    process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
};

const numEnv = (env: NodeJS.ProcessEnv, k: string, d: number): number => {
  const v = env[k];
  if (v === undefined || v === "") return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${k} must be a number`);
  return n;
};

export const loadXStocks = (path = join(ROOT, "config", "xstocks.json")): XStockEntry[] =>
  (JSON.parse(readFileSync(path, "utf8")) as { tokens: XStockEntry[] }).tokens;

/** RPC_URL first (a private one, e.g. Helius, is best), then RPC_FALLBACKS, then free public endpoints. */
// Verified live Dec 8 2026: publicnode and mainnet-beta answer from Vercel; drpc requires a paid plan for Solana.
const PUBLIC_RPCS = ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"];
const rpcUrlsFrom = (env: NodeJS.ProcessEnv): string[] =>
  [...new Set([env.RPC_URL, ...(env.RPC_FALLBACKS ?? "").split(","), ...PUBLIC_RPCS].map((x) => (x ?? "").trim()).filter(Boolean))];

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => ({
  rpcUrl: rpcUrlsFrom(env)[0]!,
  rpcUrls: rpcUrlsFrom(env),
  phoenixApiUrl: env.PHOENIX_API_URL || "https://perp-api.phoenix.trade",
  port: numEnv(env, "PORT", 8787),
  maxNotionalUsd: numEnv(env, "MAX_NOTIONAL_USD", 2000),
  // Hard ceiling of 3x regardless of env.
  maxLeverage: Math.min(3, numEnv(env, "MAX_LEVERAGE", 3)),
  allowedSymbols: (env.ALLOWED_SYMBOLS || "NVDA,TSLA,AAPL,SPY,QQQ,GOOGL")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean),
  publicBaseUrl: env.PUBLIC_BASE_URL || "",
  slippageBps: numEnv(env, "SLIPPAGE_BPS", 100),
  traderPdaIndex: numEnv(env, "TRADER_PDA_INDEX", 0),
  jupApiKey: env.JUP_API_KEY || "",
  demoMode: (env.DEMO_MODE ?? "1") !== "0",
  xstocks: loadXStocks(),
});
