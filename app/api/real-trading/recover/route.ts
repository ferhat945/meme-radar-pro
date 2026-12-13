import { verifyFinalizedBalances } from "../finalized-balances";
import { acquireOperationLock } from "../operation-guard";
import { getOrder as readGuardOrder } from "../order-store";
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";

import {
  getOrder,
  publicOrder,
  updateOrderResult,
} from "../order-store";

import {
  checkChainStatus,
} from "../execution";

import {
  releaseWalletLock,
  recoverUnsubmittedWalletLock,
} from "../wallet-guard";

const VERSION = "3.0.2";

const recovering = new Set<string>();

async function recoverTerminalLock(
  address: string,
  orderId: string
) {
  try {
    const result = await releaseWalletLock(
      address,
      orderId
    );

    return {
      walletLockReleased: result.released,
      walletLockAlreadyReleased:
        result.alreadyReleased === true,
      walletLockRecoveryError: null,
    };
  } catch (error) {
    return {
      walletLockReleased: false,
      walletLockAlreadyReleased: false,
      walletLockRecoveryError:
        error instanceof Error
          ? error.message
          : "LOCK_RECOVERY_FAILED",
    };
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

async function handlePost(request: Request) {
  let lockedId: string | null = null;

  try {
    if (
      request.headers.get("origin") !==
      new URL(request.url).origin
    ) {
      return respond({
        success: false,
        error: "INVALID_ORIGIN",
      }, 403);
    }

    const body = await request.json();

    const orderId = body?.orderId;
    const address = body?.address;

    if (
      typeof orderId !== "string" ||
      !/^[a-f0-9-]{36}$/.test(orderId) ||
      typeof address !== "string"
    ) {
      return respond({
        success: false,
        error: "INVALID_REQUEST",
      }, 400);
    }

    try {
      if (
        new PublicKey(address).toString() !== address
      ) {
        throw new Error("INVALID_ADDRESS");
      }
    } catch {
      return respond({
        success: false,
        error: "INVALID_ADDRESS",
      }, 400);
    }

    if (recovering.has(orderId)) {
      return respond({
        success: false,
        error: "RECOVERY_IN_PROGRESS",
      }, 409);
    }

    recovering.add(orderId);
    lockedId = orderId;

    const order = await getOrder(orderId);

    if (!order || order.address !== address) {
      return respond({
        success: false,
        error: "ORDER_NOT_FOUND",
      }, 404);
    }

    if (
      order.status === "confirmed" ||
      order.status === "failed"
    ) {
      return respond({
        success: true,
        order: publicOrder(order),
        status: order.status,
        resolved: true,
        ...await recoverTerminalLock(address, orderId),
        ...await verifyFinalizedBalances(order, request),
        retryAllowed: false,
        heliusRpcRequests: 0,
        version: VERSION,
      });
    }

    if (
      order.status === "prepared" ||
      order.status === "expired"
    ) {
      try {
        const result =
          await recoverUnsubmittedWalletLock(
            address,
            orderId
          );

        return respond({
          success: true,
          order: publicOrder(result.order),
          status: result.order.status,
          resolved: true,
          walletLockReleased: result.released,
          retryAllowed: false,
          blockchainConfirmed: false,
          balanceChangesVerified: false,
          heliusRpcRequests: 0,
          version: VERSION,
        });
      } catch (error) {
        return respond({
          success: false,
          error: error instanceof Error
            ? error.message
            : "UNSUBMITTED_RECOVERY_FAILED",
          retryAllowed: false,
          manualReviewRequired: true,
          heliusRpcRequests: 0,
          version: VERSION,
        }, 409);
      }
    }

    if (
      !["submitting", "pending", "unknown"]
        .includes(order.status)
    ) {
      return respond({
        success: false,
        error: "ORDER_NOT_SUBMITTED",
        retryAllowed: false,
      }, 409);
    }

    if (
      order.submittedAt === null ||
      Date.now() - order.submittedAt < 90000
    ) {
      return respond({
        success: false,
        error: "SUBMISSION_STILL_IN_PROGRESS",
        retryAllowed: false,
      }, 409);
    }

    if (!order.signature) {
      return respond({
        success: false,
        error: "SIGNATURE_UNAVAILABLE",
        manualReviewRequired: true,
        retryAllowed: false,
      }, 409);
    }

    const chain = await checkChainStatus(
      order.signature
    );

    const latest = await getOrder(orderId);

    if (!latest) {
      throw new Error("ORDER_NOT_FOUND");
    }

    if (
      latest.status === "confirmed" ||
      latest.status === "failed"
    ) {
      return respond({
        success: true,
        order: publicOrder(latest),
        status: latest.status,
        resolved: true,
        ...await recoverTerminalLock(address, orderId),
        ...await verifyFinalizedBalances(latest, request),
        retryAllowed: false,
        heliusRpcRequests: 1,
        version: VERSION,
      });
    }

    if (
      chain.status !== "confirmed" &&
      chain.status !== "failed"
    ) {
      return respond({
        success: true,
        order: publicOrder(latest),
        status: chain.status,
        signature: order.signature,
        resolved: false,
        retryAllowed: false,
        heliusRpcRequests: 1,
        version: VERSION,
      });
    }

    const updated = await updateOrderResult(
      orderId,
      chain
    );

    let walletLockReleased = false;

    try {
      const release = await releaseWalletLock(
        address,
        orderId
      );

      walletLockReleased = release.released;

    } catch {
      // Never forcibly delete an uncertain lock.
    }

    return respond({
      success: true,
      order: publicOrder(updated),
      status: updated.status,
      signature: updated.signature,
      resolved: true,
      walletLockReleased,
      blockchainConfirmed:
        updated.status === "confirmed",
      ...await verifyFinalizedBalances(updated, request),
      retryAllowed: false,
      heliusRpcRequests: 1,
      version: VERSION,
    });

  } catch {
    return respond({
      success: false,
      error: "RECOVERY_FAILED",
      retryAllowed: false,
      version: VERSION,
    }, 503);

  } finally {
    if (lockedId) {
      recovering.delete(lockedId);
    }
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
      "recover"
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