import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const root = path.join(
  process.cwd(),
  "data",
  "real-trading"
);

async function main() {
  const address = process.argv[2];

  if (
    !address ||
    !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)
  ) {
    throw new Error("INVALID_WALLET_ADDRESS");
  }

  if (!process.argv.includes("--server-stopped")) {
    throw new Error("STOP_ALL_SERVICES_FIRST");
  }

  const filename = path.join(
    root,
    "operation-locks",
    `${address}.lock`
  );

  const content = await fs.readFile(
    filename,
    "utf8"
  );

  const lock = JSON.parse(content);

  if (
    lock.address !== address ||
    typeof lock.lockId !== "string" ||
    !["execute", "recover"].includes(lock.operation) ||
    !Number.isSafeInteger(lock.pid) ||
    lock.pid <= 0
  ) {
    throw new Error("INVALID_LOCK_RECORD");
  }

  let stopped = false;

  try {
    process.kill(lock.pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") {
      stopped = true;
    }
  }

  if (!stopped) {
    throw new Error(
      "LOCK_PROCESS_RUNNING_OR_UNKNOWN"
    );
  }

  console.log("Wallet:", address);
  console.log("Operation:", lock.operation);
  console.log("Previous process stopped:", stopped);

  if (!process.argv.includes("--apply")) {
    console.log("DRY RUN - NO FILES CHANGED");
    return;
  }

  const archive = path.join(
    root,
    "operation-lock-archive"
  );

  await fs.mkdir(archive, {
    recursive: true,
  });

  const latest = await fs.readFile(
    filename,
    "utf8"
  );

  if (latest !== content) {
    throw new Error("LOCK_CHANGED");
  }

  await fs.rename(
    filename,
    path.join(
      archive,
      `${address}-${randomUUID()}.json`
    )
  );

  console.log("OPERATION LOCK ARCHIVED");
  console.log("Wallet locks preserved");
  console.log("Order records preserved");
  console.log("Transactions submitted: 0");
  console.log("Helius RPC requests: 0");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});