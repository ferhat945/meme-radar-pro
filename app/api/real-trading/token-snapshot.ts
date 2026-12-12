import "server-only";

import { PublicKey } from "@solana/web3.js";

const TOKEN_PROGRAM =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

const TOKEN_2022_PROGRAM =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const ZERO = BigInt(0);

type RpcAccount = {
  owner: string;
  executable: boolean;
  lamports: number;
  data: [string, string];
} | null;

type TokenAccount = {
  mint: string;
  owner: string;
  amount: bigint;
  program: string;
  frozen: boolean;
  delegate: string | null;
  closeAuthority: string | null;
  native: boolean;
};

function readOption(
  data: Buffer,
  offset: number
): string | null {
  const option = data.readUInt32LE(offset);

  if (option === 0) {
    return null;
  }

  if (option !== 1) {
    throw new Error("INVALID_TOKEN_OPTION");
  }

  return new PublicKey(
    data.subarray(offset + 4, offset + 36)
  ).toString();
}

export function decodeTokenAccount(
  account: RpcAccount
): TokenAccount | null {
  if (!account) {
    return null;
  }

  if (
    account.owner !== TOKEN_PROGRAM &&
    account.owner !== TOKEN_2022_PROGRAM
  ) {
    return null;
  }

  if (
    account.executable ||
    !Array.isArray(account.data) ||
    account.data[1] !== "base64"
  ) {
    throw new Error("INVALID_TOKEN_ACCOUNT");
  }

  const data = Buffer.from(
    account.data[0],
    "base64"
  );

  // Mint ve multisig hesapları token
  // bakiyesi olarak değerlendirilmez.

  if (
    data.length === 82 ||
    data.length === 355
  ) {
    return null;
  }

  if (data.length < 165) {
    throw new Error(
      "UNSUPPORTED_TOKEN_ACCOUNT_LAYOUT"
    );
  }

  if (
    account.owner === TOKEN_PROGRAM &&
    data.length !== 165
  ) {
    throw new Error(
      "INVALID_SPL_ACCOUNT_LENGTH"
    );
  }

  if (
    account.owner === TOKEN_2022_PROGRAM &&
    data.length > 165 &&
    data[165] !== 2
  ) {
    return null;
  }

  const state = data[108];

  if (state === 0) {
    return null;
  }

  if (state !== 1 && state !== 2) {
    throw new Error("INVALID_TOKEN_STATE");
  }

  const nativeOption =
    data.readUInt32LE(109);

  if (
    nativeOption !== 0 &&
    nativeOption !== 1
  ) {
    throw new Error("INVALID_NATIVE_OPTION");
  }

  return {
    mint: new PublicKey(
      data.subarray(0, 32)
    ).toString(),

    owner: new PublicKey(
      data.subarray(32, 64)
    ).toString(),

    amount: data.readBigUInt64LE(64),

    program: account.owner,

    frozen: state === 2,

    delegate: readOption(data, 72),

    closeAuthority: readOption(data, 129),

    native: nativeOption === 1,
  };
}

export function compareTokenSnapshots(
  input: {
    address: string;
    mint: string;
    accountKeys: string[];
    before: RpcAccount[];
    after: RpcAccount[];
  }
) {
  const reasons: string[] = [];

  let preTokenRaw = ZERO;
  let postTokenRaw = ZERO;

  let inspectedAccounts = 0;

  let preOwnedLamports = ZERO;
  let postOwnedLamports = ZERO;

  let createdAccounts = 0;
  let closedAccounts = 0;

  let nativeAccountChanged = false;
  let extendedAccountPresent = false;

  try {
    const address = new PublicKey(
      input.address
    ).toString();

    const mint = new PublicKey(
      input.mint
    ).toString();

    if (
      address !== input.address ||
      mint !== input.mint
    ) {
      throw new Error("INVALID_PUBLIC_KEY");
    }

    if (
      input.accountKeys.length !==
        input.before.length ||
      input.accountKeys.length !==
        input.after.length
    ) {
      throw new Error(
        "ACCOUNT_SNAPSHOT_LENGTH_MISMATCH"
      );
    }

    if (
      new Set(input.accountKeys).size !==
      input.accountKeys.length
    ) {
      throw new Error(
        "DUPLICATE_ACCOUNT_KEYS"
      );
    }

    for (
      let index = 0;
      index < input.accountKeys.length;
      index++
    ) {
      const before = decodeTokenAccount(
        input.before[index]
      );

      const after = decodeTokenAccount(
        input.after[index]
      );

      const ownedBefore =
        before?.owner === address;

      const ownedAfter =
        after?.owner === address;

      if (!ownedBefore && !ownedAfter) {
        continue;
      }

      inspectedAccounts++;

      const preAccount = input.before[index];
      const postAccount = input.after[index];

      if (ownedBefore) {
        if (
          !preAccount ||
          !Number.isSafeInteger(preAccount.lamports) ||
          preAccount.lamports < 0
        ) {
          throw new Error("INVALID_PRE_TOKEN_LAMPORTS");
        }

        preOwnedLamports += BigInt(
          preAccount.lamports
        );

        if (
          before.program === TOKEN_2022_PROGRAM &&
          Buffer.from(preAccount.data[0], "base64").length > 165
        ) {
          extendedAccountPresent = true;
        }
      }

      if (ownedAfter) {
        if (
          !postAccount ||
          !Number.isSafeInteger(postAccount.lamports) ||
          postAccount.lamports < 0
        ) {
          throw new Error("INVALID_POST_TOKEN_LAMPORTS");
        }

        postOwnedLamports += BigInt(
          postAccount.lamports
        );

        if (
          after.program === TOKEN_2022_PROGRAM &&
          Buffer.from(postAccount.data[0], "base64").length > 165
        ) {
          extendedAccountPresent = true;
        }
      }

      if (!preAccount && ownedAfter) {
        createdAccounts++;
      }

      if (ownedBefore && !postAccount) {
        closedAccounts++;
      }

      if (
        (ownedBefore && before.native) ||
        (ownedAfter && after.native)
      ) {
        nativeAccountChanged = true;
      }

      if (
        before &&
        after &&
        (
          before.owner !== after.owner ||
          before.mint !== after.mint ||
          before.program !== after.program
        )
      ) {
        reasons.push(
          "TOKEN_ACCOUNT_IDENTITY_CHANGED"
        );
      }

      if (
        ownedAfter &&
        (
          after.delegate !== null ||
          (
            after.closeAuthority !== null &&
            after.closeAuthority !== address
          )
        )
      ) {
        reasons.push(
          "UNEXPECTED_TOKEN_AUTHORITY"
        );
      }

      if (
        ownedBefore &&
        ownedAfter &&
        (
          before.delegate !== after.delegate ||
          before.closeAuthority !==
            after.closeAuthority
        )
      ) {
        reasons.push(
          "TOKEN_AUTHORITY_CHANGED"
        );
      }

      if (
        (ownedBefore && before.frozen) ||
        (ownedAfter && after.frozen)
      ) {
        reasons.push(
          "FROZEN_TOKEN_ACCOUNT"
        );
      }

      const beforeAmount =
        ownedBefore
          ? before.amount
          : ZERO;

      const afterAmount =
        ownedAfter
          ? after.amount
          : ZERO;

      const accountMint =
        before?.mint ?? after?.mint;

      if (accountMint === mint) {
        preTokenRaw += beforeAmount;

        postTokenRaw += afterAmount;

      } else if (
        beforeAmount !== afterAmount
      ) {
        reasons.push(
          "UNEXPECTED_OTHER_TOKEN_CHANGE"
        );
      }
    }

    if (inspectedAccounts === 0) {
      reasons.push(
        "NO_WALLET_TOKEN_ACCOUNTS_FOUND"
      );
    }

  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "TOKEN_SNAPSHOT_FAILED"
    );
  }

  return {
    passed: reasons.length === 0,

    reasons: [...new Set(reasons)],

    preTokenRaw:
      preTokenRaw.toString(),

    postTokenRaw:
      postTokenRaw.toString(),

    tokenDeltaRaw: (
      postTokenRaw - preTokenRaw
    ).toString(),

    inspectedAccounts,

    preOwnedTokenLamports:
      preOwnedLamports.toString(),

    postOwnedTokenLamports:
      postOwnedLamports.toString(),

    ownedTokenLamportDelta: (
      postOwnedLamports - preOwnedLamports
    ).toString(),

    createdAccounts,
    closedAccounts,
    nativeAccountChanged,
    extendedAccountPresent,

    rentAccountingObserved:
      reasons.length === 0,

    grossSwapOutputVerified: false,

    version: "3.0.4",
  };
}