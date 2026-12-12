import "server-only";

const ZERO = BigInt(0);

const MAX_EXTRA_COST =
  BigInt("10000000");

const MIN_SOL_RESERVE =
  BigInt("5000000");

type EconomicInput = {
  side: "buy" | "sell";

  inAmount: string;
  minimumOutAmount: string;

  preSolLamports: string;
  postSolLamports: string;

  preTokenRaw: string;
  postTokenRaw: string;

  feeLamports: string;

  preSlot: number;
  simulationSlot: number;
};

function parseAmount(
  value: string
): bigint {
  if (
    typeof value !== "string" ||
    !/^\d{1,20}$/.test(value)
  ) {
    throw new Error(
      "INVALID_ECONOMIC_AMOUNT"
    );
  }

  const amount = BigInt(value);

  if (
    amount >
    BigInt("18446744073709551615")
  ) {
    throw new Error(
      "AMOUNT_OVERFLOW"
    );
  }

  return amount;
}

export function verifyEconomics(
  input: EconomicInput
) {
  const reasons: string[] = [];

  let solDelta = ZERO;
  let tokenDelta = ZERO;
  let extraCost = ZERO;

  try {
    if (
      input.side !== "buy" &&
      input.side !== "sell"
    ) {
      throw new Error(
        "INVALID_TRADE_SIDE"
      );
    }

    if (
      !Number.isSafeInteger(
        input.preSlot
      ) ||
      !Number.isSafeInteger(
        input.simulationSlot
      ) ||
      input.preSlot < 0 ||
      input.preSlot !==
        input.simulationSlot
    ) {
      throw new Error(
        "SIMULATION_SNAPSHOT_MISMATCH"
      );
    }

    const inAmount =
      parseAmount(input.inAmount);

    const minimumOut =
      parseAmount(
        input.minimumOutAmount
      );

    const preSol =
      parseAmount(
        input.preSolLamports
      );

    const postSol =
      parseAmount(
        input.postSolLamports
      );

    const preToken =
      parseAmount(
        input.preTokenRaw
      );

    const postToken =
      parseAmount(
        input.postTokenRaw
      );

    const fee =
      parseAmount(
        input.feeLamports
      );

    if (
      inAmount <= ZERO ||
      minimumOut <= ZERO
    ) {
      throw new Error(
        "INVALID_QUOTE_AMOUNT"
      );
    }

    solDelta = postSol - preSol;

    tokenDelta =
      postToken - preToken;

    if (fee > MAX_EXTRA_COST) {
      reasons.push(
        "NETWORK_FEE_TOO_HIGH"
      );
    }

    if (preSol < fee) {
      reasons.push(
        "INSUFFICIENT_NETWORK_FEE_BALANCE"
      );
    }

    if (input.side === "buy") {
      const spent = -solDelta;

      if (solDelta >= ZERO) {
        reasons.push(
          "INVALID_BUY_SOL_DELTA"
        );
      }

      if (
        tokenDelta < minimumOut
      ) {
        reasons.push(
          "TOKEN_OUTPUT_BELOW_MINIMUM"
        );
      }

      if (
        spent < inAmount + fee
      ) {
        reasons.push(
          "UNEXPECTED_BUY_INPUT"
        );
      }

      extraCost =
        spent - inAmount;

      if (
        extraCost >
        MAX_EXTRA_COST
      ) {
        reasons.push(
          "EXCESSIVE_BUY_COST"
        );
      }

    } else {
      const sold = -tokenDelta;

      if (sold !== inAmount) {
        reasons.push(
          "TOKEN_INPUT_MISMATCH"
        );
      }

      if (solDelta <= ZERO) {
        reasons.push(
          "NO_POSITIVE_SOL_RECEIVED"
        );
      }

      // Fee-adjusted wallet delta is an estimate,
      // not independently verified swap output.

      const estimatedGrossOutput =
        solDelta + fee;

      if (fee >= minimumOut) {
        reasons.push(
          "SELL_FEE_EXCEEDS_MINIMUM_OUTPUT"
        );
      }

      if (estimatedGrossOutput < minimumOut) {
        reasons.push(
          "ESTIMATED_GROSS_SOL_BELOW_MINIMUM"
        );
      }

      extraCost = fee;

    }

    if (
      postSol < MIN_SOL_RESERVE
    ) {
      reasons.push(
        "INSUFFICIENT_REMAINING_SOL"
      );
    }

  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "ECONOMIC_CHECK_FAILED"
    );
  }

  return {
    passed: reasons.length === 0,

    reasons: [...new Set(reasons)],

    minimumOutAmount:
      input.minimumOutAmount,

    feeLamports:
      input.feeLamports,

    inputAmount:
      input.inAmount,

    solDeltaLamports:
      solDelta.toString(),

    tokenDeltaRaw:
      tokenDelta.toString(),

    extraCostLamports:
      extraCost.toString(),

    maxExtraCostLamports:
      MAX_EXTRA_COST.toString(),

    minimumSolReserveLamports:
      MIN_SOL_RESERVE.toString(),

    estimatedGrossSolLamports:
      input.side === "sell"
        ? (solDelta + BigInt(
            /^\d{1,20}$/.test(input.feeLamports)
              ? input.feeLamports
              : "0"
          )).toString()
        : null,

    grossSwapOutputVerified: false,

    economicLimitsPassed:
      reasons.length === 0,

    transactionEconomicsVerified: false,

    sellabilityVerified: false,

    realTradeExecuted: false,

    version: "3.0.2",
  };
}