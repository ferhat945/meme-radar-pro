import "server-only";

const SOL_MINT =
  "So11111111111111111111111111111111111111112";

const VERSION = "3.1.2";

type Position = {
  mint: string;
  walletRaw: string;
  recordedCostSol: string | null;
  recordedCostAvailable: boolean;
  balanceMatches: boolean;
  frozen: boolean;
  open: boolean;
};

function solToLamports(
  value: string
): bigint | null {
  if (!/^\d+(\.\d{1,9})?$/.test(value)) {
    return null;
  }

  const [whole, fraction = ""] =
    value.split(".");

  return (
    BigInt(whole) * BigInt(1000000000) +
    BigInt(fraction.padEnd(9, "0"))
  );
}

function formatSol(value: bigint): string {
  const negative = value < BigInt(0);

  const absolute = negative
    ? -value
    : value;

  const whole =
    absolute / BigInt(1000000000);

  const fraction = (
    absolute % BigInt(1000000000)
  ).toString().padStart(9, "0");

  return (
    (negative ? "-" : "") +
    whole.toString() +
    "." +
    fraction
  );
}

export async function valuePosition(
  position: Position
) {
  const base = {
    mint: position.mint,
    walletRaw: position.walletRaw,

    estimatedValueSol: null as string | null,

    minimumValueSol: null as string | null,

    estimatedPnlSol: null as string | null,

    priceImpactPercent: null as number | null,

    sellabilityVerified: false,

    networkFeesFullyIncluded: false,

    quoteAvailable: false,

    jupiterRequests: 0,

    observedAt: Date.now(),

    version: VERSION,
  };

  if (
    !position.open ||
    position.frozen ||
    !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/
      .test(position.mint) ||
    position.mint === SOL_MINT ||
    !/^\d{1,20}$/.test(position.walletRaw) ||
    BigInt(position.walletRaw) <= BigInt(0) ||
    BigInt(position.walletRaw) >
      BigInt("18446744073709551615")
  ) {
    return {
      ...base,
      error: "POSITION_NOT_QUOTABLE",
    };
  }

  const apiKey = process.env.JUPITER_API_KEY;

  if (!apiKey) {
    return {
      ...base,
      error: "JUPITER_API_KEY_MISSING",
    };
  }

  try {
    const url = new URL(
      "https://api.jup.ag/swap/v2/order"
    );

    url.searchParams.set(
      "inputMint",
      position.mint
    );

    url.searchParams.set(
      "outputMint",
      SOL_MINT
    );

    url.searchParams.set(
      "amount",
      position.walletRaw
    );

    const response = await fetch(url, {
      headers: {
        "x-api-key": apiKey,
      },

      cache: "no-store",

      signal: AbortSignal.timeout(8000),
    });

    const quote = await response.json();

    if (
      !response.ok ||
      quote.errorCode ||
      quote.error ||
      quote.inputMint !== position.mint ||
      quote.outputMint !== SOL_MINT ||
      quote.inAmount !== position.walletRaw ||
      typeof quote.outAmount !== "string" ||
      typeof quote.otherAmountThreshold !== "string" ||
      !/^\d{1,20}$/.test(quote.outAmount) ||
      !/^\d{1,20}$/.test(
        quote.otherAmountThreshold
      ) ||
      !Array.isArray(quote.routePlan) ||
      quote.routePlan.length === 0
    ) {
      throw new Error("INVALID_SELL_QUOTE");
    }

    const output = BigInt(quote.outAmount);

    const minimum = BigInt(
      quote.otherAmountThreshold
    );

    if (
      output <= BigInt(0) ||
      minimum <= BigInt(0) ||
      minimum > output
    ) {
      throw new Error("INVALID_SELL_OUTPUT");
    }

    const cost =
      position.recordedCostAvailable &&
      position.balanceMatches &&
      position.recordedCostSol !== null
        ? solToLamports(
            position.recordedCostSol
          )
        : null;

    return {
      ...base,

      quoteAvailable: true,

      estimatedValueSol:
        formatSol(output),

      minimumValueSol:
        formatSol(minimum),

      estimatedPnlSol:
        cost !== null
          ? formatSol(output - cost)
          : null,

      priceImpactPercent:
        typeof quote.priceImpactPct === "number" &&
        Number.isFinite(quote.priceImpactPct)
          ? quote.priceImpactPct
          : null,

      jupiterRequests: 1,

      observedAt: Date.now(),

      error: null,
    };

  } catch (error) {
    return {
      ...base,

      jupiterRequests: 1,

      error:
        error instanceof Error
          ? error.message
          : "SELL_QUOTE_FAILED",
    };
  }
}

export async function valuePositions(
  positions: Position[]
) {
  const openPositions = positions.filter(
    (position) =>
      position.open && !position.frozen
  );

  // Her hesaplamada en fazla 10 token.
  const selected = openPositions.slice(0, 10);

  const valuations = [];

  for (const position of selected) {
    valuations.push(
      await valuePosition(position)
    );
  }

  return {
    version: VERSION,

    valuations,

    requestedCount: selected.length,

    availableCount: valuations.filter(
      (item) => item.quoteAvailable
    ).length,

    skippedCount:
      positions.filter(
        (position) => position.open
      ).length - selected.length,

    jupiterRequests: valuations.reduce(
      (total, item) =>
        total + item.jupiterRequests,
      0
    ),

    heliusRpcRequests: 0,

    portfolioValueVerified: false,

    sellabilityVerified: false,

    checkedAt: Date.now(),
  };
}