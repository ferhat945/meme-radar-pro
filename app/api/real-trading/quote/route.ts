import { waitForJupiterSlot } from "../rate-limit";

import { NextResponse } from "next/server";

const JUPITER_URL = "https://api.jup.ag/swap/v2/order";

const SOL_MINT =
  "So11111111111111111111111111111111111111112";

const MAX_U64 = BigInt("18446744073709551615");

const REQUEST_TIMEOUT_MS = 8000;


let pendingRequests = 0;

type JupiterOrder = {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold?: string;
  priceImpactPct?: string;
  priceImpact?: number;
  slippageBps?: number;
  feeBps?: number;
  feeMint?: string;
  inUsdValue?: number;
  outUsdValue?: number;
  signatureFeeLamports?: number;
  prioritizationFeeLamports?: number;
  rentFeeLamports?: number;
  router?: string;
  totalTime?: number;
  routePlan?: unknown[];
  error?: string;
  errorMessage?: string;
};

class JupiterError extends Error {
  constructor(
    message: string,
    public status: number = 502
  ) {
    super(message);
  }
}

function respond(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function validMint(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
  );
}

function validAmount(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^[0-9]{1,20}$/.test(value)
  ) {
    return false;
  }

  const amount = BigInt(value);

  return amount > BigInt(0) && amount <= MAX_U64;
}

async function getOrder(
  inputMint: string,
  outputMint: string,
  amount: string
) {
  const apiKey = process.env.JUPITER_API_KEY;

  if (!apiKey) {
    throw new JupiterError(
      "JUPITER_API_KEY_MISSING",
      503
    );
  }

  if (pendingRequests >= 4) {
    throw new JupiterError("JUPITER_BUSY", 429);
  }

  pendingRequests++;

  try {
    await waitForJupiterSlot();

    const params = new URLSearchParams({
      inputMint,
      outputMint,
      amount,
    });

    const startedAt = Date.now();

    const response = await fetch(
      `${JUPITER_URL}?${params.toString()}`,
      {
        method: "GET",
        headers: {
          "x-api-key": apiKey,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(
          REQUEST_TIMEOUT_MS
        ),
      }
    );

    if (response.status === 429) {
      throw new JupiterError(
        "JUPITER_RATE_LIMIT",
        429
      );
    }

    if (!response.ok) {
      throw new JupiterError(
        `JUPITER_HTTP_${response.status}`
      );
    }

    const order =
      (await response.json()) as JupiterOrder;

    if (
      order.error ||
      order.errorMessage ||
      !validAmount(order.outAmount) ||
      !Array.isArray(order.routePlan) ||
      order.routePlan.length === 0
    ) {
      throw new JupiterError(
        "JUPITER_ROUTE_UNAVAILABLE",
        422
      );
    }

    if (
      order.inputMint !== inputMint ||
      order.outputMint !== outputMint ||
      order.inAmount !== amount
    ) {
      throw new JupiterError(
        "JUPITER_ORDER_MISMATCH"
      );
    }

    const rawImpact =
      order.priceImpactPct === undefined
        ? null
        : Number(order.priceImpactPct);

    const impactPercent =
      rawImpact !== null &&
      Number.isFinite(rawImpact)
        ? Math.abs(rawImpact * 100)
        : null;

    return {
      inputMint: order.inputMint,
      outputMint: order.outputMint,
      inAmount: order.inAmount,
      outAmount: order.outAmount,
      minimumOutAmount:
        order.otherAmountThreshold ?? null,

      impactPercent,

      slippageBps:
        order.slippageBps ?? null,

      feeBps: order.feeBps ?? null,
      feeMint: order.feeMint ?? null,

      inUsdValue: order.inUsdValue ?? null,
      outUsdValue: order.outUsdValue ?? null,

      signatureFeeLamports:
        order.signatureFeeLamports ?? null,

      prioritizationFeeLamports:
        order.prioritizationFeeLamports ?? null,

      rentFeeLamports:
        order.rentFeeLamports ?? null,

      router: order.router ?? null,
      jupiterTimeMs: order.totalTime ?? null,

      latencyMs: Date.now() - startedAt,
      observedAt: Date.now(),

      routeAvailable: true,
      executionVerified: false,
    };
  } finally {
    pendingRequests--;
  }
}

export async function POST(request: Request) {
  const startedAt = Date.now();

  try {
    const origin = request.headers.get("origin");

    if (
      origin &&
      origin !== new URL(request.url).origin
    ) {
      return respond(
        {
          success: false,
          error: "INVALID_ORIGIN",
        },
        403
      );
    }

    const body = await request.json();

    const mint = body?.mint;
    const amount = body?.amount;
    const side = body?.side;

    if (
      !validMint(mint) ||
      mint === SOL_MINT ||
      !validAmount(amount) ||
      !["buy", "sell", "roundtrip"].includes(side)
    ) {
      return respond(
        {
          success: false,
          error: "INVALID_REQUEST",
        },
        400
      );
    }

    if (side === "sell") {
      const quote = await getOrder(
        mint,
        SOL_MINT,
        amount
      );

      return respond({
        success: true,
        side,
        quote,
        totalLatencyMs:
          Date.now() - startedAt,
        realTradeExecuted: false,
      });
    }

    const buyQuote = await getOrder(
      SOL_MINT,
      mint,
      amount
    );

    if (side === "buy") {
      return respond({
        success: true,
        side,
        quote: buyQuote,
        totalLatencyMs:
          Date.now() - startedAt,
        realTradeExecuted: false,
      });
    }

    // Check the reverse route using the
    // exact token amount returned by Jupiter.
    const sellQuote = await getOrder(
      mint,
      SOL_MINT,
      buyQuote.outAmount
    );

    const input = BigInt(buyQuote.inAmount);
    const output = BigInt(sellQuote.outAmount);

    const returnPercent =
      Number(
        ((output - input) * BigInt(1000000)) / input
      ) / 10000;

    const roundTripLossPercent =
      Math.max(0, -returnPercent);

    const warnings: string[] = [];

    if (
      buyQuote.impactPercent === null ||
      sellQuote.impactPercent === null
    ) {
      warnings.push("UNKNOWN_PRICE_IMPACT");
    }

    if (
      buyQuote.impactPercent !== null &&
      buyQuote.impactPercent > 3
    ) {
      warnings.push("BUY_IMPACT_TOO_HIGH");
    }

    if (
      sellQuote.impactPercent !== null &&
      sellQuote.impactPercent > 3
    ) {
      warnings.push("SELL_IMPACT_TOO_HIGH");
    }

    if (roundTripLossPercent > 7) {
      warnings.push("ROUND_TRIP_LOSS_TOO_HIGH");
    }

    if (
      Date.now() - buyQuote.observedAt > 3000
    ) {
      warnings.push("BUY_QUOTE_STALE");
    }

    return respond({
      success: true,
      side,
      mint,

      buyQuote,
      sellQuote,

      inputSol: Number(input) / 1e9,
      estimatedReturnSol: Number(output) / 1e9,

      returnPercent,
      roundTripLossPercent,

      buyRouteAvailable: true,
      sellRouteAvailable: true,

      quoteChecksPassed:
        warnings.length === 0,

      warnings,

      totalLatencyMs:
        Date.now() - startedAt,

      observedAt: Date.now(),

      networkFeesFullyIncluded: false,
      tokenSecurityVerified: false,
      liquidityVerified: false,
      executionVerified: false,
      realTradeExecuted: false,

      version: "2.1.0",
    });
  } catch (error) {
    if (error instanceof JupiterError) {
      return respond(
        {
          success: false,
          error: error.message,
          realTradeExecuted: false,
        },
        error.status
      );
    }

    if (error instanceof SyntaxError) {
      return respond(
        {
          success: false,
          error: "INVALID_JSON",
        },
        400
      );
    }

    return respond(
      {
        success: false,
        error: "JUPITER_REQUEST_FAILED",
        realTradeExecuted: false,
      },
      502
    );
  }
}
