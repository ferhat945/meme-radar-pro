
import { writeFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { NextResponse } from "next/server";

import {
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";

import { waitForJupiterSlot, reportJupiterRateLimit } from "../rate-limit";
import { checkBuySafety } from "../safety";
import { waitForBuySafety } from "../security-refresh";

import {
  simulatePreparedTransaction,
} from "../simulation";

import {
  createOrder,
  publicOrder,
} from "../order-store";

import {
  checkWalletOrders,
} from "../wallet-guard";

const VERSION = "2.2.0";

const SOL =
  "So11111111111111111111111111111111111111112";

const JUPITER =
  "https://api.jup.ag/swap/v2/order";

const MAX_U64 = BigInt("18446744073709551615");

const MAX_BUY_IMPACT_PERCENT = 3;
const MAX_SELL_IMPACT_PERCENT = 3;
const MAX_ROUND_TRIP_LOSS_PERCENT = 7;

const MAX_QUOTE_AGE_MS = 3000;
const MAX_ORDER_LIFETIME_MS = 30000;
const REQUEST_TIMEOUT_MS = 8000;

function respond(
  data: unknown,
  status = 200
) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function validAddress(
  value: unknown
): value is string {
  if (typeof value !== "string") {
    return false;
  }

  try {
    return (
      new PublicKey(value).toString() === value
    );
  } catch {
    return false;
  }
}

function validAmount(
  value: unknown
): value is string {
  if (
    typeof value !== "string" ||
    !/^[1-9][0-9]{0,19}$/.test(value)
  ) {
    return false;
  }

  return BigInt(value) <= MAX_U64;
}

function impact(data: {
  priceImpactPct?: string | number;
}) {
  if (
    data.priceImpactPct == null ||
    String(data.priceImpactPct).trim() === ""
  ) {
    return null;
  }

  const value = Number(data.priceImpactPct);

  return Number.isFinite(value)
    ? Math.abs(value * 100)
    : null;
}

function resolveExpiry(
  observedAt: number,
  expireAt: unknown
): number {
  const localExpiry =
    observedAt + MAX_ORDER_LIFETIME_MS;

  if (expireAt === undefined || expireAt === null) {
    return localExpiry;
  }

  let jupiterExpiry: number;

  if (
    typeof expireAt === "number" ||
    (
      typeof expireAt === "string" &&
      /^\d{10}$|^\d{13}$/.test(expireAt)
    )
  ) {
    const value = Number(expireAt);

    if (
      !Number.isSafeInteger(value) ||
      value <= 0
    ) {
      throw new Error("INVALID_ORDER_EXPIRY");
    }

    if (value >= 1000000000 && value < 10000000000) {
      jupiterExpiry = value * 1000;
    } else if (
      value >= 1000000000000 &&
      value < 10000000000000
    ) {
      jupiterExpiry = value;
    } else {
      throw new Error("INVALID_ORDER_EXPIRY");
    }
  } else if (typeof expireAt === "string") {
    jupiterExpiry = Date.parse(expireAt);
  } else {
    throw new Error("INVALID_ORDER_EXPIRY");
  }

  if (!Number.isFinite(jupiterExpiry)) {
    throw new Error("INVALID_ORDER_EXPIRY");
  }

  if (jupiterExpiry <= observedAt) {
    throw new Error("ORDER_EXPIRED");
  }

  return Math.min(localExpiry, jupiterExpiry);
}

async function fetchJupiterOrder(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) {
  const response = await fetch(input, init);

  if (response.status === 429) {
    reportJupiterRateLimit(
      response.headers.get("retry-after")
    );
  }

  return response;
}

export async function POST(request: Request) {
  const startedAt = Date.now();

  try {
    // ========================================
    // ORIGIN VALIDATION
    // ========================================

    const origin =
      request.headers.get("origin");

    if (
      origin !== new URL(request.url).origin
    ) {
      return respond({
        success: false,
        error: "INVALID_ORIGIN",
        executionEnabled: false,
        realTradeExecuted: false,
      }, 403);
    }

    // ========================================
    // REQUEST VALIDATION
    // ========================================

    const body = await request.json();

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return respond({
        success: false,
        error: "INVALID_REQUEST",
        realTradeExecuted: false,
      }, 400);
    }

    const {
      address,
      mint,
      amount,
      side,
    } = body;

    if (
      body.mode !== undefined &&
      body.mode !== "signature-test" &&
      body.mode !== "live"
    ) {
      return respond({
        success: false,
        error: "INVALID_ORDER_MODE",
      }, 400);
    }

    const liveRequested = body.mode === "live";

    // Keep live preparation disabled until the
    // execution and settlement tests are complete.
    const LIVE_PREPARATION_READY =
      process.env.REAL_TRADING_ENABLED === "true" &&
      process.env.REAL_TRADING_PREPARATION_ENABLED === "true";

    if (liveRequested && !LIVE_PREPARATION_READY) {
      return respond({
        success: false,
        error: "LIVE_PREPARATION_NOT_READY",
        executionEnabled: false,
        realTradeExecuted: false,
      }, 403);
    }

    if (
      !validAddress(address) ||
      !validAddress(mint) ||
      mint === SOL ||
      !validAmount(amount) ||
      (side !== "buy" && side !== "sell")
    ) {
      return respond({
        success: false,
        error: "INVALID_REQUEST",
        realTradeExecuted: false,
      }, 400);
    }

    // ========================================
    // BUY SAFETY CHECK
    // ========================================

    if (liveRequested) {
      if (
        !process.env.REAL_TRADING_WALLET_ADDRESS ||
        address !== process.env.REAL_TRADING_WALLET_ADDRESS
      ) {
        return respond({
          success: false,
          error: "LIVE_WALLET_NOT_ALLOWED",
        }, 403);
      }

      if (
        side === "buy" &&
        BigInt(amount) > BigInt(10000000)
      ) {
        return respond({
          success: false,
          error: "LIVE_BUY_ABOVE_LIMIT",
        }, 422);
      }
    }

    const walletGuard =
      await checkWalletOrders(address);

    if (!walletGuard.passed) {
      return respond({
        success: false,
        error: "WALLET_ORDER_UNRESOLVED",
        walletGuard,
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 409);
    }

    const safety =
      side === "buy"
        ? await waitForBuySafety(mint, request.signal)
        : null;

    if (
      side === "buy" &&
      safety?.passed !== true
    ) {
      let refreshRequested = false;
      if (safety?.reasons.includes("SECURITY_DATA_UNAVAILABLE")) {
        const target = path.join(process.cwd(), "data", "real-security-request.json");
        const temp = target + "." + randomUUID() + ".tmp";
        try {
          await writeFile(temp, JSON.stringify({ mint, requestedAt: Date.now() }), { flag: "wx" });
          await rename(temp, target);
          refreshRequested = true;
        } catch { /* Fail closed if the request cannot be queued. */ }
      }
      return respond({
        success: false,
        error: refreshRequested ? "SECURITY_REFRESH_REQUESTED" : "BUY_SAFETY_CHECK_FAILED",
        refreshRequested,

        address,
        mint,
        side,

        safety,

        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,

        totalLatencyMs:
          Date.now() - startedAt,

        version: VERSION,
      }, 422);
    }

    // ========================================
    // JUPITER API KEY
    // ========================================

    const apiKey =
      process.env.JUPITER_API_KEY;

    if (!apiKey) {
      return respond({
        success: false,
        error: "JUPITER_API_KEY_MISSING",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 503);
    }

    // ========================================
    // INPUT AND OUTPUT MINTS
    // ========================================

    const inputMint =
      side === "buy" ? SOL : mint;

    const outputMint =
      side === "buy" ? mint : SOL;

    await waitForJupiterSlot();

    const params = new URLSearchParams({
      inputMint,
      outputMint,
      amount,
      taker: address,
      excludeRouters: "jupiterz",
    });

    const orderStartedAt = Date.now();

    // ========================================
    // JUPITER ORDER
    // ========================================

    const response = await fetchJupiterOrder(
      `${JUPITER}?${params.toString()}`,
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
      return respond({
        success: false,
        error: "JUPITER_RATE_LIMIT",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 429);
    }

    const order = await response.json();

    const orderObservedAt = Date.now();

    const orderLatencyMs =
      orderObservedAt - orderStartedAt;

    // ========================================
    // ORDER ERROR HANDLING
    // ========================================

    if (
      !response.ok ||
      !order ||
      order.error ||
      order.errorCode ||
      order.errorMessage ||
      typeof order.transaction !== "string" ||
      !order.transaction
    ) {
      return respond({
        success: false,

        error:
          order?.errorMessage ??
          order?.error ??
          "TRANSACTION_UNAVAILABLE",

        errorCode:
          order?.errorCode ?? null,

        router:
          order?.router ?? null,

        safety,

        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,

        totalLatencyMs:
          Date.now() - startedAt,

        version: VERSION,

      }, response.ok ? 422 : response.status);
    }

    // ========================================
    // ORDER CONTENT VALIDATION
    // ========================================

    if (
      order.inputMint !== inputMint ||
      order.outputMint !== outputMint ||
      order.inAmount !== amount ||
      order.taker !== address ||

      !validAmount(order.outAmount) ||

      !validAmount(
        order.otherAmountThreshold
      ) ||

      BigInt(order.otherAmountThreshold) >
        BigInt(order.outAmount) ||

      typeof order.requestId !== "string" ||
      !order.requestId ||

      order.transaction.length > 10000 ||

      !Array.isArray(order.routePlan) ||
      order.routePlan.length === 0
    ) {
      return respond({
        success: false,
        error: "ORDER_MISMATCH",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 422);
    }

    // ========================================
    // TRANSACTION VALIDATION
    // ========================================

    let transaction: VersionedTransaction;

    try {
      transaction =
        VersionedTransaction.deserialize(
          Buffer.from(
            order.transaction,
            "base64"
          )
        );
    } catch {
      return respond({
        success: false,
        error: "INVALID_TRANSACTION",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 422);
    }

    const requiredSigners =
      transaction.message.staticAccountKeys
        .slice(
          0,
          transaction.message.header
            .numRequiredSignatures
        )
        .map((key) => key.toString());

    if (!requiredSigners.includes(address)) {
      return respond({
        success: false,
        error: "WALLET_SIGNER_MISMATCH",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 422);
    }

    // ========================================
    // ORDER EXPIRATION
    // ========================================

    const expiresAt = resolveExpiry(
      orderObservedAt,
      order.expireAt
    );

    if (expiresAt <= Date.now()) {
      return respond({
        success: false,
        error: "ORDER_EXPIRED",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 422);
    }

    // ========================================
    // PRICE IMPACT
    // ========================================

    const impactPercent = impact(order);

    const warnings: string[] = [];

    if (impactPercent === null) {
      warnings.push(
        "UNKNOWN_PRICE_IMPACT"
      );
    } else if (
      impactPercent >
      MAX_BUY_IMPACT_PERCENT
    ) {
      warnings.push(
        "PRICE_IMPACT_TOO_HIGH"
      );
    }

    // ========================================
    // REVERSE SELL ROUTE
    // ========================================

    let reverseQuote: {
      outAmount: string;
      minimumOutAmount: string;
      impactPercent: number | null;
      roundTripLossPercent: number;
      returnPercent: number;
      observedAt: number;
      latencyMs: number;
    } | null = null;

    if (side === "buy") {
      await waitForJupiterSlot();

      // Use the minimum expected token amount
      // for a more conservative exit estimate.

      const reverseInputAmount =
        order.otherAmountThreshold;

      const reverseParams =
        new URLSearchParams({
          inputMint: mint,
          outputMint: SOL,
          amount: reverseInputAmount,
        });

      const reverseStartedAt = Date.now();

      const reverseResponse = await fetchJupiterOrder(
        `${JUPITER}?${reverseParams.toString()}`,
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

      const reverse =
        await reverseResponse.json();

      const reverseObservedAt = Date.now();

      if (
        !reverseResponse.ok ||
        !reverse ||
        reverse.error ||
        reverse.errorCode ||
        reverse.errorMessage ||

        reverse.inputMint !== mint ||
        reverse.outputMint !== SOL ||

        reverse.inAmount !==
          reverseInputAmount ||

        !validAmount(reverse.outAmount) ||

        !validAmount(
          reverse.otherAmountThreshold
        ) ||

        BigInt(reverse.otherAmountThreshold) >
          BigInt(reverse.outAmount) ||

        !Array.isArray(reverse.routePlan) ||
        reverse.routePlan.length === 0
      ) {
        warnings.push(
          "SELL_ROUTE_UNAVAILABLE"
        );

      } else {
        const sellImpact = impact(reverse);

        const input = BigInt(amount);

        const output = BigInt(
          reverse.otherAmountThreshold
        );

        const returnPercent =
          Number(
            (
              (output - input) *
              BigInt(1000000)
            ) / input
          ) / 10000;

        const lossPercent =
          Math.max(0, -returnPercent);

        if (sellImpact === null) {
          warnings.push(
            "SELL_IMPACT_UNKNOWN"
          );

        } else if (
          sellImpact >
          MAX_SELL_IMPACT_PERCENT
        ) {
          warnings.push(
            "SELL_IMPACT_UNSAFE"
          );
        }

        if (
          lossPercent >
          MAX_ROUND_TRIP_LOSS_PERCENT
        ) {
          warnings.push(
            "ROUND_TRIP_LOSS_TOO_HIGH"
          );
        }

        reverseQuote = {
          outAmount:
            reverse.outAmount,

          minimumOutAmount:
            reverse.otherAmountThreshold,

          impactPercent:
            sellImpact,

          roundTripLossPercent:
            lossPercent,

          returnPercent,

          observedAt:
            reverseObservedAt,

          latencyMs:
            reverseObservedAt -
            reverseStartedAt,
        };
      }
    }

    // ========================================
    // QUOTE FRESHNESS
    // ========================================

    const quoteAgeMs =
      Date.now() - orderObservedAt;

    if (
      quoteAgeMs > MAX_QUOTE_AGE_MS
    ) {
      warnings.push("ORDER_QUOTE_STALE");
    }

    if (
      reverseQuote &&
      Date.now() -
        reverseQuote.observedAt >
        MAX_QUOTE_AGE_MS
    ) {
      warnings.push("SELL_QUOTE_STALE");
    }

    // ========================================
    // FINAL BUY SAFETY
    // ========================================

    const finalSafety =
      side === "buy"
        ? await checkBuySafety(mint, "simulation")
        : null;

    if (
      side === "buy" &&
      finalSafety?.passed !== true
    ) {
      warnings.push(
        "FINAL_BUY_SAFETY_CHECK_FAILED"
      );
    }

    const finalQuoteAgeMs =
      Date.now() - orderObservedAt;

    if (
      finalQuoteAgeMs >
      MAX_QUOTE_AGE_MS
    ) {
      warnings.push("ORDER_QUOTE_STALE");
    }

    if (
      reverseQuote &&
      Date.now() -
        reverseQuote.observedAt >
        MAX_QUOTE_AGE_MS
    ) {
      warnings.push("SELL_QUOTE_STALE");
    }

    if (Date.now() >= expiresAt) {
      warnings.push("ORDER_EXPIRED");
    }

    const uniqueWarnings =
      [...new Set(warnings)];

    const advisoryQuoteWarnings = new Set([
      "PRICE_IMPACT_TOO_HIGH", "SELL_IMPACT_UNSAFE",
      "ROUND_TRIP_LOSS_TOO_HIGH",
    ]);
    const quoteChecksPassed =
      uniqueWarnings.every(w => advisoryQuoteWarnings.has(w));

    // High price impact is a warning for sales.
    // It must not prevent the user from exiting.

    const sellQuoteFresh =
      finalQuoteAgeMs <= MAX_QUOTE_AGE_MS &&
      Date.now() < expiresAt;

    const preparationPassed =
      side === "buy"
        ? (
            quoteChecksPassed &&
            finalSafety?.passed === true &&
            reverseQuote !== null
          )
        : sellQuoteFresh;

    // ========================================
    // BLOCK UNSAFE PREPARATION
    // ========================================

    if (!preparationPassed) {
      return respond({
        success: false,

        error:
          side === "buy"
            ? "BUY_PREPARATION_BLOCKED"
            : "SELL_QUOTE_STALE_OR_EXPIRED",

        address,
        mint,
        side,

        impactPercent,

        safety:
          finalSafety ?? safety,

        reverseQuote,

        warnings:
          uniqueWarnings,

        quoteChecksPassed,

        quoteAgeMs:
          finalQuoteAgeMs,

        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,

        totalLatencyMs:
          Date.now() - startedAt,

        version: VERSION,
      }, 422);
    }

    // ========================================
    // PERSIST PREPARED ORDER
    // ========================================

    // Blockchain simulation before storage.

    const simulation =
      await simulatePreparedTransaction({
        transaction: order.transaction,
        address,
        side,
        inAmount: order.inAmount,
        mint: mint,
        minimumOutAmount: order.otherAmountThreshold,
      });

    if (!simulation.passed) {
      return respond({
        success: false,
        error: simulation.reasons.join(" | ") ||
          "TRANSACTION_SIMULATION_FAILED",
        simulation,
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 422);
    }

    if (
      liveRequested &&
      side === "sell" &&
      (
        simulation.sellOutputSafetyPassed !== true ||
        simulation.atomicEconomicLimitsPassed !== true ||
        simulation.accountAuthoritySlotMatched !== true
      )
    ) {
      return respond({
        success: false,
        error: "LIVE_SELL_SIMULATION_UNVERIFIED",
        executionEnabled: false,
        realTradeExecuted: false,
      }, 422);
    }

    if (Date.now() >= expiresAt) {
      return respond({
        success: false,
        error: "ORDER_EXPIRED_AFTER_SIMULATION",
        simulation,
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 422);
    }

    const storedOrder = await createOrder({
      mode: liveRequested ? "live" : "signature-test",

      requestId:
        order.requestId,

      transaction:
        order.transaction,

      address,
      mint,
      side,

      inputMint,
      outputMint,

      inAmount:
        order.inAmount,

      outAmount:
        order.outAmount,

      minimumOutAmount:
        order.otherAmountThreshold,

      expiresAt,
    });

    const responseQuoteAgeMs =
      Date.now() - orderObservedAt;

    if (
      responseQuoteAgeMs >
        MAX_QUOTE_AGE_MS ||

      Date.now() >= expiresAt ||

      (
        reverseQuote !== null &&
        Date.now() -
          reverseQuote.observedAt >
          MAX_QUOTE_AGE_MS
      )
    ) {
      return respond({
        success: false,
        error: "ORDER_STALE_AFTER_STORAGE",
        orderId: storedOrder.id,
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 422);
    }

    // ========================================
    // PREPARATION RESPONSE
    // ========================================

    return respond({
      success: true,

      orderId:
        storedOrder.id,

      preparedOrder:
        publicOrder(storedOrder),

      expiresAt:
        storedOrder.expiresAt,

      transactionReady: true,
      simulationOnly: !liveRequested,
      preparationPassed: true,
      transaction: storedOrder.transaction,

      address,
      mint,
      side,

      inputMint,
      outputMint,

      inAmount:
        order.inAmount,

      outAmount:
        order.outAmount,

      minimumOutAmount:
        order.otherAmountThreshold,

      router:
        order.router ?? null,

      impactPercent,

      slippageBps:
        order.slippageBps ?? null,

      feeBps:
        order.feeBps ?? null,

      feeMint:
        order.feeMint ?? null,

      signatureFeeLamports:
        order.signatureFeeLamports ?? null,

      prioritizationFeeLamports:
        order.prioritizationFeeLamports ??
        null,

      rentFeeLamports:
        order.rentFeeLamports ?? null,

      lastValidBlockHeight:
        order.lastValidBlockHeight ?? null,

      expireAt:
        order.expireAt ?? null,

      reverseQuote,

      safety:
        finalSafety ?? safety,

      warnings:
        uniqueWarnings,

      quoteChecksPassed,

      quoteAgeMs:
        responseQuoteAgeMs,

      orderLatencyMs,

      jupiterTimeMs:
        order.totalTime ?? null,

      observedAt:
        orderObservedAt,

      totalLatencyMs:
        Date.now() - startedAt,

      // Server tarafindaki ayri izinler gereklidir.
      executionEnabled: liveRequested,

      tokenSafetyChecksPassed:
        side === "buy"
          ? finalSafety?.passed === true
          : null,

      liquidityChecksPassed:
        side === "buy"
          ? finalSafety?.passed === true
          : null,

      tokenSecurityVerified: false,
      liquidityVerified: false,
      sellabilityVerified: false,

      simulation,

      simulationPassed:
        simulation.passed,

      transactionEconomicsVerified: false,
      networkFeesFullyIncluded: false,

      realTradeExecuted: false,

      version: VERSION,
    });

  } catch (error) {
    if (error instanceof SyntaxError) {
      return respond({
        success: false,
        error: "INVALID_JSON",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 400);
    }

    if (
      error instanceof Error &&
      error.message === "INVALID_ORDER_EXPIRY"
    ) {
      return respond({
        success: false,
        error: "INVALID_ORDER_EXPIRY",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 422);
    }

    if (
      error instanceof Error &&
      error.message === "ORDER_EXPIRED"
    ) {
      return respond({
        success: false,
        error: "ORDER_EXPIRED",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 422);
    }

    if (
      error instanceof Error &&
      (
        error.name === "TimeoutError" ||
        error.name === "AbortError"
      )
    ) {
      return respond({
        success: false,
        error: "JUPITER_REQUEST_TIMEOUT",
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
      }, 504);
    }

    return respond({
      success: false,
      error: "ORDER_PREPARATION_FAILED",
      transactionReady: false,
      executionEnabled: false,
      realTradeExecuted: false,

      version: VERSION,
    }, 502);
  }
}
