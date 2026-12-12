import "server-only";

type SellAccountingInput = {
  walletDeltaLamports: string;
  networkFeeLamports: string;
  ownedTokenLamportDelta: string;
  minimumOutAmount: string;
};

export function calculateSellAccounting(
  input: SellAccountingInput
) {
  const reasons: string[] = [];

  let adjusted = BigInt(0);
  let net = BigInt(0);

  try {
    for (const value of Object.values(input)) {
      if (
        typeof value !== "string" ||
        !/^-?\d{1,20}$/.test(value)
      ) {
        throw new Error("INVALID_ACCOUNTING_AMOUNT");
      }
    }

    net = BigInt(input.walletDeltaLamports);

    const fee = BigInt(input.networkFeeLamports);

    const tokenLamportDelta = BigInt(
      input.ownedTokenLamportDelta
    );

    const minimum = BigInt(
      input.minimumOutAmount
    );

    if (fee < BigInt(0) || minimum <= BigInt(0)) {
      throw new Error("INVALID_FEE_OR_MINIMUM");
    }

    adjusted = net + fee + tokenLamportDelta;

    if (net <= BigInt(0)) {
      reasons.push("NO_POSITIVE_NET_SOL_RECEIVED");
    }

    if (fee >= minimum) {
      reasons.push("SELL_FEE_TOO_HIGH");
    }

    if (adjusted < minimum) {
      reasons.push("ADJUSTED_OUTPUT_BELOW_MINIMUM");
    }

  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "SELL_ACCOUNTING_FAILED"
    );
  }

  return {
    passed: reasons.length === 0,
    reasons,

    netWalletLamports: net.toString(),

    adjustedOutputLamports:
      adjusted.toString(),

    grossSwapOutputVerified: false,

    transactionEconomicsVerified: false,

    version: "1.0.0",
  };
}
