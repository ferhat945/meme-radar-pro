import fs from "node:fs";
import path from "node:path";

const files = {
  store: "app/api/real-trading/order-store.ts",
  wallet: "app/api/real-trading/wallet-guard.ts",
  recover: "app/api/real-trading/recover/route.ts"
};

const original = {};
const source = {};

for (const [key, file] of Object.entries(files)) {
  original[key] = fs.readFileSync(file, "utf8");
  source[key] = original[key].replace(/\r\n/g, "\n");
}

function patch(key, before, after) {
  if (source[key].split(before).length !== 2) {
    throw new Error("PATCH_TARGET_INVALID: " + key);
  }

  source[key] = source[key].replace(before, after);
}

// ORDER STORE

patch(
  "store",
  'const VERSION = "2.1.6";',
  'const VERSION = "2.1.7";'
);

patch(
  "store",
  "export async function claimOrder(",
  `// Caller must hold the wallet operation lock.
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

export async function claimOrder(`
);

// WALLET GUARD

patch(
  "wallet",
  'import { getOrder } from "./order-store";',
  `import {
  getOrder,
  expireUnsubmittedOrder,
} from "./order-store";`
);

source.wallet += `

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
`;

// RECOVERY ROUTE

patch(
  "recover",
  'const VERSION = "3.0.1";',
  'const VERSION = "3.0.2";'
);

patch(
  "recover",
  `  releaseWalletLock,
} from "../wallet-guard";`,
  `  releaseWalletLock,
  recoverUnsubmittedWalletLock,
} from "../wallet-guard";`
);

patch(
  "recover",
  `    if (
      !["submitting", "pending", "unknown"]
        .includes(order.status)
    ) {`,
  `    if (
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
    ) {`
);

const execute = fs.readFileSync(
  "app/api/real-trading/execute/route.ts",
  "utf8"
);

if (!execute.includes("const EXECUTION_READY = false;")) {
  throw new Error("LIVE_EXECUTION_GATE_NOT_SAFE");
}

const backup = path.join(
  "backups",
  "v359-" + Date.now()
);

for (const [key, file] of Object.entries(files)) {
  const destination = path.join(backup, file);

  fs.mkdirSync(path.dirname(destination), {
    recursive: true
  });

  fs.writeFileSync(destination, original[key], "utf8");
}

for (const [key, file] of Object.entries(files)) {
  fs.writeFileSync(file, source[key], "utf8");
  console.log("UPDATED:", file);
}

console.log("");
console.log("====================================");
console.log("MEME RADAR PRO V3.5.9");
console.log("UNSUBMITTED ORDER RECOVERY: INSTALLED");
console.log("SUBMISSION LOCK PROTECTION: PRESERVED");
console.log("AUTOMATIC RESUBMISSION: DISABLED");
console.log("BUY SELL SIMULATION: UNCHANGED");
console.log("PHANTOM FLOW: UNCHANGED");
console.log("LIVE EXECUTION: DISABLED");
console.log("====================================");
console.log("Backup:", backup);
