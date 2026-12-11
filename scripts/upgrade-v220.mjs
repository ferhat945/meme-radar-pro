
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const FILE =
  "app/api/real-trading/order/route.ts";

const original = fs.readFileSync(
  FILE,
  "utf8"
);

const BACKUP = path.join(
  "backups",
  `v220-${Date.now()}`
);

function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) {
    throw new Error(
      "Unique block not found: " + from
    );
  }

  return source.replace(from, to);
}

try {
  fs.mkdirSync(BACKUP, {
    recursive: true,
  });

  fs.writeFileSync(
    path.join(BACKUP, "order-route.ts.bak"),
    original
  );

  let source = original;

  source = replaceOnce(
    source,
    'const VERSION = "2.1.8";',
    `import {
  checkWalletOrders,
} from "../wallet-guard";

const VERSION = "2.2.0";`
  );

  source = replaceOnce(
    source,
    "    const safety =",
    `    const walletGuard =
      await checkWalletOrders(address);

    if (!walletGuard.passed) {
      return respond({
        success: false,
        error: "WALLET_ORDER_UNRESOLVED",
        walletGuard,
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 409);
    }

    const safety =`
  );

  fs.writeFileSync(
    FILE,
    source,
    "utf8"
  );

  execSync(
    "npx tsc --noEmit",
    { stdio: "inherit" }
  );

  console.log(
    "\\nV2.2.0 INSTALL SUCCESS"
  );

  console.log(
    "Unresolved order preparation guard: ENABLED"
  );

  console.log(
    "Wallet lock module: INSTALLED"
  );

  console.log(
    "Real execution: DISABLED"
  );

  console.log(
    "Additional Helius RPC requests: 0"
  );

  console.log(
    "Opportunity engine: UNCHANGED"
  );

  console.log(
    "Paper trading: UNCHANGED"
  );

} catch (error) {
  fs.writeFileSync(
    FILE,
    original,
    "utf8"
  );

  console.error(
    "INSTALL FAILED:",
    error.message
  );

  console.log(
    "Original order route restored."
  );

  process.exitCode = 1;
}
