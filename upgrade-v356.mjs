import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const file =
  "app/api/real-trading/token-snapshot.ts";

const original = fs.readFileSync(file, "utf8");

let source = original.replace(/\r\n/g, "\n");

function patch(before, after) {
  if (!source.includes(before)) {
    throw new Error("PATCH_TARGET_NOT_FOUND: " + before);
  }

  source = source.replace(before, after);
}

patch(
  "  let inspectedAccounts = 0;",
  `  let inspectedAccounts = 0;

  let preOwnedLamports = ZERO;
  let postOwnedLamports = ZERO;

  let createdAccounts = 0;
  let closedAccounts = 0;

  let nativeAccountChanged = false;
  let extendedAccountPresent = false;`
);

patch(
  "      inspectedAccounts++;",
  `      inspectedAccounts++;

      const preAccount = input.before[index];
      const postAccount = input.after[index];

      if (ownedBefore) {
        if (
          !preAccount ||
          !Number.isSafeInteger(preAccount.lamports) ||
          preAccount.lamports < 0
        ) {
          throw new Error("INVALID_PRE_TOKEN_LAMPORTS");
        }

        preOwnedLamports += BigInt(
          preAccount.lamports
        );

        if (
          before.program === TOKEN_2022_PROGRAM &&
          Buffer.from(preAccount.data[0], "base64").length > 165
        ) {
          extendedAccountPresent = true;
        }
      }

      if (ownedAfter) {
        if (
          !postAccount ||
          !Number.isSafeInteger(postAccount.lamports) ||
          postAccount.lamports < 0
        ) {
          throw new Error("INVALID_POST_TOKEN_LAMPORTS");
        }

        postOwnedLamports += BigInt(
          postAccount.lamports
        );

        if (
          after.program === TOKEN_2022_PROGRAM &&
          Buffer.from(postAccount.data[0], "base64").length > 165
        ) {
          extendedAccountPresent = true;
        }
      }

      if (!preAccount && ownedAfter) {
        createdAccounts++;
      }

      if (ownedBefore && !postAccount) {
        closedAccounts++;
      }

      if (
        (ownedBefore && before.native) ||
        (ownedAfter && after.native)
      ) {
        nativeAccountChanged = true;
      }`
);

patch(
  '    version: "3.0.3",',
  `    preOwnedTokenLamports:
      preOwnedLamports.toString(),

    postOwnedTokenLamports:
      postOwnedLamports.toString(),

    ownedTokenLamportDelta: (
      postOwnedLamports - preOwnedLamports
    ).toString(),

    createdAccounts,
    closedAccounts,
    nativeAccountChanged,
    extendedAccountPresent,

    rentAccountingObserved:
      reasons.length === 0,

    grossSwapOutputVerified: false,

    version: "3.0.4",`
);

const helperFile =
  "app/api/real-trading/sell-accounting.ts";

if (fs.existsSync(helperFile)) {
  throw new Error("SELL_ACCOUNTING_ALREADY_EXISTS");
}

const helper = `import "server-only";

type SellAccountingInput = {
  walletDeltaLamports: string;
  networkFeeLamports: string;
  ownedTokenLamportDelta: string;
  minimumOutAmount: string;
};

export function calculateSellAccounting(
  input: SellAccountingInput
) {
  const reasons: string[] = [];

  let adjusted = BigInt(0);
  let net = BigInt(0);

  try {
    for (const value of Object.values(input)) {
      if (
        typeof value !== "string" ||
        !/^-?\\d{1,20}$/.test(value)
      ) {
        throw new Error("INVALID_ACCOUNTING_AMOUNT");
      }
    }

    net = BigInt(input.walletDeltaLamports);

    const fee = BigInt(input.networkFeeLamports);

    const tokenLamportDelta = BigInt(
      input.ownedTokenLamportDelta
    );

    const minimum = BigInt(
      input.minimumOutAmount
    );

    if (fee < BigInt(0) || minimum <= BigInt(0)) {
      throw new Error("INVALID_FEE_OR_MINIMUM");
    }

    adjusted = net + fee + tokenLamportDelta;

    if (net <= BigInt(0)) {
      reasons.push("NO_POSITIVE_NET_SOL_RECEIVED");
    }

    if (fee >= minimum) {
      reasons.push("SELL_FEE_TOO_HIGH");
    }

    if (adjusted < minimum) {
      reasons.push("ADJUSTED_OUTPUT_BELOW_MINIMUM");
    }

  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "SELL_ACCOUNTING_FAILED"
    );
  }

  return {
    passed: reasons.length === 0,
    reasons,

    netWalletLamports: net.toString(),

    adjustedOutputLamports:
      adjusted.toString(),

    grossSwapOutputVerified: false,

    transactionEconomicsVerified: false,

    version: "1.0.0",
  };
}
`;

import ts from "typescript";

const compiled = ts.transpileModule(
  helper
    .replace('import "server-only";', "")
    .replace("export function", "function"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020
    }
  }
).outputText;

const calculate = new Function(
  compiled + "\nreturn calculateSellAccounting;"
)();

const base = {
  walletDeltaLamports: "964770",
  networkFeeLamports: "24199",
  ownedTokenLamportDelta: "0",
  minimumOutAmount: "987089"
};

let passed = 0;

function test(name, changes, expected, output) {
  const result = calculate({
    ...base,
    ...changes
  });

  assert.equal(result.passed, expected, name);

  if (output !== undefined) {
    assert.equal(
      result.adjustedOutputLamports,
      output,
      name
    );
  }

  assert.equal(
    result.grossSwapOutputVerified,
    false
  );

  passed++;
  console.log("PASS:", name);
}

test("Normal sell", {}, true, "988969");

test("Rent refund removed", {
  walletDeltaLamports: "3004050",
  ownedTokenLamportDelta: "-2039280"
}, true, "988969");

test("Refund hides insufficient output", {
  walletDeltaLamports: "2500000",
  ownedTokenLamportDelta: "-2039280"
}, false);

test("New account rent adjusted", {
  walletDeltaLamports: "500000",
  ownedTokenLamportDelta: "500000"
}, true, "1024199");

test("Negative wallet delta", {
  walletDeltaLamports: "-196414"
}, false);

test("Excessive fee", {
  networkFeeLamports: "1186025"
}, false);

test("Invalid fee", {
  networkFeeLamports: "-1"
}, false);

test("Invalid minimum", {
  minimumOutAmount: "0"
}, false);

test("Invalid amount", {
  walletDeltaLamports: "abc"
}, false);

test("Below minimum", {
  walletDeltaLamports: "100000"
}, false);

const backup = path.join(
  "backups",
  "v356-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");
fs.writeFileSync(helperFile, helper, "utf8");

console.log("");
console.log("====================================");
console.log("MEME RADAR PRO V3.5.6");
console.log("ACCOUNTING TESTS:", passed + "/10");
console.log("TOKEN LAMPORT TRACKING: ACTIVE");
console.log("RENT ADJUSTMENT ENGINE: CREATED");
console.log("SIGNATURE TEST FLOW: UNCHANGED");
console.log("LIVE EXECUTION: UNCHANGED");
console.log("====================================");
console.log("Backup:", backup);

