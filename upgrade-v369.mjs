import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");
let source = original.replace(/\r\n/g, "\n");

const start = source.indexOf("async function rpc(");
const end = source.indexOf(
  "export async function simulatePreparedTransaction(",
  start
);

if (start < 0 || end < 0) {
  throw new Error("RPC_FUNCTION_NOT_FOUND");
}

if (!source.includes('const VERSION = "3.1.2";')) {
  throw new Error("UNEXPECTED_VERSION");
}

const replacement = `async function rpc(
  method: string,
  params: unknown[]
) {
  const rpcUrl = process.env.SOLANA_RPC_URL;

  if (!rpcUrl) {
    throw new Error("SOLANA_RPC_URL_MISSING");
  }

  const deadline = Date.now() + RPC_TIMEOUT_MS;

  for (let attempt = 0; attempt < 3; attempt++) {
    const remaining = deadline - Date.now();

    if (remaining <= 0) {
      throw new Error("RPC_DEADLINE_EXCEEDED");
    }

    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(remaining),
    });

    const data = await response.json();

    if (
      response.ok &&
      !data.error &&
      data.result !== undefined
    ) {
      return data.result;
    }

    const retryable =
      response.ok &&
      data.error?.code === -32016 &&
      (
        method === "simulateTransaction" ||
        method === "getMultipleAccounts"
      );

    if (retryable && attempt < 2) {
      await new Promise(resolve =>
        setTimeout(resolve, 200 * (attempt + 1))
      );

      continue;
    }

    throw new Error(
      "RPC_" +
      method.toUpperCase() +
      "_FAILED_HTTP_" +
      response.status +
      "_CODE_" +
      (
        typeof data.error?.code === "number"
          ? data.error.code
          : "UNKNOWN"
      )
    );
  }

  throw new Error("RPC_RETRY_EXHAUSTED");
}

`;

source =
  source.slice(0, start) +
  replacement +
  source.slice(end);

source = source.replace(
  'const VERSION = "3.1.2";',
  'const VERSION = "3.1.3";'
);

const backup = path.join(
  "backups",
  "v369-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

try {
  execSync("npx tsc --noEmit", {
    stdio: "inherit"
  });

  execSync(
    "npx eslint app/api/real-trading/simulation.ts",
    { stdio: "inherit" }
  );
} catch {
  fs.writeFileSync(file, original, "utf8");

  throw new Error(
    "VALIDATION_FAILED_BACKUP_RESTORED"
  );
}

console.log("===== V3.6.9 INSTALLED =====");
console.log("RPC -32016 RETRY: ENABLED");
console.log("MAX RETRIES PER CALL: 2");
console.log("RPC DEADLINE: 8000 MS");
console.log("MINIMUM SLOT PROTECTION: PRESERVED");
console.log("TYPESCRIPT: PASSED");
console.log("ESLINT: PASSED");
console.log("Backup:", backup);
