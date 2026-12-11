import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const FILE = "app/api/real-trading/execute/route.ts";

const original = fs.readFileSync(FILE, "utf8");

const BACKUP = path.join(
  "backups",
  `v231-${Date.now()}`
);

try {
  fs.mkdirSync(BACKUP, { recursive: true });

  fs.writeFileSync(
    path.join(BACKUP, "execute-route.ts.bak"),
    original
  );

  let source = original.replace(/\r\n/g, "\n");

  const oldBlock = `    await acquireWalletLock(
      order.address,
      order.id
    );`;

  const newBlock = `    const walletLock = await acquireWalletLock(
      order.address,
      order.id
    );

    if (!walletLock.acquired) {
      return respond({
        success: false,
        error: "WALLET_LOCK_NOT_ACQUIRED",
        retryAllowed: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 409);
    }`;

  if (source.split(oldBlock).length !== 2) {
    throw new Error("Wallet lock block not found");
  }

  source = source.replace(oldBlock, newBlock);

  source = source.replace(
    'const VERSION = "2.3.0";',
    'const VERSION = "2.3.1";'
  );

  if (!source.includes("const EXECUTION_READY = false;")) {
    throw new Error("Execution safety switch missing");
  }

  fs.writeFileSync(FILE, source, "utf8");

  execSync("npx tsc --noEmit", {
    stdio: "inherit",
  });

  console.log("\nV2.3.1 INSTALL SUCCESS");
  console.log("Exclusive wallet lock check: ENABLED");
  console.log("Duplicate submission prevention: ENABLED");
  console.log("Automatic retry: DISABLED");
  console.log("Real execution: DISABLED");
  console.log("Additional Helius RPC requests: 0");
  console.log("Opportunity engine: UNCHANGED");
  console.log("Paper trading: UNCHANGED");

} catch (error) {
  fs.writeFileSync(FILE, original, "utf8");

  console.error("INSTALL FAILED:", error.message);
  console.log("Original file restored.");

  process.exitCode = 1;
}