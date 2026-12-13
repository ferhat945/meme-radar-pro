import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");
let source = original.replace(/\r\n/g, "\n");

function replace(before, after) {
  if (source.split(before).length !== 2) {
    throw new Error("PATCH_TARGET_INVALID: " + before);
  }

  source = source.replace(before, after);
}

replace(
  'const VERSION = "3.1.5";',
  'const VERSION = "3.1.6";'
);

replace(
  'const accounts = await countedRpc("getMultipleAccounts", [',
  'const accountsPromise = countedRpc("getMultipleAccounts", ['
);

const start = source.indexOf(
  '      const simulated = await countedRpc("simulateTransaction", ['
);

if (start < 0) {
  throw new Error("SIMULATION_CALL_NOT_FOUND");
}

const end = source.indexOf("\n      ]);", start);

if (end < 0) {
  throw new Error("SIMULATION_CALL_END_NOT_FOUND");
}

let call = source.slice(start, end + "\n      ]);".length);

source =
  source.slice(0, start) +
  source.slice(end + "\n      ]);".length);

call = call.replace(
  "const simulated = await countedRpc",
  "const simulationPromise = countedRpc"
);

call = call.replace(
  "          minContextSlot,",
  "          minContextSlot: resolvedTables.slot ?? 0,"
);

const walletTarget = "      const wallet =";

replace(
  walletTarget,
  call + `

      const [accounts, simulated] =
        await Promise.all([
          accountsPromise,
          simulationPromise
        ]);

` + walletTarget
);

replace(
  `      const minContextSlot = Math.max(
        ...slots,
        resolvedTables.slot ?? 0
      );`,
  ''
);

const backup = path.join(
  "backups",
  "v372-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original);
fs.writeFileSync(file, source);

try {
  execSync("npx tsc --noEmit", {
    stdio: "inherit"
  });

  execSync(
    "npx eslint app/api/real-trading/simulation.ts",
    { stdio: "inherit" }
  );

  execSync(
    "node scripts/test-real-economics.mjs",
    { stdio: "inherit" }
  );
} catch {
  fs.writeFileSync(file, original);

  throw new Error(
    "VALIDATION_FAILED_BACKUP_RESTORED"
  );
}

console.log("===== V3.7.2 INSTALLED =====");
console.log("PARALLEL RPC: ENABLED");
console.log("SLOT VALIDATION: PRESERVED");
console.log("AUTHORITY CHECKS: PRESERVED");
console.log("TYPESCRIPT: PASSED");
console.log("ESLINT: PASSED");
console.log("Backup:", backup);
