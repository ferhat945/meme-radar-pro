
import { NextResponse } from "next/server";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";

import {
  getOrder,
  publicOrder,
} from "../order-store";

const VERSION = "2.1.9";

const DIRECTORY = path.join(
  process.cwd(),
  "data",
  "real-trading",
  "orders"
);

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

export async function GET(request: Request) {
  const address = new URL(
    request.url
  ).searchParams.get("address");

  try {
    if (
      !address ||
      new PublicKey(address).toString() !== address
    ) {
      throw new Error("INVALID_ADDRESS");
    }
  } catch {
    return respond({
      success: false,
      error: "INVALID_WALLET_ADDRESS",
    }, 400);
  }

  try {
    let files: string[] = [];

    try {
      files = await readdir(DIRECTORY);
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !==
        "ENOENT"
      ) {
        throw error;
      }
    }

    const orders: ReturnType<
      typeof publicOrder
    >[] = [];

    let readErrors = 0;

    for (const file of files) {
      if (
        !/^[a-f0-9-]{36}\.json$/.test(file)
      ) {
        continue;
      }

      try {
        const order = await getOrder(
          file.slice(0, -5)
        );

        if (!order || order.address !== address) {
          continue;
        }

        const item = publicOrder(order);

        if (
          item.status === "prepared" &&
          Date.now() >= item.expiresAt
        ) {
          item.status = "expired";
        }

        orders.push(item);

      } catch {
        readErrors++;
      }
    }

    orders.sort(
      (a, b) => b.createdAt - a.createdAt
    );

    const unresolved = orders.filter(
      (order) =>
        order.status === "submitting" ||
        order.status === "pending" ||
        order.status === "unknown"
    );

    const confirmed = orders.filter(
      (order) =>
        order.status === "confirmed"
    );

    return respond({
      success: true,
      address,

      orders:
        new URL(request.url).searchParams.get("all") === "true"
          ? orders
          : orders.slice(0, 100),

      totalOrders: orders.length,

      confirmedCount: confirmed.length,

      unresolvedCount: unresolved.length,

      unresolvedOrders: unresolved,

      readErrors,

      historyComplete: readErrors === 0,

      executionEnabled: false,

      balanceChangesVerified: false,

      heliusRpcRequests: 0,

      updatedAt: Date.now(),

      version: VERSION,
    });

  } catch {
    return respond({
      success: false,
      error: "ORDER_HISTORY_UNAVAILABLE",
      executionEnabled: false,
      version: VERSION,
    }, 503);
  }
}
