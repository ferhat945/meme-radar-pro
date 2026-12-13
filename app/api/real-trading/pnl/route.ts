import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";

import {
  calculateRealPnl,
  type Settlement,
} from "../pnl";

import {
  readSettlementCache,
  saveSettlementCache,
} from "../settlement-cache";

import { reconcilePositions } from "../position-reconciliation";

import { valuePositions } from "../position-valuation";

const VERSION = "3.1.3";

const MAX_ORDERS = Number.MAX_SAFE_INTEGER;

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

async function getBlockSignatures(
  slot: number
): Promise<string[]> {
  const url = process.env.SOLANA_RPC_URL;

  if (!url) {
    throw new Error("RPC_MISSING");
  }

  const response = await fetch(url, {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getBlock",

      params: [
        slot,
        {
          commitment: "finalized",
          transactionDetails: "signatures",
          rewards: false,
          maxSupportedTransactionVersion: 0,
        },
      ],
    }),

    cache: "no-store",

    signal: AbortSignal.timeout(15000),
  });

  const data = await response.json();

  if (
    !response.ok ||
    data.error ||
    !Array.isArray(
      data.result?.signatures
    )
  ) {
    throw new Error(
      "BLOCK_SIGNATURES_UNAVAILABLE"
    );
  }

  return data.result.signatures;
}

type HistoryOrder = {
  id: string;
  address?: string;
  mint: string;
  side: "buy" | "sell";
  status: string;
  signature: string | null;
};

const running = new Set<string>();

export async function GET(
  request: Request
) {
  let lockedAddress: string | null = null;

  let rpcRequests = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  let cacheWriteErrors = 0;

  try {
    const url = new URL(request.url);

    const address =
      url.searchParams.get("address");

    try {
      if (
        !address ||
        new PublicKey(address).toString()
          !== address
      ) {
        throw new Error("INVALID_ADDRESS");
      }

    } catch {
      return respond({
        success: false,
        error: "INVALID_WALLET_ADDRESS",
      }, 400);
    }

    if (running.has(address)) {
      return respond({
        success: false,
        error: "PNL_CALCULATION_IN_PROGRESS",
      }, 409);
    }

    running.add(address);

    lockedAddress = address;

    const historyUrl = new URL(
      "/api/real-trading/history",
      url.origin
    );

    historyUrl.searchParams.set(
      "address",
      address
    );

    historyUrl.searchParams.set(
      "all",
      "true"
    );

    const historyResponse =
      await fetch(historyUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });

    const history =
      await historyResponse.json();

    if (
      !historyResponse.ok ||
      history.success !== true ||
      history.address !== address ||
      history.historyComplete !== true ||
      !Array.isArray(history.orders)
    ) {
      throw new Error(
        "ORDER_HISTORY_UNAVAILABLE"
      );
    }

    const orders =
      history.orders as HistoryOrder[];

    if (
      !Number.isSafeInteger(history.totalOrders) ||
      history.totalOrders !== orders.length
    ) {
      throw new Error("INCOMPLETE_ORDER_HISTORY");
    }

    if (
      new Set(orders.map((order) => order.id)).size
        !== orders.length
    ) {
      throw new Error("DUPLICATE_ORDER_HISTORY");
    }

    const finalizedOrders =
      orders.filter(
        (order) =>
          order.status === "confirmed" ||
          order.status === "failed"
      );

    if (
      orders.length >= MAX_ORDERS
    ) {
      return respond({
        success: false,
        error: "HISTORY_PAGINATION_REQUIRED",
        historyComplete: false,
        realizedPnlFullyVerified: false,
        heliusRpcRequests: 0,
      }, 409);
    }

    const settlements: Settlement[] = [];

    const errors: {
      orderId: string;
      error: string;
    }[] = [];

    const blockCache =
      new Map<number, string[]>();

    const signatures =
      new Set<string>();

    for (const order of finalizedOrders) {
      try {
        if (
          !order.signature ||
          signatures.has(order.signature)
        ) {
          throw new Error(
            "MISSING_OR_DUPLICATE_SIGNATURE"
          );
        }

        signatures.add(order.signature);

        const cached = await readSettlementCache({
          orderId: order.id,
          address,
          mint: order.mint,
          side: order.side,
          signature: order.signature,
        });

        if (
          cached &&
          cached.chainSuccess ===
            (order.status === "confirmed")
        ) {
          settlements.push(cached);
          cacheHits++;
          continue;
        }

        cacheMisses++;

        const settlementUrl = new URL(
          "/api/real-trading/settlement",
          url.origin
        );

        settlementUrl.searchParams.set(
          "address",
          address
        );

        settlementUrl.searchParams.set(
          "orderId",
          order.id
        );

        rpcRequests++;

        const response = await fetch(
          settlementUrl,
          {
            cache: "no-store",

            signal:
              AbortSignal.timeout(15000),
          }
        );

        const data =
          await response.json();

        if (
          !response.ok ||
          data.success !== true ||
          data.finalized !== true ||
          data.balanceChangesVerified
            !== true ||
          data.address !== address ||
          data.orderId !== order.id ||
          data.signature !== order.signature ||
          data.mint !== order.mint ||
          data.side !== order.side ||
          !Number.isSafeInteger(data.slot) ||
          data.slot < 0
        ) {
          throw new Error(
            data.error ??
            "SETTLEMENT_UNVERIFIED"
          );
        }

        let blockSignatures =
          blockCache.get(data.slot);

        if (!blockSignatures) {
          rpcRequests++;

          blockSignatures =
            await getBlockSignatures(
              data.slot
            );

          blockCache.set(
            data.slot,
            blockSignatures
          );
        }

        const transactionIndex =
          blockSignatures.indexOf(
            order.signature
          );

        if (transactionIndex < 0) {
          throw new Error(
            "TRANSACTION_INDEX_UNAVAILABLE"
          );
        }

        const settlement: Settlement = {
          orderId: data.orderId,
          address: data.address,
          mint: data.mint,
          side: data.side,
          signature: data.signature,
          slot: data.slot,
          transactionIndex,
          finalized: data.finalized,
          chainSuccess: data.chainSuccess,
          balanceChangesVerified:
            data.balanceChangesVerified,
          warnings: data.warnings,
          sol: data.sol,
          token: data.token,
        };

        settlements.push(settlement);

        try {
          await saveSettlementCache(settlement);
        } catch {
          cacheWriteErrors++;
        }

      } catch (error) {
        errors.push({
          orderId: order.id,

          error:
            error instanceof Error
              ? error.message
              : "SETTLEMENT_FAILED",
        });
      }
    }

    // Eksik işlem kayıtlarıyla FIFO
    // maliyet hesabı yapılmaz.

    if (errors.length > 0) {
      return respond({
        success: false,

        error: "INCOMPLETE_SETTLEMENT_HISTORY",

        finalizedOrderCount:
          finalizedOrders.length,

        settlementCount:
          settlements.length,

        errors,

        historyComplete: false,

        realizedPnlFullyVerified: false,

        heliusRpcRequests: rpcRequests,

        version: VERSION,
      }, 409);
    }

    const result = calculateRealPnl(
      settlements,
      address
    );

    let reconciliation:
      ReturnType<typeof reconcilePositions> | null = null;

    let reconciliationError: string | null = null;

    let valuation:
      Awaited<ReturnType<typeof valuePositions>> | null = null;

    let valuationError: string | null = null;

    try {
      const balanceUrl = new URL(
        "/api/real-trading/balance",
        url.origin
      );

      balanceUrl.searchParams.set(
        "address",
        address
      );

      balanceUrl.searchParams.set(
        "holdings",
        "true"
      );

      rpcRequests += 3;

      const balanceResponse = await fetch(
        balanceUrl,
        {
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        }
      );

      const balance = await balanceResponse.json();

      if (
        !balanceResponse.ok ||
        balance.success !== true ||
        balance.address !== address ||
        balance.holdingsComplete !== true ||
        !Array.isArray(balance.holdings)
      ) {
        throw new Error(
          "WALLET_HOLDINGS_UNAVAILABLE"
        );
      }

      reconciliation = reconcilePositions(
        result.positions,
        balance.holdings,
        balance.holdingsComplete
      );

      try {
        valuation = await valuePositions(
          reconciliation.positions
        );
      } catch (error) {
        valuationError =
          error instanceof Error
            ? error.message
            : "VALUATION_FAILED";
      }


    } catch (error) {
      reconciliationError =
        error instanceof Error
          ? error.message
          : "POSITION_RECONCILIATION_FAILED";
    }

    return respond({
      ...result,

      reconciliation:
        reconciliation === null
          ? null
          : {
              ...reconciliation,
              valuation,
              valuationError,
            },
      reconciliationError,

      currentPositionsVerified:
        reconciliation !== null &&
        reconciliation.allBalancesMatch === true &&
        reconciliation.externalCount === 0,

      portfolioValueVerified: false,

      finalizedOrderCount:
        finalizedOrders.length,

      settlementCount:
        settlements.length,

      unresolvedCount:
        history.unresolvedCount,

      recordedHistoryComplete:
        result.skippedCount === 0 &&
        history.unresolvedCount === 0,

      externalTransfersVerified: false,

      realizedPnlFullyVerified: false,

      heliusRpcRequests: rpcRequests,

      cacheHits,
      cacheMisses,
      cacheWriteErrors,

      updatedAt: Date.now(),

      version: VERSION,
    });

  } catch (error) {
    return respond({
      success: false,

      error:
        error instanceof Error
          ? error.message
          : "PNL_REQUEST_FAILED",

      realizedPnlFullyVerified: false,

      heliusRpcRequests: rpcRequests,

      version: VERSION,
    }, 502);

  } finally {
    if (lockedAddress) {
      running.delete(lockedAddress);
    }
  }
}