import fs from "node:fs";
import path from "node:path";

const file = "app/api/real-trading/simulation.ts";

const original = fs.readFileSync(file, "utf8");
let source = original.replace(/\r\n/g, "\n");

function patch(before, after) {
  if (source.split(before).length !== 2) {
    throw new Error("PATCH_TARGET_INVALID: " + before);
  }

  source = source.replace(before, after);
}

if (!fs.existsSync("app/api/real-trading/sell-accounting.ts")) {
  throw new Error("SELL_ACCOUNTING_MODULE_MISSING");
}

patch(
  'import { verifyEconomics } from "./economics";',
  `import { verifyEconomics } from "./economics";
import { calculateSellAccounting } from "./sell-accounting";`
);

patch(
  'const VERSION = "3.0.6";',
  'const VERSION = "3.0.7";'
);

patch(
  '  let accountKeys: string[] = [];',
  `  let sellAccounting:
    ReturnType<typeof calculateSellAccounting> | null = null;

  let accountKeys: string[] = [];`
);

patch(
  '        reasons.push(...economics.reasons);',
  `        reasons.push(...economics.reasons);

        if (input.side === "sell") {
          sellAccounting = calculateSellAccounting({
            walletDeltaLamports:
              economics.solDeltaLamports,

            networkFeeLamports:
              feeLamports,

            ownedTokenLamportDelta:
              tokenSnapshot.ownedTokenLamportDelta,

            minimumOutAmount:
              input.minimumOutAmount,
          });

          reasons.push(...sellAccounting.reasons);

          if (tokenSnapshot.nativeAccountChanged) {
            warnings.push(
              "NATIVE_TOKEN_ACCOUNT_REQUIRES_REVIEW"
            );
          }

          if (tokenSnapshot.extendedAccountPresent) {
            warnings.push(
              "TOKEN_2022_EXTENSIONS_REQUIRE_REVIEW"
            );
          }

          warnings.push(
            "GROSS_SWAP_OUTPUT_NOT_INDEPENDENTLY_VERIFIED"
          );
        }`
);

patch(
  '    if (!economics?.passed) {',
  `    if (
      input.side === "sell" &&
      !sellAccounting?.passed
    ) {
      reasons.push(
        "SELL_ACCOUNTING_VALIDATION_NOT_PASSED"
      );
    }

    if (!economics?.passed) {`
);

patch(
  `    tokenSnapshot,
    economics,
    accountSnapshotSlot,`,
  `    tokenSnapshot,
    economics,
    sellAccounting,

    sellAccountingPassed:
      input.side === "sell"
        ? sellAccounting?.passed === true
        : null,

    grossSwapOutputVerified: false,

    accountSnapshotSlot,`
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
  "v357-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

console.log("");
console.log("====================================");
console.log("MEME RADAR PRO V3.5.7");
console.log("SELL ACCOUNTING INTEGRATION: ACTIVE");
console.log("RENT ADJUSTED VALIDATION: ACTIVE");
console.log("EXISTING ECONOMIC CHECKS: PRESERVED");
console.log("SNAPSHOT SLOT PROTECTION: PRESERVED");
console.log("ADDITIONAL HELIUS REQUESTS: 0");
console.log("GROSS OUTPUT VERIFICATION: PENDING");
console.log("LIVE EXECUTION: DISABLED");
console.log("====================================");
console.log("Backup:", backup);
