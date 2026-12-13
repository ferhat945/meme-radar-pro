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
  'const VERSION = "3.0.8";',
  'const VERSION = "3.0.9";'
);

replace(
  'import { verifyEconomics } from "./economics";',
  'import { verifyEconomics } from "./economics";\nimport { inspectSellOutput } from "./sell-output";'
);

replace(
  '  let simulationPassed = false;',
  `  let simulationPassed = false;

  let sellOutput:
    ReturnType<typeof inspectSellOutput> | null = null;`
);

replace(
  '    if (!economics?.passed) {',
  `    if (
      input.side === "sell" &&
      simulationPassed &&
      input.minimumOutAmount &&
      preSolLamports !== null &&
      postSolLamports !== null &&
      feeLamports !== null
    ) {
      sellOutput = inspectSellOutput({
        address,
        minimumOutAmount: input.minimumOutAmount,
        preSolLamports,
        postSolLamports,
        feeLamports,
        innerInstructions: simulation?.innerInstructions ?? [],
      });
    }

    if (!economics?.passed) {`
);

replace(
  '    tokenSnapshot,\n    economics,',
  '    tokenSnapshot,\n    economics,\n    sellOutput,'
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
  "v363-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), { recursive: true });
fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

console.log("===== V3.6.3 INTEGRATION =====");
console.log("SELL OUTPUT INSPECTOR: CONNECTED");
console.log("MODE: OBSERVATION ONLY");
console.log("EXISTING SECURITY CHECKS: PRESERVED");
console.log("ADDITIONAL RPC REQUESTS: 0");
console.log("LIVE EXECUTION: DISABLED");
console.log("Backup:", backup);
