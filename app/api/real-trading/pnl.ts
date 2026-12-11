
import "server-only";

const ZERO = BigInt(0);
const LAMPORTS = BigInt(1000000000);

export type Settlement = {
  orderId: string;
  address: string;
  mint: string;
  side: "buy" | "sell";
  signature: string;
  slot: number;
  transactionIndex: number;
  finalized: boolean;
  chainSuccess: boolean;
  balanceChangesVerified: boolean;
  warnings: string[];

  sol: {
    deltaLamports: string;
    walletFeeLamports: string;
  };

  token: {
    decimals: number | null;
    beforeRaw: string;
    afterRaw: string;
    deltaRaw: string;
  };
};

type Lot = {
  rawAmount: bigint;
  costLamports: bigint | null;
};

type Position = {
  mint: string;
  decimals: number;
  lots: Lot[];
  realizedLamports: bigint;
  unknownSales: number;
  buys: number;
  sells: number;
  lastBalance: bigint;
};

function parseRaw(value: string): bigint {
  if (
    typeof value !== "string" ||
    !/^-?\d{1,40}$/.test(value)
  ) {
    throw new Error("INVALID_RAW_AMOUNT");
  }

  return BigInt(value);
}

function formatRaw(
  value: bigint,
  decimals: number
): string {
  const negative = value < ZERO;

  const absolute =
    negative ? -value : value;

  if (decimals === 0) {
    return (
      (negative ? "-" : "") +
      absolute.toString()
    );
  }

  const padded = absolute
    .toString()
    .padStart(decimals + 1, "0");

  const whole = padded.slice(
    0,
    -decimals
  );

  const fraction = padded
    .slice(-decimals)
    .replace(/0+$/, "");

  return (
    (negative ? "-" : "") +
    whole +
    (fraction ? "." + fraction : "")
  );
}

function formatSol(value: bigint) {
  return formatRaw(value, 9);
}

function sumLots(lots: Lot[]) {
  return lots.reduce(
    (total, lot) =>
      total + lot.rawAmount,
    ZERO
  );
}

function invalidateCostBasis(
  position: Position,
  balance: bigint
) {
  position.lots =
    balance > ZERO
      ? [
          {
            rawAmount: balance,
            costLamports: null,
          },
        ]
      : [];

  position.lastBalance = balance;
}

function consumeLots(
  position: Position,
  amount: bigint
) {
  let remaining = amount;
  let knownCost = ZERO;
  let unknownAmount = ZERO;

  while (
    remaining > ZERO &&
    position.lots.length > 0
  ) {
    const lot = position.lots[0];

    const consumed =
      remaining < lot.rawAmount
        ? remaining
        : lot.rawAmount;

    if (lot.costLamports === null) {
      unknownAmount += consumed;

    } else {
      const allocatedCost =
        consumed === lot.rawAmount
          ? lot.costLamports
          : (
              lot.costLamports *
              consumed
            ) / lot.rawAmount;

      knownCost += allocatedCost;

      lot.costLamports -=
        allocatedCost;
    }

    lot.rawAmount -= consumed;

    remaining -= consumed;

    if (lot.rawAmount === ZERO) {
      position.lots.shift();
    }
  }

  unknownAmount += remaining;

  return {
    knownCost,
    unknownAmount,
    complete: unknownAmount === ZERO,
  };
}

export function calculateRealPnl(
  settlements: Settlement[],
  address: string
) {
  const positions =
    new Map<string, Position>();

  const signatures =
    new Set<string>();

  const warnings: string[] = [];

  const trades: {
    orderId: string;
    mint: string;
    side: "buy" | "sell";
    signature: string;
    slot: number;
    tokenAmountRaw: string;
    walletCashFlowSol: string;
    costBasisSol: string | null;
    realizedCashFlowPnlSol: string | null;
    costBasisKnown: boolean;
  }[] = [];

  let totalKnownRealized = ZERO;

  let totalNetworkFees = ZERO;

  let failedTransactionFees = ZERO;

  let verifiedCount = 0;

  let skippedCount = 0;

  let unknownSaleCount = 0;

  const records = [...settlements]
    .filter(
      (item) => item.address === address
    )
    .sort(
      (a, b) =>
        a.slot - b.slot ||
        a.transactionIndex -
          b.transactionIndex
    );

  const orderCounts =
    new Map<string, number>();

  const signatureCounts =
    new Map<string, number>();

  for (const record of records) {
    const key =
      `${record.slot}:${record.transactionIndex}`;

    orderCounts.set(
      key,
      (orderCounts.get(key) ?? 0) + 1
    );

    signatureCounts.set(
      record.signature,
      (signatureCounts.get(record.signature) ?? 0) + 1
    );
  }

  for (const record of records) {
    try {
      if (
        !record.finalized ||
        !record.balanceChangesVerified ||
        !Number.isSafeInteger(record.slot) ||
        record.slot < 0 ||
        !Number.isSafeInteger(
          record.transactionIndex
        ) ||
        record.transactionIndex < 0 ||
        !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/
          .test(record.signature) ||
        signatures.has(record.signature) ||
        signatureCounts.get(record.signature) !== 1 ||
        orderCounts.get(
          `${record.slot}:${record.transactionIndex}`
        ) !== 1
      ) {
        throw new Error(
          "UNVERIFIED_OR_DUPLICATE_SETTLEMENT"
        );
      }

      const fee = parseRaw(
        record.sol.walletFeeLamports
      );

      const solDelta = parseRaw(
        record.sol.deltaLamports
      );

      if (fee < ZERO) {
        throw new Error("INVALID_FEE");
      }

      if (!record.chainSuccess) {
        signatures.add(record.signature);

        totalNetworkFees += fee;

        failedTransactionFees += fee;

        verifiedCount++;

        continue;
      }

      const decimals =
        record.token.decimals;

      if (
        decimals === null ||
        !Number.isInteger(decimals) ||
        decimals < 0 ||
        decimals > 255
      ) {
        throw new Error(
          "INVALID_TOKEN_DECIMALS"
        );
      }

      const before = parseRaw(
        record.token.beforeRaw
      );

      const after = parseRaw(
        record.token.afterRaw
      );

      const delta = parseRaw(
        record.token.deltaRaw
      );

      if (
        before < ZERO ||
        after < ZERO ||
        after - before !== delta
      ) {
        throw new Error(
          "TOKEN_BALANCE_MISMATCH"
        );
      }

      if (
        record.side !== "buy" &&
        record.side !== "sell"
      ) {
        throw new Error("INVALID_SIDE");
      }

      if (
        (
          record.side === "buy" &&
          (delta <= ZERO || solDelta >= ZERO)
        ) ||
        (
          record.side === "sell" &&
          delta >= ZERO
        )
      ) {
        throw new Error(
          "UNEXPECTED_TRADE_BALANCE"
        );
      }

      let position = positions.get(
        record.mint
      );

      if (!position) {
        position = {
          mint: record.mint,
          decimals,
          lots: [],
          realizedLamports: ZERO,
          unknownSales: 0,
          buys: 0,
          sells: 0,
          lastBalance: ZERO,
        };

        positions.set(
          record.mint,
          position
        );
      }

      if (
        position.decimals !== decimals
      ) {
        throw new Error(
          "TOKEN_DECIMALS_MISMATCH"
        );
      }

      if (
        sumLots(position.lots) !== before
      ) {
        invalidateCostBasis(
          position,
          before
        );

        warnings.push(
          "UNKNOWN_COST_BASIS:" +
          record.mint
        );
      }

      const hasWarnings =
        !Array.isArray(record.warnings) ||
        record.warnings.length > 0;

      signatures.add(record.signature);

      totalNetworkFees += fee;

      verifiedCount++;

      if (record.side === "buy") {
        const cost = -solDelta;

        position.lots.push({
          rawAmount: delta,
          costLamports:
            hasWarnings ? null : cost,
        });

        position.buys++;

        trades.push({
          orderId: record.orderId,
          mint: record.mint,
          side: "buy",
          signature: record.signature,
          slot: record.slot,
          tokenAmountRaw: delta.toString(),
          walletCashFlowSol:
            formatSol(solDelta),
          costBasisSol:
            hasWarnings
              ? null
              : formatSol(cost),
          realizedCashFlowPnlSol: null,
          costBasisKnown: !hasWarnings,
        });

      } else {
        const soldAmount = -delta;

        const consumed = consumeLots(
          position,
          soldAmount
        );

        const known =
          consumed.complete &&
          !hasWarnings;

        let realized: bigint | null = null;

        if (known) {
          realized =
            solDelta -
            consumed.knownCost;

          position.realizedLamports +=
            realized;

          totalKnownRealized += realized;

        } else {
          position.unknownSales++;

          unknownSaleCount++;
        }

        position.sells++;

        trades.push({
          orderId: record.orderId,
          mint: record.mint,
          side: "sell",
          signature: record.signature,
          slot: record.slot,
          tokenAmountRaw:
            soldAmount.toString(),
          walletCashFlowSol:
            formatSol(solDelta),
          costBasisSol:
            known
              ? formatSol(
                  consumed.knownCost
                )
              : null,
          realizedCashFlowPnlSol:
            realized === null
              ? null
              : formatSol(realized),
          costBasisKnown: known,
        });
      }

      position.lastBalance = after;

      if (
        sumLots(position.lots) !== after
      ) {
        invalidateCostBasis(
          position,
          after
        );

        warnings.push(
          "POSITION_RECONCILIATION_REQUIRED:" +
          record.mint
        );
      }

    } catch (error) {
      skippedCount++;

      const existing = positions.get(
        record.mint
      );

      if (existing) {
        invalidateCostBasis(
          existing,
          existing.lastBalance
        );
      }

      warnings.push(
        record.orderId +
        ":" +
        (
          error instanceof Error
            ? error.message
            : "PNL_CALCULATION_FAILED"
        )
      );
    }
  }

  const resultPositions =
    Array.from(positions.values())
      .map((position) => {
        let knownCost = ZERO;

        let unknownRaw = ZERO;

        for (const lot of position.lots) {
          if (lot.costLamports === null) {
            unknownRaw += lot.rawAmount;

          } else {
            knownCost += lot.costLamports;
          }
        }

        const rawBalance =
          sumLots(position.lots);

        return {
          mint: position.mint,

          decimals: position.decimals,

          rawBalance:
            rawBalance.toString(),

          balance: formatRaw(
            rawBalance,
            position.decimals
          ),

          knownCostSol:
            formatSol(knownCost),

          unknownAmountRaw:
            unknownRaw.toString(),

          costBasisKnown:
            unknownRaw === ZERO,

          realizedCashFlowPnlSol:
            formatSol(
              position.realizedLamports
            ),

          unknownSales:
            position.unknownSales,

          buys: position.buys,

          sells: position.sells,

          open: rawBalance > ZERO,

          currentMarketValueSol: null,

          unrealizedPnlSol: null,

          currentWalletBalanceVerified: false,
        };
      });

  return {
    success: true,

    version: "3.0.0",

    address,

    method: "FIFO_WALLET_CASH_FLOW",

    currency: "SOL",

    lamportsPerSol:
      LAMPORTS.toString(),

    verifiedCount,

    skippedCount,

    unknownSaleCount,

    totalNetworkFeesSol:
      formatSol(totalNetworkFees),

    failedTransactionFeesSol:
      formatSol(failedTransactionFees),

    knownRealizedCashFlowPnlSol:
      formatSol(totalKnownRealized),

    knownNetCashFlowPnlAfterFailedFeesSol:
      formatSol(
        totalKnownRealized -
        failedTransactionFees
      ),

    historyComplete: false,

    realizedPnlFullyVerified: false,

    externalTransfersVerified: false,

    rentSeparatelyCalculated: false,

    positions: resultPositions,

    trades: trades.reverse(),

    warnings: [...new Set(warnings)],

    heliusRpcRequests: 0,
  };
}
