/** Unsigned v0 transaction building with @solana/kit (pattern from phoenix-tg-bot/src/tx.ts). */
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
} from "@solana/kit";

export type Ix = { programAddress: Address; accounts?: readonly unknown[]; data?: unknown };

export const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111" as Address;
export const isComputeBudgetIx = (ix: Ix): boolean => ix.programAddress === COMPUTE_BUDGET_PROGRAM;

/**
 * SetComputeUnitLimit (+ optional SetComputeUnitPrice). Verified live Dec 8 2026: a Phoenix market order needs
 * ~0.75M CU, so a transaction without a limit fails at the 200k default ("exceeded CUs meter").
 */
export const computeBudgetIxs = (units = 1_000_000, microLamportsPerCu = 20_000): Ix[] => {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, units, true);
  const out: Ix[] = [{ programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: limit }];
  if (microLamportsPerCu > 0) {
    const price = new Uint8Array(9);
    price[0] = 3;
    new DataView(price.buffer).setBigUint64(1, BigInt(microLamportsPerCu), true);
    out.push({ programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: price });
  }
  return out;
};
/** Only getLatestBlockhash is used (src/solana.ts blockhashRpc gives one with RPC fallback). */
export interface Rpc {
  getLatestBlockhash: () => { send: () => Promise<{ value: { blockhash: string; lastValidBlockHeight: bigint } }> };
}
export const MAX_TX_BYTES = 1232;

interface Lifetime {
  blockhash: Blockhash;
  lastValidBlockHeight: bigint;
}

export const compileIxs = (ixs: Ix[], feePayer: Address, lifetime: Lifetime) =>
  compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(feePayer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      // SDK instructions are structurally kit instructions; branded generics differ.
      (m) => appendTransactionMessageInstructions(ixs as any, m)
    )
  );

export const txSize = (ixs: Ix[], feePayer: Address): number =>
  getTransactionEncoder().encode(
    compileIxs(ixs, feePayer, { blockhash: "11111111111111111111111111111111" as Blockhash, lastValidBlockHeight: 0n })
  ).length;

/** Unsigned v0 transaction (base64 wire format, empty signature slots) with the user as fee payer. */
export const buildUnsignedTx = async (rpc: Rpc, ixs: Ix[], feePayer: Address): Promise<{ tx: string; size: number }> => {
  const size = txSize(ixs, feePayer);
  if (size > MAX_TX_BYTES) {
    throw new Error(`Transaction is ${size} bytes (> ${MAX_TX_BYTES}): Solana's limit. Split it into two transactions.`);
  }
  const { value: lifetime } = await rpc.getLatestBlockhash().send();
  return { tx: getBase64EncodedWireTransaction(compileIxs(ixs, feePayer, lifetime as Lifetime)), size };
};
