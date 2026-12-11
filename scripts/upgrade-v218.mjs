
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const VERSION = "2.1.8";

const ROOT = process.cwd();

const BACKUP = path.join(
  ROOT,
  "backups",
  `v218-${Date.now()}`
);

const ORDER_FILE =
  "app/api/real-trading/order/route.ts";

const EXECUTE_FILE =
  "app/api/real-trading/execute/route.ts";

const SIMULATION_FILE =
  "app/api/real-trading/simulation.ts";

const originals = new Map();

function read(file) {
  return fs.readFileSync(
    path.join(ROOT, file),
    "utf8"
  );
}

function backup(file) {
  const content = read(file);

  originals.set(file, content);

  const destination = path.join(
    BACKUP,
    file
  );

  fs.mkdirSync(
    path.dirname(destination),
    { recursive: true }
  );

  fs.writeFileSync(
    destination,
    content,
    "utf8"
  );
}

function replaceOnce(
  source,
  search,
  replacement,
  label
) {
  const first = source.indexOf(search);

  if (first === -1) {
    throw new Error(
      `Block not found: ${label}`
    );
  }

  if (
    source.indexOf(
      search,
      first + search.length
    ) !== -1
  ) {
    throw new Error(
      `Multiple blocks found: ${label}`
    );
  }

  return source.replace(
    search,
    replacement
  );
}

function write(file, content) {
  fs.writeFileSync(
    path.join(ROOT, file),
    content,
    "utf8"
  );
}

try {
  console.log(
    `\nMEME RADAR PRO V${VERSION}`
  );

  console.log(
    "SIMULATION API INTEGRATION\n"
  );

  if (
    !fs.existsSync(
      path.join(ROOT, SIMULATION_FILE)
    )
  ) {
    throw new Error(
      "simulation.ts is missing"
    );
  }

  backup(ORDER_FILE);
  backup(EXECUTE_FILE);

  let order = read(ORDER_FILE);

  order = replaceOnce(
    order,
    'const VERSION = "2.1.6";',
    `const VERSION = "${VERSION}";`,
    "Order version"
  );

  order = replaceOnce(
    order,
    'import { checkBuySafety } from "../safety";',
    `import { checkBuySafety } from "../safety";

import {
  simulatePreparedTransaction,
} from "../simulation";`,
    "Simulation import"
  );

  order = replaceOnce(
    order,
    "    const storedOrder = await createOrder({",
    `    // Blockchain simulation before storage.

    const simulation =
      await simulatePreparedTransaction({
        transaction: order.transaction,
        address,
        side,
        inAmount: order.inAmount,
      });

    if (!simulation.passed) {
      return respond({
        success: false,
        error: "TRANSACTION_SIMULATION_FAILED",
        simulation,
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 422);
    }

    if (Date.now() >= expiresAt) {
      return respond({
        success: false,
        error: "ORDER_EXPIRED_AFTER_SIMULATION",
        simulation,
        transactionReady: false,
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, 422);
    }

    const storedOrder = await createOrder({`,
    "Preparation simulation"
  );

  order = replaceOnce(
    order,
    "      transactionEconomicsVerified: false,",
    `      simulation,

      simulationPassed:
        simulation.passed,

      transactionEconomicsVerified: false,`,
    "Simulation response"
  );

  let execute = read(EXECUTE_FILE);

  execute = replaceOnce(
    execute,
    'const VERSION = "2.1.6";',
    `const VERSION = "${VERSION}";`,
    "Execute version"
  );

  execute = replaceOnce(
    execute,
    'const EXECUTION_READY = false;',
    `const EXECUTION_READY = false;

// Execution remains disabled until
// economic validation and recovery
// are fully integrated.`,
    "Execution protection"
  );

  execute = replaceOnce(
    execute,
    'const VERSION = "2.1.8";',
    `import {
  simulatePreparedTransaction,
} from "../simulation";

const VERSION = "2.1.8";`,
    "Execute simulation import"
  );

  execute = replaceOnce(
    execute,
    "    const claimed = await claimOrder(orderId);",
    `    const simulation =
      await simulatePreparedTransaction({
        transaction: order.transaction,
        address: order.address,
        side: order.side,
        inAmount: order.inAmount,
      });

    if (!simulation.passed) {
      return respond({
        success: false,
        error: "FINAL_SIMULATION_FAILED",
        simulation,
        realTradeExecuted: false,
        retryAllowed: false,
        version: VERSION,
      }, 422);
    }

    if (Date.now() >= order.expiresAt) {
      return respond({
        success: false,
        error: "ORDER_EXPIRED",
        realTradeExecuted: false,
        retryAllowed: false,
        version: VERSION,
      }, 422);
    }

    const claimed = await claimOrder(orderId);`,
    "Final execution simulation"
  );

  write(ORDER_FILE, order);
  write(EXECUTE_FILE, execute);

  console.log("[OK] Order API updated");
  console.log("[OK] Execute API updated");

  console.log(
    "[OK] Real execution remains disabled"
  );

  console.log(
    "\nRunning TypeScript validation...\n"
  );

  execSync(
    "npx tsc --noEmit",
    {
      cwd: ROOT,
      stdio: "inherit",
    }
  );

  console.log(
    "\n======================================"
  );

  console.log(
    `V${VERSION} INSTALL SUCCESS`
  );

  console.log(
    "======================================"
  );

  console.log(
    "Preparation simulation: ENABLED"
  );

  console.log(
    "Final simulation code: INSTALLED"
  );

  console.log(
    "Real trading: DISABLED"
  );

  console.log(
    "Existing opportunity engine: UNCHANGED"
  );

  console.log(
    "Paper trading: UNCHANGED"
  );

  console.log(
    "Background RPC requests added: 0"
  );

  console.log(
    `Backup: ${BACKUP}`
  );

} catch (error) {
  console.error(
    "\nINSTALL FAILED:",
    error.message
  );

  for (
    const [file, content] of originals
  ) {
    write(file, content);
  }

  console.log(
    "Original files restored."
  );

  process.exitCode = 1;
}
