import fs from "node:fs";
import path from "node:path";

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
  'const VERSION = "3.0.9";',
  'const VERSION = "3.1.0";'
);

replace(
  'import { inspectSellOutput } from "./sell-output";',
  'import { inspectSellOutput } from "./sell-output";\nimport { verifyWsolClosure } from "./wsol-closure";'
);

replace(
  '  let simulationPassed = false;',
  `  let simulationPassed = false;

  let wsolClosure:
    ReturnType<typeof verifyWsolClosure> | null = null;`
);

replace(
  '    if (!economics?.passed) {',
  `    if (
      input.side === "sell" &&
      simulationPassed &&
      sellOutput?.candidatePassed
    ) {
      wsolClosure = verifyWsolClosure({
        transaction: input.transaction,
        address,
        accountKeys,
        temporaryAccounts: sellOutput.temporaryAccounts,
      });
    }

    if (!economics?.passed) {`
);

replace(
  '    sellOutput,',
  `    sellOutput,
    wsolClosure,

    sellOutputCandidatePassed:
      sellOutput?.candidatePassed === true &&
      wsolClosure?.passed === true,`
);

const execute = fs.readFileSync(
  "app/api/real-trading/execute/route.ts",
  "utf8"
);

if (!execute.includes("const EXECUTION_READY = false;")) {
  throw new Error("LIVE_EXECUTION_GATE_NOT_SAFE");
}

const backup = path.join(
  "backups",
  "v364-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

console.log("===== V3.6.4 INTEGRATION =====");
console.log("WSOL CLOSURE CHECK: CONNECTED");
console.log("SELL OUTPUT CHECK: CONNECTED");
console.log("MODE: OBSERVATION ONLY");
console.log("ADDITIONAL RPC REQUESTS: 0");
console.log("LIVE EXECUTION: DISABLED");
console.log("Backup:", backup);
