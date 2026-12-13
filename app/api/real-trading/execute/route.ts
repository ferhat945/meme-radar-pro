import { verifyFinalizedBalances } from "../finalized-balances";
import { acquireOperationLock } from "../operation-guard";
import { getOrder as readGuardOrder } from "../order-store";

import { NextResponse } from "next/server";

import {
  getOrder,
  publicOrder,
  claimOrder,
  updateOrderResult,
} from "../order-store";

import {
  validateSignedTransaction,
  executePreparedOrder,
} from "../execution";

import {
  checkBuySafety,
} from "../safety";

import {
  simulatePreparedTransaction,
} from "../simulation";

import {
  checkWalletOrders,
  acquireWalletLock,
  releaseWalletLock,
} from "../wallet-guard";

const VERSION = "2.3.3";

// Keep execution disabled until the remaining
// transaction and balance checks are completed.
const EXECUTION_READY =
  process.env.REAL_TRADING_ENABLED === "true" &&
  process.env.REAL_TRADING_EXECUTION_ENABLED === "true";

// Execution remains disabled until
// economic validation and recovery
// are fully integrated.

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

async function handlePost(request: Request) {
  let claimedOrderId: string | null = null;

  try {
    const origin =
      request.headers.get("origin");

    if (
      origin !== new URL(request.url).origin
    ) {
      return respond({
        success: false,
        error: "INVALID_ORIGIN",
      }, 403);
    }

    if (
      !EXECUTION_READY ||
      process.env.REAL_TRADING_ENABLED !== "true"
    ) {
      return respond({
        success: false,
        error: "REAL_TRADING_DISABLED",
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 403);
    }

    const body = await request.json();

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return respond({
        success: false,
        error: "INVALID_REQUEST",
      }, 400);
    }

    const {
      orderId,
      signedTransaction,
    } = body;

    if (
      typeof orderId !== "string" ||
      !/^[a-f0-9-]{36}$/.test(orderId) ||

      typeof signedTransaction !== "string" ||
      !signedTransaction ||
      signedTransaction.length > 10000
    ) {
      return respond({
        success: false,
        error: "INVALID_REQUEST",
      }, 400);
    }

    const order = await getOrder(orderId);

    if (!order) {
      return respond({
        success: false,
        error: "ORDER_NOT_FOUND",
      }, 404);
    }

    if (
      !process.env.REAL_TRADING_WALLET_ADDRESS ||
      order.address !== process.env.REAL_TRADING_WALLET_ADDRESS
    ) {
      return respond({
        success: false,
        error: "LIVE_WALLET_NOT_ALLOWED",
        retryAllowed: false,
      }, 403);
    }

    if (
      order.side === "buy" &&
      BigInt(order.inAmount) > BigInt(10000000)
    ) {
      return respond({
        success: false,
        error: "LIVE_BUY_ABOVE_LIMIT",
        retryAllowed: false,
      }, 422);
    }

    if (order.mode !== "live") {
      return respond({
        success: false,
        error: "SIGNATURE_TEST_ORDER_NOT_EXECUTABLE",
        executionEnabled: false,
        realTradeExecuted: false,
        retryAllowed: false,
        version: VERSION,
      }, 403);
    }

    if (order.status !== "prepared") {
      return respond({
        success: false,
        error: "ORDER_ALREADY_PROCESSED",
        order: publicOrder(order),
        retryAllowed: false,
      }, 409);
    }


    if (Date.now() >= order.expiresAt) {
      return respond({
        success: false,
        error: "ORDER_EXPIRED",
        retryAllowed: false,
      }, 422);
    }

    if (!process.env.JUPITER_API_KEY) {
      return respond({
        success: false,
        error: "JUPITER_API_KEY_MISSING",
      }, 503);
    }

    // Validate the exact prepared transaction
    // and cryptographic wallet signature.

    let expectedSignature: string;

    try {
      expectedSignature = validateSignedTransaction(
        order,
        signedTransaction
      );
    } catch {
      return respond({
        success: false,
        error: "SIGNED_TRANSACTION_INVALID",
        realTradeExecuted: false,
      }, 422);
    }

    // Apply safety restrictions to buys only.
    // Selling must remain possible.

    if (order.side === "buy") {
      const safety =
        await checkBuySafety(order.mint);

      if (!safety.passed) {
        return respond({
          success: false,
          error: "BUY_SAFETY_CHECK_FAILED",
          safety,
          realTradeExecuted: false,
        }, 422);
      }
    }

    // Atomically claim the order before submission.

    const simulation =
      await simulatePreparedTransaction({
        transaction: order.transaction,
        address: order.address,
        side: order.side,
        inAmount: order.inAmount,
        mint: order.mint,
      minimumOutAmount: order.minimumOutAmount,
      });

    if (!simulation.passed) {
      return respond({
        success: false,
        error: "FINAL_SIMULATION_FAILED",
        simulation,
        realTradeExecuted: false,
        retryAllowed: false,
        version: VERSION,
      }, 422);
    }

    if (
      order.side === "sell" &&
      (
        simulation.atomicEconomicLimitsPassed !== true ||
        simulation.sellOutputSafetyPassed !== true ||
        simulation.simulatedWsolClosureVerified !== true
      )
    ) {
      return respond({
        success: false,
        error: "SELL_ECONOMIC_SIMULATION_UNVERIFIED",
        simulation,
        retryAllowed: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 422);
    }
    if (Date.now() >= order.expiresAt) {
      return respond({
        success: false,
        error: "ORDER_EXPIRED",
        realTradeExecuted: false,
        retryAllowed: false,
        version: VERSION,
      }, 422);
    }

    const walletGuard =
      await checkWalletOrders(order.address);

    if (!walletGuard.passed) {
      return respond({
        success: false,
        error: "WALLET_ORDER_UNRESOLVED",
        walletGuard,
        retryAllowed: false,
        version: VERSION,
      }, 409);
    }

    // Persistent exclusive wallet lock.
    // Never remove it automatically
    // when submission status is uncertain.

    const walletLock = await acquireWalletLock(
      order.address,
      order.id
    );

    if (!walletLock.acquired) {
      return respond({
        success: false,
        error: "WALLET_LOCK_NOT_ACQUIRED",
        retryAllowed: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 409);
    }

    const claimed = await claimOrder(orderId, expectedSignature);

    claimedOrderId = claimed.id;

    const result =
      await executePreparedOrder(
        claimed,
        signedTransaction
      );

    const updated =
      await updateOrderResult(
        claimed.id,
        result
      );

    if (
      updated.status === "confirmed" ||
      updated.status === "failed"
    ) {
      await releaseWalletLock(
        updated.address,
        updated.id
      );
    }

    return respond({
      success:
        updated.status === "confirmed",

      status: updated.status,

      signature: updated.signature,

      error: updated.error,

      order: publicOrder(updated),

      blockchainConfirmed:
        updated.status === "confirmed",

      realTradeExecuted:
        updated.status === "confirmed",

      ...await verifyFinalizedBalances(updated, request),

      retryAllowed: false,

      version: VERSION,
    });

  } catch {
    if (claimedOrderId) {
      try {
        await updateOrderResult(
          claimedOrderId,
          {
            status: "unknown",
            signature: null,
            error: "SUBMISSION_RESULT_UNKNOWN",
          }
        );
      } catch {
        // Preserve the submission lock.
        // Never retry automatically.
      }

      return respond({
        success: false,
        status: "unknown",
        error: "SUBMISSION_RESULT_UNKNOWN",
        realTradeExecuted: null,
        retryAllowed: false,
        version: VERSION,
      }, 503);
    }

    return respond({
      success: false,
      error: "EXECUTION_REQUEST_REJECTED",
      retryAllowed: false,
      version: VERSION,
    }, 409);
  }
}


export async function POST(request: Request) {
  const respond = (error: string, status: number) =>
    Response.json(
      { success: false, error },
      {
        status,
        headers: { "Cache-Control": "no-store" },
      }
    );

  try {
    const origin = request.headers.get("origin");

    if (origin !== new URL(request.url).origin) {
      return respond("INVALID_ORIGIN", 403);
    }

    if (
      !EXECUTION_READY ||
      process.env.REAL_TRADING_ENABLED !== "true"
    ) {
      return Response.json({
        success: false,
        error: "REAL_TRADING_DISABLED",
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const body = await request.clone().json();

    const orderId = body?.orderId;

    if (
      typeof orderId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)
    ) {
      return respond("INVALID_ORDER_ID", 400);
    }

    const storedOrder = await readGuardOrder(orderId);

    if (!storedOrder) {
      return respond("ORDER_NOT_FOUND", 404);
    }

    const operationLock = await acquireOperationLock(
      storedOrder.address,
      "execute"
    );

    if (!operationLock.acquired) {
      return respond(operationLock.reason, 409);
    }

    try {
      return await handlePost(request);
    } finally {
      try {
        await operationLock.release();
      } catch {
        console.error("OPERATION_LOCK_RELEASE_FAILED");
      }
    }

  } catch {
    return respond("OPERATION_GUARD_FAILED", 503);
  }
}