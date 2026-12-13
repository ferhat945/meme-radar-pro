import fs from "node:fs";
import path from "node:path";

const files = {
  wallet: "app/api/real-trading/wallet-guard.ts",
  recover: "app/api/real-trading/recover/route.ts",
  store: "app/api/real-trading/order-store.ts",
  execute: "app/api/real-trading/execute/route.ts"
};

const originals = {};
const sources = {};

for (const [key, file] of Object.entries(files)) {
  originals[key] = fs.readFileSync(file, "utf8");
  sources[key] = originals[key].replace(/\r\n/g, "\n");
}

function patch(key, before, after) {
  if (!sources[key].includes(before)) {
    throw new Error(
      "PATCH_TARGET_NOT_FOUND: " + key + " " + before
    );
  }

  sources[key] = sources[key].replace(before, after);
}

// ========================================
// WALLET LOCK RECOVERY
// ========================================

patch(
  "wallet",
  '  const handle = await open(filename, "r");',
  `  let handle;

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
  }`
);

patch(
  "wallet",
  `  await unlink(filename);

  return {
    released: true,`,
  `  try {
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
    released: true,`
);

// ========================================
// RECOVERY ENGINE
// ========================================

patch(
  "recover",
  'const VERSION = "3.0.0";',
  'const VERSION = "3.0.1";'
);

patch(
  "recover",
  'const recovering = new Set<string>();',
  `const recovering = new Set<string>();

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
}`
);

patch(
  "recover",
  `        order: publicOrder(order),
        status: order.status,
        retryAllowed: false,
        heliusRpcRequests: 0,`,
  `        order: publicOrder(order),
        status: order.status,
        resolved: true,
        ...await recoverTerminalLock(address, orderId),
        retryAllowed: false,
        heliusRpcRequests: 0,`
);

patch(
  "recover",
  `        order: publicOrder(latest),
        status: latest.status,
        retryAllowed: false,
        heliusRpcRequests: 1,`,
  `        order: publicOrder(latest),
        status: latest.status,
        resolved: true,
        ...await recoverTerminalLock(address, orderId),
        retryAllowed: false,
        heliusRpcRequests: 1,`
);

// ========================================
// SIGNATURE TEST ORDER ISOLATION
// ========================================

patch(
  "store",
  'const VERSION = "2.1.5";',
  'const VERSION = "2.1.6";'
);

patch(
  "store",
  '  status: OrderStatus;',
  `  status: OrderStatus;

  mode?: "signature-test" | "live";`
);

patch(
  "store",
  '    status: "prepared",',
  `    status: "prepared",

    mode: "signature-test",`
);

patch(
  "store",
  '    status: order.status,',
  `    status: order.status,

    mode: order.mode ?? "signature-test",`
);

// ========================================
// EXECUTION PROTECTION
// ========================================

patch(
  "execute",
  'const VERSION = "2.3.2";',
  'const VERSION = "2.3.3";'
);

patch(
  "execute",
  '    if (order.status !== "prepared") {',
  `    if (order.mode !== "live") {
      return respond({
        success: false,
        error: "SIGNATURE_TEST_ORDER_NOT_EXECUTABLE",
        executionEnabled: false,
        realTradeExecuted: false,
        retryAllowed: false,
        version: VERSION,
      }, 403);
    }

    if (order.status !== "prepared") {`
);

if (
  !sources.execute.includes(
    "const EXECUTION_READY = false;"
  )
) {
  throw new Error("EXECUTION_GATE_NOT_SAFE");
}

// ========================================
// BACKUP AND INSTALL
// ========================================

const backupDir = path.join(
  "backups",
  "v355-" + Date.now()
);

for (const [key, file] of Object.entries(files)) {
  const backup = path.join(backupDir, file);

  fs.mkdirSync(path.dirname(backup), {
    recursive: true
  });

  fs.writeFileSync(
    backup,
    originals[key],
    "utf8"
  );
}

for (const [key, file] of Object.entries(files)) {
  fs.writeFileSync(
    file,
    sources[key],
    "utf8"
  );

  console.log("UPDATED:", file);
}

console.log("");
console.log("====================================");
console.log("MEME RADAR PRO V3.5.5");
console.log("TERMINAL ORDER LOCK RECOVERY: ACTIVE");
console.log("IDEMPOTENT LOCK RELEASE: ACTIVE");
console.log("FOREIGN LOCK PROTECTION: PRESERVED");
console.log("SIGNATURE TEST ISOLATION: ACTIVE");
console.log("LEGACY ORDER EXECUTION: BLOCKED");
console.log("LIVE EXECUTION: DISABLED");
console.log("====================================");
console.log("Backup:", backupDir);
