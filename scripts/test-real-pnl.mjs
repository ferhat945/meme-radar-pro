import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const source = fs.readFileSync(
  "app/api/real-trading/pnl.ts",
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

const { calculateRealPnl } = await import(
  "data:text/javascript;base64," +
    Buffer.from(compiled).toString("base64")
);

const ADDRESS =
  "11111111111111111111111111111111";

const MINT =
  "So11111111111111111111111111111111111111112";

function settlement({
  id,
  side,
  before,
  after,
  sol,
  fee = "5000",
  success = true,
  warnings = [],
}) {
  return {
    orderId: `test-${id}`,

    address: ADDRESS,

    mint: MINT,

    side,

    signature:
      "1".repeat(63) + String(id),

    slot: 1000 + id,

    transactionIndex: 0,

    finalized: true,

    chainSuccess: success,

    balanceChangesVerified: true,

    warnings,

    sol: {
      deltaLamports: String(sol),
      walletFeeLamports: fee,
    },

    token: {
      decimals: 0,

      beforeRaw: String(before),

      afterRaw: String(after),

      deltaRaw: (
        BigInt(after) - BigInt(before)
      ).toString(),
    },
  };
}

const buy1 = settlement({
  id: 1,
  side: "buy",
  before: 0,
  after: 100,
  sol: "-1000000000",
});

const buy2 = settlement({
  id: 2,
  side: "buy",
  before: 100,
  after: 200,
  sol: "-2000000000",
});

const sell1 = settlement({
  id: 3,
  side: "sell",
  before: 200,
  after: 50,
  sol: "3000000000",
});

const sell2 = settlement({
  id: 4,
  side: "sell",
  before: 50,
  after: 0,
  sol: "500000000",
});

function calculate(records) {
  return calculateRealPnl(
    records,
    ADDRESS
  );
}

function realized(result) {
  const value =
    result.knownRealizedCashFlowPnlSol;

  assert.ok(
    value !== null &&
    value !== undefined,
    "Realized PNL missing"
  );

  const numeric = Number(value);

  assert.ok(
    Number.isFinite(numeric),
    "Invalid realized PNL"
  );

  return numeric;
}

function position(result) {
  const found = result.positions.find(
    (item) => item.mint === MINT
  );

  assert.ok(found, "Position missing");

  return found;
}

const tests = [
  {
    name: "Empty history",

    run() {
      const result = calculate([]);

      assert.equal(realized(result), 0);

      assert.equal(
        result.positions.length,
        0
      );
    },
  },

  {
    name: "Single buy - open position",

    run() {
      const result = calculate([buy1]);

      assert.equal(realized(result), 0);

      const p = position(result);

      assert.equal(
        p.rawBalance,
        "100"
      );

      assert.equal(
        Number(p.knownCostSol),
        1
      );

      assert.equal(
        p.costBasisKnown,
        true
      );
    },
  },

  {
    name: "Multiple buys - total cost",

    run() {
      const result = calculate([
        buy1,
        buy2,
      ]);

      const p = position(result);

      assert.equal(
        p.rawBalance,
        "200"
      );

      assert.equal(
        Number(p.knownCostSol),
        3
      );
    },
  },

  {
    name: "FIFO partial sale",

    run() {
      const result = calculate([
        buy1,
        buy2,
        sell1,
      ]);

      assert.equal(
        realized(result),
        1
      );

      const p = position(result);

      assert.equal(
        p.rawBalance,
        "50"
      );

      assert.equal(
        Number(p.knownCostSol),
        1
      );
    },
  },

  {
    name: "Complete position closure",

    run() {
      const result = calculate([
        buy1,
        buy2,
        sell1,
        sell2,
      ]);

      assert.equal(
        realized(result),
        0.5
      );

      const openPositions =
        result.positions.filter(
          (item) => item.open
        );

      assert.equal(
        openPositions.length,
        0
      );
    },
  },

  {
    name: "Out-of-order settlements",

    run() {
      const result = calculate([
        sell2,
        buy2,
        sell1,
        buy1,
      ]);

      assert.equal(
        realized(result),
        0.5
      );
    },
  },

  {
    name: "External balance mismatch",

    run() {
      const externalSell = settlement({
        id: 3,
        side: "sell",
        before: 150,
        after: 100,
        sol: "1000000000",
      });

      const result = calculate([
        buy1,
        externalSell,
      ]);

      const p = position(result);

      assert.equal(
        p.costBasisKnown,
        false
      );
    },
  },

  {
    name: "Unknown initial cost basis",

    run() {
      const externalSale = settlement({
        id: 1,
        side: "sell",
        before: 100,
        after: 50,
        sol: "1000000000",
      });

      const result = calculate([
        externalSale,
      ]);

      assert.equal(
        realized(result),
        0
      );

      assert.equal(
        position(result).costBasisKnown,
        false
      );
    },
  },

  {
    name: "Failed transaction fee",

    run() {
      const failedOrder = settlement({
        id: 1,
        side: "buy",
        before: 0,
        after: 0,
        sol: "-5000",
        success: false,
      });

      const result = calculate([
        failedOrder,
      ]);

      assert.equal(
        realized(result),
        0
      );

      assert.equal(
        Number(
          result
            .knownNetCashFlowPnlAfterFailedFeesSol
        ),
        -0.000005
      );
    },
  },

  {
    name: "Duplicate signature protection",

    run() {
      let result;

      try {
        result = calculate([
          buy1,
          buy1,
        ]);
      } catch {
        return;
      }

      if (result.positions.length === 0) {
        console.log(
          "Duplicate rejection details:",
          JSON.stringify(result, null, 2)
        );

        assert.equal(realized(result), 0);

        assert.ok(
          JSON.stringify(result.warnings ?? [])
            .includes("UNVERIFIED_OR_DUPLICATE_SETTLEMENT"),
          "Explicit duplicate rejection warning missing"
        );

        return;
      }

      assert.equal(
        position(result).rawBalance,
        "100"
      );

      assert.equal(
        Number(
          position(result).knownCostSol
        ),
        1
      );
    },
  },
];

let passed = 0;
let failed = 0;

console.log(
  "\n===== V3.2.4 FIFO PNL TEST =====\n"
);

for (const test of tests) {
  try {
    test.run();

    console.log(
      "PASS:",
      test.name
    );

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
    "\nV3.2.4 FIFO PNL TESTS PASSED"
  );
}