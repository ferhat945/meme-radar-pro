
import "server-only";

import {
  mkdir,
  readdir,
  open,
  unlink,
  access,
} from "node:fs/promises";

import path from "node:path";

import { PublicKey } from "@solana/web3.js";

import {
  getOrder,
  expireUnsubmittedOrder,
} from "./order-store";

const DIRECTORY = path.join(
  process.cwd(),
  "data",
  "real-trading",
  "orders"
);

const LOCK_DIRECTORY = path.join(
  process.cwd(),
  "data",
  "real-trading",
  "wallet-locks"
);

function validateAddress(address: string) {
  if (
    new PublicKey(address).toString() !== address
  ) {
    throw new Error("INVALID_WALLET_ADDRESS");
  }
}

function lockPath(address: string) {
  validateAddress(address);

  return path.join(
    LOCK_DIRECTORY,
    `${address}.lock`
  );
}

export async function checkWalletOrders(
  address: string
) {
  validateAddress(address);

  await mkdir(DIRECTORY, {
    recursive: true,
  });

  let walletLocked = false;

  try {
    await access(lockPath(address));
    walletLocked = true;
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code
      !== "ENOENT"
    ) {
      throw error;
    }
  }

  const files = await readdir(DIRECTORY);

  const unresolvedOrders: string[] = [];

  let readErrors = 0;

  for (const file of files) {
    if (!/^[a-f0-9-]{36}\.json$/.test(file)) {
      continue;
    }

    try {
      const order = await getOrder(
        file.slice(0, -5)
      );

      if (!order) {
        readErrors++;
        continue;
      }

      if (order.address !== address) {
        continue;
      }

      if (
        order.status === "submitting" ||
        order.status === "pending" ||
        order.status === "unknown"
      ) {
        unresolvedOrders.push(order.id);
      }

    } catch {
      readErrors++;
    }
  }

  return {
    walletLocked,

    passed:
      !walletLocked &&
      readErrors === 0 &&
      unresolvedOrders.length === 0,

    unresolvedOrders,

    unresolvedCount:
      unresolvedOrders.length,

    readErrors,

    checkedAt: Date.now(),
  };
}

export async function acquireWalletLock(
  address: string,
  orderId: string
) {
  await mkdir(LOCK_DIRECTORY, {
    recursive: true,
  });

  const filename = lockPath(address);

  let handle;

  try {
    handle = await open(
      filename,
      "wx",
      0o600
    );

  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code ===
      "EEXIST"
    ) {
      throw new Error("WALLET_LOCKED");
    }

    throw error;
  }

  try {
    await handle.writeFile(
      JSON.stringify({
        address,
        orderId,
        createdAt: Date.now(),
        pid: process.pid,
      })
    );

    await handle.sync();

  } finally {
    await handle.close();
  }

  // Locks are deliberately retained when
  // submission status cannot be verified.

  return {
    address,
    orderId,
    acquired: true,
  };
}

export async function releaseWalletLock(
  address: string,
  orderId: string
) {
  const order = await getOrder(orderId);

  if (!order || order.address !== address) {
    throw new Error("ORDER_MISMATCH");
  }

  if (
    order.status !== "confirmed" &&
    order.status !== "failed"
  ) {
    throw new Error(
      "ORDER_NOT_RESOLVED"
    );
  }

  const filename = lockPath(address);

  let handle;

  try {
    handle = await open(filename, "r");
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return {
        released: false,
        alreadyReleased: true,
        address,
        orderId,
      };
    }

    throw error;
  }

  try {
    const content = await handle.readFile(
      "utf8"
    );

    const lock = JSON.parse(content);

    if (
      lock.address !== address ||
      lock.orderId !== orderId
    ) {
      throw new Error(
        "WALLET_LOCK_MISMATCH"
      );
    }

  } finally {
    await handle.close();
  }

  try {
    await unlink(filename);
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return {
        released: false,
        alreadyReleased: true,
        address,
        orderId,
      };
    }

    throw error;
  }

  return {
    alreadyReleased: false,
    released: true,
    address,
    orderId,
  };
}


// Caller must hold the wallet operation lock.
export async function recoverUnsubmittedWalletLock(
  address: string,
  orderId: string
) {
  const filename = lockPath(address);
  const handle = await open(filename, "r");

  try {
    const content = await handle.readFile("utf8");
    const lock = JSON.parse(content);

    if (
      lock.address !== address ||
      lock.orderId !== orderId
    ) {
      throw new Error("WALLET_LOCK_MISMATCH");
    }
  } finally {
    await handle.close();
  }

  const order = await expireUnsubmittedOrder(
    orderId,
    address
  );

  await unlink(filename);

  return {
    order,
    released: true,
    retryAllowed: false,
  };
}
