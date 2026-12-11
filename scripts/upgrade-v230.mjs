import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const ROOT = "app/api/real-trading";

const EXECUTE = `${ROOT}/execute/route.ts`;
const GUARD = `${ROOT}/wallet-guard.ts`;

const BACKUP = path.join(
  "backups",
  `v230-${Date.now()}`
);

const originals = new Map();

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

  for (const file of [EXECUTE, GUARD]) {
    const source = fs.readFileSync(
      file,
      "utf8"
    );

    originals.set(file, source);

    fs.writeFileSync(
      path.join(
        BACKUP,
        file.replaceAll("/", "-") + ".bak"
      ),
      source
    );
  }

  let guard = originals.get(GUARD)
    .replace(/\r\n/g, "\n");

  guard = replaceOnce(
    guard,
    "  unlink,",
    "  unlink,\n  access,"
  );

  guard = replaceOnce(
    guard,
    "  const files = await readdir(DIRECTORY);",
    `  let walletLocked = false;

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

  const files = await readdir(DIRECTORY);`
  );

  guard = replaceOnce(
    guard,
    `    passed:
      readErrors === 0 &&`,
    `    walletLocked,

    passed:
      !walletLocked &&
      readErrors === 0 &&`
  );

  let execute = originals.get(EXECUTE)
    .replace(/\r\n/g, "\n");

  execute = replaceOnce(
    execute,
    'const VERSION = "2.1.8";',
    `import {
  checkWalletOrders,
  acquireWalletLock,
  releaseWalletLock,
} from "../wallet-guard";

const VERSION = "2.3.0";`
  );

  execute = replaceOnce(
    execute,
    "    const claimed = await claimOrder(orderId);",
    `    const walletGuard =
      await checkWalletOrders(order.address);

    if (!walletGuard.passed) {
      return respond({
        success: false,
        error: "WALLET_ORDER_UNRESOLVED",
        walletGuard,
        retryAllowed: false,
        version: VERSION,
      }, 409);
    }

    // Persistent exclusive wallet lock.
    // Never remove it automatically
    // when submission status is uncertain.

    await acquireWalletLock(
      order.address,
      order.id
    );

    const claimed = await claimOrder(orderId);`
  );

  execute = replaceOnce(
    execute,
    `    return respond({
      success:
        updated.status === "confirmed",`,
    `    if (
      updated.status === "confirmed" ||
      updated.status === "failed"
    ) {
      await releaseWalletLock(
        updated.address,
        updated.id
      );
    }

    return respond({
      success:
        updated.status === "confirmed",`
  );

  if (
    !execute.includes(
      "const EXECUTION_READY = false;"
    )
  ) {
    throw new Error(
      "Execution safety switch missing"
    );
  }

  fs.writeFileSync(GUARD, guard, "utf8");
  fs.writeFileSync(EXECUTE, execute, "utf8");

  execSync("npx tsc --noEmit", {
    stdio: "inherit",
  });

  console.log(
    "\nV2.3.0 INSTALL SUCCESS"
  );

  console.log(
    "Wallet lock integration: INSTALLED"
  );

  console.log(
    "Duplicate submission guard: INSTALLED"
  );

  console.log(
    "Persistent wallet lock: ENABLED"
  );

  console.log(
    "Automatic submission retry: DISABLED"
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

  console.log(
    "Backup:", BACKUP
  );

} catch (error) {
  for (const [file, source] of originals) {
    fs.writeFileSync(
      file,
      source,
      "utf8"
    );
  }

  console.error(
    "INSTALL FAILED:",
    error.message
  );

  console.log(
    "Original files restored."
  );

  process.exitCode = 1;
}