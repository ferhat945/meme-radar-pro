import "server-only";

import type { StoredOrder } from "./order-store";
import { GET as readSettlement } from "./settlement/route";

export async function verifyFinalizedBalances(
  order: StoredOrder,
  request: Request
) {
  const unavailable = {
    balanceChangesVerified: false,
    transactionEconomicsVerified: false,
    settlement: null,
    settlementError: "SETTLEMENT_NOT_VERIFIED",
  };

  if (
    !order.signature ||
    (
      order.status !== "confirmed" &&
      order.status !== "failed"
    )
  ) {
    return unavailable;
  }

  try {
    const url = new URL(
      "/api/real-trading/settlement",
      request.url
    );

    url.searchParams.set("address", order.address);
    url.searchParams.set("orderId", order.id);

    const response = await readSettlement(
      new Request(url)
    );

    const data: unknown = await response.json();

    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      return unavailable;
    }

    const result = data as Record<string, unknown>;

    const valid =
      response.ok &&
      result.success === true &&
      result.finalized === true &&
      result.balanceChangesVerified === true &&
      result.orderId === order.id &&
      result.address === order.address &&
      result.mint === order.mint &&
      result.side === order.side &&
      result.signature === order.signature &&
      result.chainSuccess ===
        (order.status === "confirmed");

    return {
      balanceChangesVerified: valid,
      transactionEconomicsVerified:
        valid &&
        result.transactionEconomicsVerified === true,
      settlement: valid ? result : null,
      settlementError: valid
        ? null
        : typeof result.error === "string"
          ? result.error
          : "SETTLEMENT_NOT_VERIFIED",
    };
  } catch {
    return unavailable;
  }
}