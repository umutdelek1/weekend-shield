/** Unsigned v0 transaction building with @solana/kit (pattern from phoenix-tg-bot/src/tx.ts). */
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createSolanaRpc,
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
export type Rpc = ReturnType<typeof createSolanaRpc>;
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
    throw new Error(`Transaction is ${size} bytes (> ${MAX_TX_BYTES}). TODO(live): split into two transactions.`);
  }
  const { value: lifetime } = await rpc.getLatestBlockhash().send();
  return { tx: getBase64EncodedWireTransaction(compileIxs(ixs, feePayer, lifetime)), size };
};
