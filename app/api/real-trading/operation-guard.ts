import "server-only";

import {
  mkdir,
  open,
  unlink,
} from "node:fs/promises";

import path from "node:path";

import { randomUUID } from "node:crypto";

import { PublicKey } from "@solana/web3.js";

const DIRECTORY = path.join(
  process.cwd(),
  "data",
  "real-trading",
  "operation-locks"
);

type Operation = "execute" | "recover";

type LockResult =
  | {
      acquired: true;
      release: () => Promise<void>;
    }
  | {
      acquired: false;
      reason: string;
    };

export async function acquireOperationLock(
  address: string,
  operation: Operation
): Promise<LockResult> {

  if (
    new PublicKey(address).toString()
      !== address
  ) {
    throw new Error(
      "INVALID_WALLET_ADDRESS"
    );
  }

  await mkdir(DIRECTORY, {
    recursive: true,
  });

  const filename = path.join(
    DIRECTORY,
    `${address}.lock`
  );

  const lockId = randomUUID();

  let handle;

  try {
    handle = await open(
      filename,
      "wx",
      0o600
    );

  } catch (error) {

    if (
      (error as NodeJS.ErrnoException)
        .code === "EEXIST"
    ) {
      return {
        acquired: false,
        reason: "WALLET_OPERATION_LOCKED",
      };
    }

    throw error;
  }

  try {

    await handle.writeFile(
      JSON.stringify({
        lockId,
        address,
        operation,
        pid: process.pid,
        createdAt: Date.now(),
      }),
      "utf8"
    );

    await handle.sync();

  } catch (error) {

    await handle.close().catch(
      () => undefined
    );

    // Fail closed:
    // Kilit otomatik silinmez.

    throw error;
  }

  await handle.close();

  let released = false;

  return {
    acquired: true,

    release: async () => {

      if (released) {
        return;
      }

      released = true;

      const reader = await open(
        filename,
        "r"
      );

      let content: string;

      try {
        content = await reader.readFile(
          "utf8"
        );

      } finally {
        await reader.close();
      }

      const stored = JSON.parse(content);

      if (
        stored.lockId !== lockId ||
        stored.address !== address ||
        stored.operation !== operation
      ) {
        throw new Error(
          "OPERATION_LOCK_OWNER_MISMATCH"
        );
      }

      await unlink(filename);
    },
  };
}