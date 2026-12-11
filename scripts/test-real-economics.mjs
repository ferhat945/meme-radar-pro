import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const source = fs.readFileSync(
  "app/api/real-trading/economics.ts",
  "utf8"
);

const compiled = ts.transpileModule(
  source.replace(
    /import\s+["']server-only["'];?/g,
    ""
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }
).outputText;

const { verifyEconomics } = await import(
  "data:text/javascript;base64," +
    Buffer.from(compiled).toString("base64")
);

const validBuy = {
  side: "buy",

  inAmount: "100000000",

  minimumOutAmount: "1000000",

  preSolLamports: "1000000000",

  postSolLamports: "899995000",

  preTokenRaw: "0",

  postTokenRaw: "1200000",

  feeLamports: "5000",

  preSlot: 100,

  simulationSlot: 100,
};

const validSell = {
  ...validBuy,

  side: "sell",

  inAmount: "1000000",

  minimumOutAmount: "90000000",

  preSolLamports: "1000000000",

  postSolLamports: "1100000000",

  preTokenRaw: "1000000",

  postTokenRaw: "0",
};

const tests = [
  {
    name: "Valid buy",
    input: validBuy,
    expected: true,
  },
  {
    name: "Valid sell",
    input: validSell,
    expected: true,
  },
  {
    name: "Insufficient token output",
    input: {
      ...validBuy,
      postTokenRaw: "500000",
    },
    expected: false,
  },
  {
    name: "Unexpected SOL deduction",
    input: {
      ...validBuy,
      postSolLamports: "500000000",
    },
    expected: false,
  },
  {
    name: "Excessive network fee",
    input: {
      ...validBuy,
      feeLamports: "50000000",
    },
    expected: false,
  },
  {
    name: "Snapshot slot mismatch",
    input: {
      ...validBuy,
      simulationSlot: 101,
    },
    expected: false,
  },
  {
    name: "Insufficient SOL reserve",
    input: {
      ...validBuy,
      preSolLamports: "101005000",
      postSolLamports: "1000000",
    },
    expected: false,
  },
  {
    name: "Unexpected token deduction",
    input: {
      ...validSell,
      preTokenRaw: "2000000",
    },
    expected: false,
  },
  {
    name: "Sell output below minimum",
    input: {
      ...validSell,
      postSolLamports: "1050000000",
    },
    expected: false,
  },
  {
    name: "Negative token amount",
    input: {
      ...validBuy,
      postTokenRaw: "-100",
    },
    expected: false,
  },
];

let passed = 0;
let failed = 0;

console.log(
  "\n===== V3.2.3 ECONOMICS TEST =====\n"
);

for (const test of tests) {
  try {
    const result = verifyEconomics(
      test.input
    );

    assert.equal(
      result.passed,
      test.expected
    );

    console.log("PASS:", test.name);

    passed++;

  } catch (error) {
    console.error(
      "FAIL:",
      test.name,
      error.message
    );

    failed++;
  }
}

console.log("\n===== TEST RESULT =====");

console.log("Total:", tests.length);
console.log("Passed:", passed);
console.log("Failed:", failed);

console.log("Helius RPC requests: 0");
console.log("Jupiter requests: 0");
console.log("Transactions submitted: 0");

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log(
    "\nV3.2.3 ECONOMICS TESTS PASSED"
  );
}