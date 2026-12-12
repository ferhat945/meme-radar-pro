import { NextResponse } from "next/server";
import { waitForJupiterSlot, reportJupiterRateLimit } from "../rate-limit";

const SOL =
  "So11111111111111111111111111111111111111112";

function respond(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");

    if (origin && origin !== new URL(request.url).origin) {
      return respond({ success: false }, 403);
    }

    const body = await request.json();

    if (!Array.isArray(body.mints)) {
      return respond({ success: false }, 400);
    }

    const mints = [
      ...new Set<string>(
        body.mints.filter(
          (mint: unknown): mint is string =>
            typeof mint === "string" &&
            /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)
        )
      ),
    ].filter((mint) => mint !== SOL).slice(0, 49);

    mints.push(SOL);

    const key = process.env.JUPITER_API_KEY;

    if (!key) {
      return respond({
        success: false,
        error: "API_KEY_MISSING",
      }, 503);
    }

    try {
      await waitForJupiterSlot(true);
    } catch {
      return respond({
        success: false,
        error: "JUPITER_BUSY",
      }, 429);
    }

    const params = new URLSearchParams({
      ids: mints.join(","),
    });

    const response = await fetch(
      "https://api.jup.ag/price/v3?" + params,
      {
        headers: { "x-api-key": key },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!response.ok) {
      if (response.status === 429) {
        reportJupiterRateLimit(
          response.headers.get("retry-after")
        );
      }

      return respond({
        success: false,
        error: "JUPITER_HTTP_" + response.status,
      }, response.status);
    }

    const data = await response.json();

    const prices: Record<string, number> = {};
    const blockIds: Record<string, number> = {};

    for (const mint of mints) {
      const price = data[mint]?.usdPrice;

      if (
        typeof price === "number" &&
        Number.isFinite(price) &&
        price > 0
      ) {
        prices[mint] = price;
        const blockId = data[mint]?.blockId;
        if (typeof blockId === "number") {
          blockIds[mint] = blockId;
        }
      }
    }

    return respond({
      success: true,
      prices,
      blockIds,
      observedAt: Date.now(),
      source: "jupiter_price_v3",
      executionPrice: false,
    });
  } catch {
    return respond({
      success: false,
      error: "PRICE_REQUEST_FAILED",
    }, 502);
  }
}

