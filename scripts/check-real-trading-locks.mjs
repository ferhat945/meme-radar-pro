import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.join(
  process.cwd(),
  "data",
  "real-trading"
);

const DIRECTORIES = [
  "operation-locks",
  "wallet-locks",
];

async function inspectLocks() {
  const results = [];

  for (const directory of DIRECTORIES) {
    const folder = path.join(ROOT, directory);

    let files;

    try {
      files = await fs.readdir(folder);
    } catch (error) {
      if (error.code === "ENOENT") {
        continue;
      }

      throw error;
    }

    for (const file of files) {
      if (!file.endsWith(".lock")) {
        continue;
      }

      const filename = path.join(folder, file);

      try {
        const content = JSON.parse(
          await fs.readFile(filename, "utf8")
        );

        let processStatus = "UNKNOWN";

        if (
          Number.isSafeInteger(content.pid) &&
          content.pid > 0
        ) {
          try {
            process.kill(content.pid, 0);
            processStatus = "RUNNING";
          } catch (error) {
            if (error.code === "ESRCH") {
              processStatus = "NOT_RUNNING";
            }
          }
        }

        results.push({
          directory,
          address: content.address ?? null,
          orderId: content.orderId ?? null,
          operation: content.operation ?? null,
          pid: content.pid ?? null,
          processStatus,
          createdAt: content.createdAt ?? null,
          action: "KEEP_LOCK",
        });

      } catch {
        results.push({
          directory,
          file,
          processStatus: "UNKNOWN",
          action: "MANUAL_REVIEW_REQUIRED",
        });
      }
    }
  }

  console.log("\nREAL TRADING LOCK INSPECTOR");
  console.log("===========================");
  console.log("Total locks:", results.length);
  console.table(results);
  console.log("Deleted locks: 0");
  console.log("Helius RPC requests: 0");
  console.log("Transactions submitted: 0");
}

inspectLocks().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});