
import "server-only";

import {
  mkdir,
  readFile,
  writeFile,
  rename,
  open,
} from "node:fs/promises";

import path from "node:path";

import {
  randomUUID,
  createHash,
} from "node:crypto";

const VERSION = "2.1.7";

const STORE_DIR = path.join(
  process.cwd(),
  "data",
  "real-trading",
  "orders"
);

export type OrderStatus =
  | "prepared"
  | "submitting"
  | "pending"
  | "confirmed"
  | "failed"
  | "unknown"
  | "expired";

export type StoredOrder = {
  id: string;

  requestId: string;

  address: string;
  mint: string;

  side: "buy" | "sell";

  inputMint: string;
  outputMint: string;

  inAmount: string;
  outAmount: string;
  minimumOutAmount: string;

  transaction: string;
  transactionHash: string;

  status: OrderStatus;

  mode?: "signature-test" | "live";

  signature: string | null;
  error: string | null;

  createdAt: number;
  updatedAt: number;
  expiresAt: number;

  submittedAt: number | null;
  confirmedAt: number | null;

  version: string;
};

export type NewOrder = Pick<
  StoredOrder,
  | "requestId"
  | "address"
  | "mint"
  | "side"
  | "inputMint"
  | "outputMint"
  | "inAmount"
  | "outAmount"
  | "minimumOutAmount"
  | "transaction"
  | "expiresAt"
> & {
  mode?: "signature-test" | "live";
};

function validId(id: string) {
  return (
    typeof id === "string" &&
    /^[a-f0-9-]{36}$/.test(id)
  );
}

function orderPath(id: string) {
  if (!validId(id)) {
    throw new Error("INVALID_ORDER_ID");
  }

  return path.join(
    STORE_DIR,
    `${id}.json`
  );
}

function hashTransaction(
  transaction: string
) {
  return createHash("sha256")
    .update(
      Buffer.from(transaction, "base64")
    )
    .digest("hex");
}

async function ensureDirectory() {
  await mkdir(STORE_DIR, {
    recursive: true,
  });
}

async function saveOrder(
  order: StoredOrder
) {
  await ensureDirectory();

  const destination =
    orderPath(order.id);

  const temporary =
    destination +
    "." +
    randomUUID() +
    ".tmp";

  await writeFile(
    temporary,
    JSON.stringify(order, null, 2),
    {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    }
  );

  const handle = await open(temporary, "r+");

  try {
    await handle.sync();
  } finally {
    await handle.close();
  }

  await rename(temporary, destination);
}

export async function createOrder(
  input: NewOrder
): Promise<StoredOrder> {
  const now = Date.now();

  if (
    !Number.isFinite(input.expiresAt) ||
    input.expiresAt <= now
  ) {
    throw new Error("ORDER_EXPIRED");
  }

  if (
    typeof input.transaction !== "string" ||
    !input.transaction ||
    input.transaction.length > 10000
  ) {
    throw new Error("INVALID_TRANSACTION");
  }

  if (
    typeof input.requestId !== "string" ||
    !input.requestId
  ) {
    throw new Error("INVALID_REQUEST_ID");
  }

  const order: StoredOrder = {
    ...input,

    id: randomUUID(),

    transactionHash:
      hashTransaction(input.transaction),

    status: "prepared",

    mode: input.mode ?? "signature-test",

    signature: null,
    error: null,

    createdAt: now,
    updatedAt: now,

    submittedAt: null,
    confirmedAt: null,

    version: VERSION,
  };

  await saveOrder(order);

  return order;
}

export async function getOrder(
  id: string
): Promise<StoredOrder | null> {
  const filename = orderPath(id);

  try {
    const content = await readFile(
      filename,
      "utf8"
    );

    const order =
      JSON.parse(content) as StoredOrder;

    if (
      order.id !== id ||
      typeof order.transaction !== "string" ||
      hashTransaction(order.transaction) !==
        order.transactionHash
    ) {
      throw new Error("ORDER_INTEGRITY_FAILED");
    }

    return order;

  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code ===
      "ENOENT"
    ) {
      return null;
    }

    throw error;
  }
}

// Caller must hold the wallet operation lock.
export async function expireUnsubmittedOrder(
  id: string,
  address: string
): Promise<StoredOrder> {
  const order = await getOrder(id);

  if (!order || order.address !== address) {
    throw new Error("ORDER_MISMATCH");
  }

  if (
    !["prepared", "expired"].includes(order.status) ||
    order.signature !== null ||
    order.submittedAt !== null ||
    order.confirmedAt !== null
  ) {
    throw new Error("SUBMISSION_STATE_UNCERTAIN");
  }

  try {
    await readFile(orderPath(id) + ".submit.lock");
    throw new Error("SUBMISSION_LOCK_EXISTS");
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== "ENOENT"
    ) {
      throw error;
    }
  }

  if (order.status === "prepared") {
    order.status = "expired";
    order.error = "RECOVERED_BEFORE_SUBMISSION";
    order.updatedAt = Date.now();

    await saveOrder(order);
  }

  return order;
}

export async function claimOrder(
  id: string,
  signature: string
): Promise<StoredOrder> {
  await ensureDirectory();

  const filename = orderPath(id);

  const lockPath =
    filename + ".submit.lock";

  let lock;

  try {
    lock = await open(
      lockPath,
      "wx",
      0o600
    );

  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code ===
      "EEXIST"
    ) {
      throw new Error(
        "ORDER_ALREADY_CLAIMED"
      );
    }

    throw error;
  }

  try {
    await lock.writeFile(
      JSON.stringify({
        id,
        claimedAt: Date.now(),
        pid: process.pid,
      })
    );

    await lock.sync();

  } finally {
    await lock.close();
  }

  const order = await getOrder(id);

  if (!order) {
    throw new Error("ORDER_NOT_FOUND");
  }

  if (order.status !== "prepared") {
    throw new Error(
      "ORDER_ALREADY_PROCESSED"
    );
  }

  if (Date.now() >= order.expiresAt) {
    order.status = "expired";
    order.updatedAt = Date.now();

    await saveOrder(order);

    throw new Error("ORDER_EXPIRED");
  }

  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) {
    throw new Error("INVALID_SIGNATURE");
  }

  order.signature = signature;
  order.status = "submitting";
  order.submittedAt = Date.now();
  order.updatedAt = Date.now();

  await saveOrder(order);

  // Submission locks are deliberately retained.
  // Ambiguous submissions must never be retried
  // automatically.

  return order;
}

const ALLOWED_TRANSITIONS:
  Record<OrderStatus, OrderStatus[]> = {

    prepared: [
      "expired",
    ],

    submitting: [
      "pending",
      "confirmed",
      "failed",
      "unknown",
    ],

    pending: [
      "pending",
      "confirmed",
      "failed",
      "unknown",
    ],

    unknown: [
      "pending",
      "confirmed",
      "failed",
      "unknown",
    ],

    confirmed: [],
    failed: [],
    expired: [],
  };

export async function updateOrderResult(
  id: string,

  result: {
    status:
      | "pending"
      | "confirmed"
      | "failed"
      | "unknown";

    signature: string | null;
    error: string | null;
  }
): Promise<StoredOrder> {
  const order = await getOrder(id);

  if (!order) {
    throw new Error("ORDER_NOT_FOUND");
  }

  if (
    !ALLOWED_TRANSITIONS[order.status]
      .includes(result.status)
  ) {
    throw new Error(
      "INVALID_ORDER_STATUS_TRANSITION"
    );
  }

  if (
    order.signature &&
    result.signature &&
    order.signature !== result.signature
  ) {
    throw new Error(
      "ORDER_SIGNATURE_MISMATCH"
    );
  }

  const signature =
    result.signature ??
    order.signature;

  if (
    signature &&
    !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/
      .test(signature)
  ) {
    throw new Error("INVALID_SIGNATURE");
  }

  if (
    result.status === "confirmed" &&
    !signature
  ) {
    throw new Error(
      "CONFIRMED_SIGNATURE_MISSING"
    );
  }

  order.status = result.status;
  order.signature = signature;
  order.error = result.error;
  order.updatedAt = Date.now();

  if (result.status === "confirmed") {
    order.confirmedAt = Date.now();
  }

  await saveOrder(order);

  return order;
}

export function publicOrder(
  order: StoredOrder
) {
  return {
    id: order.id,

    address: order.address,
    mint: order.mint,
    side: order.side,

    inputMint: order.inputMint,
    outputMint: order.outputMint,

    inAmount: order.inAmount,
    outAmount: order.outAmount,

    minimumOutAmount:
      order.minimumOutAmount,

    status: order.status,

    mode: order.mode ?? "signature-test",
    signature: order.signature,
    error: order.error,

    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    expiresAt: order.expiresAt,

    submittedAt: order.submittedAt,
    confirmedAt: order.confirmedAt,

    version: order.version,
  };
}
