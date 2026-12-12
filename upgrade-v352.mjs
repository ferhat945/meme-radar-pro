import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const file = "app/api/real-trading/economics.ts";

const original = fs.readFileSync(file, "utf8");

let source = original.replace(/\r\n/g, "\n");

const start = source.indexOf(
  "      // Muhafazakar kontrol:"
);

const end = source.indexOf(
  "\n    }\n\n    if (",
  start
);

if (start < 0 || end < 0) {
  throw new Error("ECONOMIC_BLOCK_NOT_FOUND");
}

source = source.slice(0, start) + `      // Fee-adjusted wallet delta is an estimate,
      // not independently verified swap output.

      const estimatedGrossOutput =
        solDelta + fee;

      if (fee >= minimumOut) {
        reasons.push(
          "SELL_FEE_EXCEEDS_MINIMUM_OUTPUT"
        );
      }

      if (estimatedGrossOutput < minimumOut) {
        reasons.push(
          "ESTIMATED_GROSS_SOL_BELOW_MINIMUM"
        );
      }

      extraCost = fee;
` + source.slice(end);

source = source.replace(
  'version: "3.0.1"',
  'version: "3.0.2"'
);

const target =
  "    economicLimitsPassed:";

if (!source.includes(target)) {
  throw new Error("RESULT_BLOCK_NOT_FOUND");
}

source = source.replace(
  target,
  `    estimatedGrossSolLamports:
      input.side === "sell"
        ? (solDelta + BigInt(
            /^\\d{1,20}$/.test(input.feeLamports)
              ? input.feeLamports
              : "0"
          )).toString()
        : null,

    grossSwapOutputVerified: false,

    economicLimitsPassed:`
);

const testSource = source
  .replace('import "server-only";', "")
  .replace("export function", "function");

const compiled = ts.transpileModule(
  testSource,
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020
    }
  }
).outputText;

const verify = new Function(
  compiled + "\nreturn verifyEconomics;"
)();

const base = {
  side: "sell",
  inAmount: "56974",
  minimumOutAmount: "987089",
  preSolLamports: "198090396",
  postSolLamports: "199055166",
  preTokenRaw: "56974",
  postTokenRaw: "0",
  feeLamports: "24199",
  preSlot: 480770063,
  simulationSlot: 480770063
};

let passed = 0;

function test(name, overrides, expected) {
  const result = verify({
    ...base,
    ...overrides
  });

  assert.equal(
    result.passed,
    expected,
    name + ": " + JSON.stringify(result)
  );

  passed++;
  console.log("PASS:", name);
}

test("Normal sell", {}, true);

test("Low fee sell", {
  postSolLamports: "199073901",
  feeLamports: "5326"
}, true);

test("Negative net SOL", {
  postSolLamports: "197893982",
  feeLamports: "1186025"
}, false);

test("Gross estimate below minimum", {
  postSolLamports: "198990396"
}, false);

test("Wrong token amount", {
  postTokenRaw: "100"
}, false);

test("Slot mismatch", {
  simulationSlot: 480770064
}, false);

test("Excessive network fee", {
  feeLamports: "10000001"
}, false);

test("Insufficient SOL reserve", {
  preSolLamports: "1000000",
  postSolLamports: "1980000"
}, false);

test("Invalid fee", {
  feeLamports: "-1"
}, false);

test("Zero minimum output", {
  minimumOutAmount: "0"
}, false);

test("Fee exceeds minimum output", {
  feeLamports: "1000000"
}, false);

test("Normal buy", {
  side: "buy",
  inAmount: "1000000",
  minimumOutAmount: "50000",
  preTokenRaw: "0",
  postTokenRaw: "56974",
  postSolLamports: "197085396",
  feeLamports: "5000"
}, true);

const backup = path.join(
  "backups",
  "v352-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

console.log("");
console.log("========================================");
console.log("MEME RADAR PRO V3.5.2");
console.log("ECONOMIC TESTS:", passed + "/12");
console.log("SELL FEE ACCOUNTING: UPDATED");
console.log("NEGATIVE NET SOL PROTECTION: ACTIVE");
console.log("SLOT PROTECTION: ACTIVE");
console.log("LIVE EXECUTION: UNCHANGED");
console.log("========================================");
console.log("Backup:", backup);
