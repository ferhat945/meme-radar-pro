
import "server-only";
import { PublicKey } from "@solana/web3.js";

const PROGRAMS = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
]);

type Entry = {
  accountIndex: number;
  mint: string;
  owner: string;
  programId: string;
  uiTokenAmount: {
    amount: string;
    decimals: number;
  };
};

type Input = {
  address: string;
  mint: string;
  accountKeys: string[];
  pre: unknown;
  post: unknown;
  rawPre: string;
  rawPost: string;
};

export function verifyAtomicTokens(input: Input) {
  const reasons: string[] = [];

  let pre = BigInt(0);
  let post = BigInt(0);

  try {
    const read = (value: unknown) => {
      if (!Array.isArray(value)) {
        throw new Error("ATOMIC_TOKEN_BALANCES_MISSING");
      }

      const entries = new Map<number, Entry>();

      for (const entry of value as Entry[]) {
        if (
          !entry ||
          !Number.isSafeInteger(entry.accountIndex) ||
          entry.accountIndex < 0 ||
          entry.accountIndex >= input.accountKeys.length ||
          entries.has(entry.accountIndex) ||
          typeof entry.owner !== "string" ||
          typeof entry.mint !== "string" ||
          !PROGRAMS.has(entry.programId) ||
          typeof entry.uiTokenAmount?.amount !== "string" ||
          !/^[0-9]{1,20}$/.test(entry.uiTokenAmount.amount) ||
          BigInt(entry.uiTokenAmount.amount) >
            BigInt("18446744073709551615") ||
          !Number.isInteger(entry.uiTokenAmount.decimals) ||
          entry.uiTokenAmount.decimals < 0 ||
          entry.uiTokenAmount.decimals > 255
        ) {
          throw new Error("INVALID_ATOMIC_TOKEN_ENTRY");
        }

        if (
          new PublicKey(entry.owner).toString() !== entry.owner ||
          new PublicKey(entry.mint).toString() !== entry.mint
        ) {
          throw new Error("INVALID_ATOMIC_TOKEN_IDENTITY");
        }

        entries.set(entry.accountIndex, entry);
      }

      return entries;
    };

    const before = read(input.pre);
    const after = read(input.post);

    const indexes = new Set([
      ...before.keys(),
      ...after.keys()
    ]);

    let inspected = 0;

    for (const index of indexes) {
      const a = before.get(index);
      const b = after.get(index);

      const ownedBefore = a?.owner === input.address;
      const ownedAfter = b?.owner === input.address;

      if (!ownedBefore && !ownedAfter) {
        continue;
      }

      inspected++;

      if (
        a && b &&
        (
          a.owner !== b.owner ||
          a.mint !== b.mint ||
          a.programId !== b.programId ||
          a.uiTokenAmount.decimals !== b.uiTokenAmount.decimals
        )
      ) {
        reasons.push("ATOMIC_TOKEN_IDENTITY_CHANGED");
      }

      const x = ownedBefore && a
        ? BigInt(a.uiTokenAmount.amount)
        : BigInt(0);

      const y = ownedAfter && b
        ? BigInt(b.uiTokenAmount.amount)
        : BigInt(0);

      const mint = a?.mint ?? b?.mint;

      if (mint === input.mint) {
        pre += x;
        post += y;
      } else if (x !== y) {
        reasons.push("ATOMIC_OTHER_TOKEN_CHANGED");
      }
    }

    if (inspected === 0) {
      reasons.push("ATOMIC_WALLET_TOKENS_MISSING");
    }

    if (
      pre.toString() !== input.rawPre ||
      post.toString() !== input.rawPost
    ) {
      reasons.push("ATOMIC_RAW_TOKEN_MISMATCH");
    }
  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "ATOMIC_TOKEN_CHECK_FAILED"
    );
  }

  return {
    passed: reasons.length === 0,
    reasons: [...new Set(reasons)],
    preTokenRaw: pre.toString(),
    postTokenRaw: post.toString(),
    tokenDeltaRaw: (post - pre).toString(),
    version: "1.0.0"
  };
}
