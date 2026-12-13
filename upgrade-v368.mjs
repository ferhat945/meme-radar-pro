import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");
let source = original.replace(/\r\n/g, "\n");

function replace(before, after) {
  if (source.split(before).length !== 2) {
    throw new Error("TARGET_NOT_UNIQUE: " + before);
  }

  source = source.replace(before, after);
}

replace(
  'const VERSION = "3.1.1";',
  'const VERSION = "3.1.2";'
);

replace(
  '  let atomicBalanceVerified = false;',
  `  let atomicBalanceVerified = false;
  let simulatedWsolClosureVerified = false;`
);

replace(
  '    if (!economics?.passed) {',
  `    if (
      input.side === "sell" &&
      simulationPassed &&
      atomicBalanceVerified &&
      solSnapshotPassed &&
      accountSnapshotSlot === simulationSlot &&
      sellOutput?.candidatePassed === true &&
      wsolClosure?.passed === true
    ) {
      const temporaryAccounts =
        sellOutput.temporaryAccounts;

      const before = accountResult?.value;
      const after = simulation?.accounts;
      const preBalances = simulation?.preBalances;
      const postBalances = simulation?.postBalances;

      simulatedWsolClosureVerified =
        temporaryAccounts.length > 0 &&
        Array.isArray(before) &&
        Array.isArray(after) &&
        Array.isArray(preBalances) &&
        Array.isArray(postBalances) &&
        before.length === accountKeys.length &&
        after.length === accountKeys.length &&
        preBalances.length === accountKeys.length &&
        postBalances.length === accountKeys.length &&
        temporaryAccounts.every(account => {
          const index = accountKeys.indexOf(account);

          return (
            index >= 0 &&
            account !== address &&
            before[index] === null &&
            after[index] === null &&
            preBalances[index] === 0 &&
            postBalances[index] === 0 &&
            wsolClosure?.closedAccounts.includes(account)
          );
        });
    }

    if (
      input.side === "sell" &&
      !simulatedWsolClosureVerified
    ) {
      warnings.push("SIMULATED_WSOL_CLOSURE_NOT_VERIFIED");
    }

    if (!economics?.passed) {`
);

replace(
  '    atomicBalanceVerified,',
  `    atomicBalanceVerified,
    simulatedWsolClosureVerified,

    sellOutputSafetyPassed:
      input.side === "sell" &&
      simulatedWsolClosureVerified &&
      sellOutput?.candidatePassed === true &&
      wsolClosure?.passed === true &&
      economics?.passed === true &&
      reasons.length === 0,`
);

const execute = fs.readFileSync(
  "app/api/real-trading/execute/route.ts",
  "utf8"
);

if (!execute.includes("const EXECUTION_READY = false;")) {
  throw new Error("EXECUTION_GATE_NOT_SAFE");
}

const backup = path.join(
  "backups",
  "v368-" + Date.now(),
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
  throw new Error("VALIDATION_FAILED_BACKUP_RESTORED");
}

console.log("===== V3.6.8 INSTALLED =====");
console.log("WSOL PRE ACCOUNT CHECK: ENABLED");
console.log("WSOL POST ACCOUNT CHECK: ENABLED");
console.log("WSOL LAMPORT CHECK: ENABLED");
console.log("SELL SAFETY RESULT: ENABLED");
console.log("ADDITIONAL RPC REQUESTS: 0");
console.log("TYPESCRIPT: PASSED");
console.log("ESLINT: PASSED");
console.log("LIVE EXECUTION: DISABLED");
console.log("Backup:", backup);
