import "server-only";

import {
  mkdir,
  readFile,
  open,
  rename,
  unlink,
} from "node:fs/promises";

import path from "node:path";
import { randomUUID } from "node:crypto";

import type { Settlement } from "./pnl";

const VERSION = "3.0.8";

const DIRECTORY = path.join(
  process.cwd(),
  "data",
  "real-trading",
  "settlement-cache"
);

type Identity = {
  orderId: string;
  address: string;
  mint: string;
  side: "buy" | "sell";
  signature: string;
};

function filename(identity: Identity) {
  if (
    !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/
      .test(identity.signature)
  ) {
    throw new Error("INVALID_SIGNATURE");
  }

  return path.join(
    DIRECTORY,
    `${identity.signature}.json`
  );
}

function matches(
  value: Settlement,
  identity: Identity
): boolean {
  return (
    value.orderId === identity.orderId &&
    value.address === identity.address &&
    value.mint === identity.mint &&
    value.side === identity.side &&
    value.signature === identity.signature &&
    value.finalized === true &&
    value.balanceChangesVerified === true &&
    typeof value.chainSuccess === "boolean" &&
    Number.isSafeInteger(value.slot) &&
    value.slot >= 0 &&
    Number.isSafeInteger(value.transactionIndex) &&
    value.transactionIndex >= 0 &&
    Array.isArray(value.warnings) &&
    /^-?\d{1,40}$/.test(
      value.sol?.deltaLamports ?? ""
    ) &&
    /^\d{1,40}$/.test(
      value.sol?.walletFeeLamports ?? ""
    ) &&
    /^\d{1,40}$/.test(
      value.token?.beforeRaw ?? ""
    ) &&
    /^\d{1,40}$/.test(
      value.token?.afterRaw ?? ""
    ) &&
    /^-?\d{1,40}$/.test(
      value.token?.deltaRaw ?? ""
    ) &&
    (
      value.token.decimals === null ||
      (
        Number.isInteger(value.token.decimals) &&
        value.token.decimals >= 0 &&
        value.token.decimals <= 255
      )
    )
  );
}

export async function readSettlementCache(
  identity: Identity
): Promise<Settlement | null> {
  try {
    const raw = await readFile(
      filename(identity),
      "utf8"
    );

    const record = JSON.parse(raw);

    if (
      record.version !== VERSION ||
      !record.settlement ||
      !matches(record.settlement, identity)
    ) {
      return null;
    }

    return record.settlement;

  } catch {
    return null;
  }
}

export async function saveSettlementCache(
  settlement: Settlement
): Promise<void> {
  if (!matches(settlement, settlement)) {
    throw new Error(
      "UNVERIFIED_SETTLEMENT"
    );
  }

  await mkdir(DIRECTORY, {
    recursive: true,
  });

  const target = filename(settlement);

  const temporary =
    target + "." + randomUUID() + ".tmp";

  try {
    const handle = await open(
      temporary,
      "wx",
      0o600
    );

    try {
      await handle.writeFile(
        JSON.stringify({
          version: VERSION,
          cachedAt: Date.now(),
          settlement,
        }),
        "utf8"
      );

      await handle.sync();

    } finally {
      await handle.close();
    }

    await rename(temporary, target);

  } finally {
    await unlink(temporary).catch(
      () => undefined
    );
  }
}