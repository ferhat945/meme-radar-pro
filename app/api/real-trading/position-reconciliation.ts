import "server-only";

import { PublicKey } from "@solana/web3.js";

type RecordedPosition = {
  mint: string;
  decimals: number;
  rawBalance: string;
  knownCostSol: string;
  costBasisKnown: boolean;
  open: boolean;
};

type WalletHolding = {
  mint: string;
  decimals: number;
  rawAmount: string;
  frozen: boolean;
};

const ZERO = BigInt(0);

const SOL_MINT =
  "So11111111111111111111111111111111111111112";

function parseAmount(value: string): bigint {
  if (
    typeof value !== "string" ||
    !/^\d{1,40}$/.test(value)
  ) {
    throw new Error("INVALID_TOKEN_AMOUNT");
  }

  return BigInt(value);
}

function validateMint(mint: string) {
  if (
    new PublicKey(mint).toString() !== mint
  ) {
    throw new Error("INVALID_TOKEN_MINT");
  }
}

function validateDecimals(decimals: number) {
  if (
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 255
  ) {
    throw new Error("INVALID_TOKEN_DECIMALS");
  }
}

export function reconcilePositions(
  positions: RecordedPosition[],
  holdings: WalletHolding[],
  holdingsComplete: boolean
) {
  if (!holdingsComplete) {
    throw new Error("WALLET_HOLDINGS_INCOMPLETE");
  }

  const recorded = new Map<
    string,
    RecordedPosition
  >();

  const wallet = new Map<
    string,
    WalletHolding
  >();

  for (const position of positions) {
    validateMint(position.mint);
    validateDecimals(position.decimals);
    parseAmount(position.rawBalance);

    if (recorded.has(position.mint)) {
      throw new Error("DUPLICATE_POSITION");
    }

    recorded.set(position.mint, position);
  }

  for (const holding of holdings) {
    validateMint(holding.mint);
    validateDecimals(holding.decimals);
    parseAmount(holding.rawAmount);

    if (holding.mint === SOL_MINT) {
      continue;
    }

    if (wallet.has(holding.mint)) {
      throw new Error("DUPLICATE_WALLET_HOLDING");
    }

    wallet.set(holding.mint, holding);
  }

  const mints = new Set([
    ...recorded.keys(),
    ...wallet.keys(),
  ]);

  let matchedCount = 0;
  let mismatchCount = 0;
  let externalCount = 0;
  let frozenCount = 0;

  const reconciled = [];

  for (const mint of mints) {
    const position = recorded.get(mint);
    const holding = wallet.get(mint);

    const recordedRaw = parseAmount(
      position?.rawBalance ?? "0"
    );

    const walletRaw = parseAmount(
      holding?.rawAmount ?? "0"
    );

    if (
      recordedRaw === ZERO &&
      walletRaw === ZERO
    ) {
      continue;
    }

    const decimalsMatch =
      !position ||
      !holding ||
      position.decimals === holding.decimals;

    const balanceMatches =
      recordedRaw === walletRaw &&
      decimalsMatch;

    const frozen =
      holding?.frozen === true;

    let status:
      | "MATCHED"
      | "BALANCE_MISMATCH"
      | "EXTERNAL_HOLDING"
      | "FROZEN"
      | "DECIMALS_MISMATCH";

    if (frozen) {
      status = "FROZEN";
      frozenCount++;

    } else if (!decimalsMatch) {
      status = "DECIMALS_MISMATCH";
      mismatchCount++;

    } else if (
      recordedRaw === ZERO &&
      walletRaw > ZERO
    ) {
      status = "EXTERNAL_HOLDING";
      externalCount++;

    } else if (!balanceMatches) {
      status = "BALANCE_MISMATCH";
      mismatchCount++;

    } else {
      status = "MATCHED";
      matchedCount++;
    }

    const recordedCostAvailable =
      status === "MATCHED" &&
      position?.costBasisKnown === true;

    reconciled.push({
      mint,

      decimals:
        holding?.decimals ??
        position?.decimals ??
        null,

      recordedRaw:
        recordedRaw.toString(),

      walletRaw:
        walletRaw.toString(),

      differenceRaw:
        (walletRaw - recordedRaw).toString(),

      status,
      frozen,
      balanceMatches,

      recordedCostSol:
        recordedCostAvailable
          ? position.knownCostSol
          : null,

      recordedCostAvailable,

      costBasisFullyVerified: false,

      currentWalletBalanceVerified: true,

      externalTransfersVerified: false,

      marketValueSol: null,

      unrealizedPnlSol: null,

      sellabilityVerified: false,

      open: walletRaw > ZERO,
    });
  }

  return {
    success: true,

    version: "3.0.9",

    matchedCount,
    mismatchCount,
    externalCount,
    frozenCount,

    positionCount: reconciled.length,

    openPositionCount:
      reconciled.filter(
        (position) => position.open
      ).length,

    allBalancesMatch:
      reconciled.every(
        (position) => position.balanceMatches
      ),

    holdingsComplete: true,

    externalTransfersVerified: false,

    portfolioValueVerified: false,

    positions: reconciled,

    checkedAt: Date.now(),

    heliusRpcRequests: 0,
  };
}