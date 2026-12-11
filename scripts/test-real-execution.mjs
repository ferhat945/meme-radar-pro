import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import ts from "typescript";

import {
  Keypair,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

const source = await fs.readFile(
  "app/api/real-trading/execution.ts",
  "utf8"
);

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
}).outputText;

const modulePath = path.resolve(
  "scripts",
  ".execution-test-" + randomUUID() + ".mjs"
);

const originalFetch = globalThis.fetch;

let passed = 0;
let failed = 0;
let mockRequests = 0;
let moduleCreated = false;

async function test(name, fn) {
  try {
    await fn();
    console.log("PASS:", name);
    passed++;
  } catch (error) {
    console.error("FAIL:", name, error.message);
    failed++;
  }
}

function encode(tx) {
  return Buffer.from(tx.serialize()).toString("base64");
}

function decode(value) {
  return VersionedTransaction.deserialize(
    Buffer.from(value, "base64")
  );
}

function mockFetch(handler) {
  globalThis.fetch = async (...args) => {
    mockRequests++;
    return handler(...args);
  };
}

function json(data) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

try {
  await fs.writeFile(modulePath, compiled, {
    encoding: "utf8",
    flag: "wx",
  });

  moduleCreated = true;

  // Prevent all real network requests.
  mockFetch(() => {
    throw new Error("REAL_NETWORK_BLOCKED");
  });

  const {
    validateSignedTransaction,
    executePreparedOrder,
    checkChainStatus,
  } = await import(
    pathToFileURL(modulePath).href
  );

  const wallet = await Keypair.generate();
  const otherWallet = await Keypair.generate();
  const receiver = await Keypair.generate();

  const blockhash =
    (await Keypair.generate()).publicKey.toString();

  function createTransaction(amount) {
    const message = new TransactionMessage({
      payerKey: wallet.publicKey,
      recentBlockhash: blockhash,
      instructions: [
        SystemProgram.transfer({
          fromPubkey: wallet.publicKey,
          toPubkey: receiver.publicKey,
          lamports: amount,
        }),
      ],
    }).compileToV0Message();

    return new VersionedTransaction(message);
  }

  const unsigned = createTransaction(1000000);

  const order = {
    requestId: "offline-test",
    transaction: encode(unsigned),
    address: wallet.publicKey.toString(),
    mint: receiver.publicKey.toString(),
    side: "buy",
    expiresAt: Date.now() + 600000,
  };

  const signed = decode(order.transaction);

  await signed.sign([wallet]);

  const signedBase64 = encode(signed);

  let expectedSignature;

  console.log(
    "\n===== V3.2.9 EXECUTION SECURITY TEST =====\n"
  );

  await test("Valid wallet signature", () => {
    expectedSignature = validateSignedTransaction(
      order,
      signedBase64
    );

    assert.match(
      expectedSignature,
      /^[1-9A-HJ-NP-Za-km-z]{64,88}$/
    );
  });

  await test("Unsigned transaction rejected", () => {
    assert.throws(
      () => validateSignedTransaction(
        order,
        order.transaction
      ),
      /WALLET_SIGNATURE_MISSING/
    );
  });

  await test("Wrong wallet rejected", () => {
    assert.throws(
      () => validateSignedTransaction(
        {
          ...order,
          address: otherWallet.publicKey.toString(),
        },
        signedBase64
      ),
      /WALLET_SIGNER_MISMATCH/
    );
  });

  await test("Modified signature rejected", () => {
    const modified = decode(signedBase64);

    modified.signatures[0][0] ^= 1;

    assert.throws(
      () => validateSignedTransaction(
        order,
        encode(modified)
      ),
      /INVALID_WALLET_SIGNATURE/
    );
  });

  await test("Modified transaction rejected", async () => {
    const modified = createTransaction(2000000);

    await modified.sign([wallet]);

    assert.throws(
      () => validateSignedTransaction(
        order,
        encode(modified)
      ),
      /TRANSACTION_MESSAGE_MISMATCH/
    );
  });

  await test("Expired order rejected", () => {
    assert.throws(
      () => validateSignedTransaction(
        {
          ...order,
          expiresAt: Date.now() - 1000,
        },
        signedBase64
      ),
      /ORDER_EXPIRED/
    );
  });

  await test("Malformed transaction rejected", () => {
    assert.throws(
      () => validateSignedTransaction(
        order,
        "INVALID!!!"
      ),
      /INVALID_TRANSACTION/
    );
  });

  await test("Oversized transaction rejected", () => {
    assert.throws(
      () => validateSignedTransaction(
        order,
        "A".repeat(10001)
      ),
      /INVALID_TRANSACTION/
    );
  });

  await test("Disabled execution blocks submission", async () => {
    process.env.REAL_TRADING_ENABLED = "false";

    const before = mockRequests;

    await assert.rejects(
      executePreparedOrder(order, signedBase64),
      /REAL_TRADING_DISABLED/
    );

    assert.equal(mockRequests, before);
  });

  // Test-only environment. No real credentials.
  process.env.REAL_TRADING_ENABLED = "true";
  process.env.JUPITER_API_KEY = "offline-test-key";
  process.env.SOLANA_RPC_URL = "https://offline.invalid";

  await test("Finalized successful transaction", async () => {
    mockFetch(() => json({
      result: {
        value: [{
          confirmationStatus: "finalized",
          err: null,
        }],
      },
    }));

    const result = await checkChainStatus(
      expectedSignature
    );

    assert.equal(result.status, "confirmed");
  });

  await test("Non-finalized transaction stays pending", async () => {
    mockFetch(() => json({
      result: {
        value: [{
          confirmationStatus: "confirmed",
          err: null,
        }],
      },
    }));

    const result = await checkChainStatus(
      expectedSignature
    );

    assert.equal(result.status, "pending");
  });

  await test("Finalized failed transaction", async () => {
    mockFetch(() => json({
      result: {
        value: [{
          confirmationStatus: "finalized",
          err: { InstructionError: [0, "Custom"] },
        }],
      },
    }));

    const result = await checkChainStatus(
      expectedSignature
    );

    assert.equal(result.status, "failed");
  });

  await test("Missing chain record stays pending", async () => {
    mockFetch(() => json({
      result: { value: [null] },
    }));

    const result = await checkChainStatus(
      expectedSignature
    );

    assert.equal(result.status, "pending");
  });

  await test("RPC failure returns unknown", async () => {
    mockFetch(() => {
      throw new Error("MOCK_RPC_FAILURE");
    });

    const result = await checkChainStatus(
      expectedSignature
    );

    assert.equal(result.status, "unknown");
    assert.equal(result.signature, expectedSignature);
  });

  await test("Execution timeout never resubmits", async () => {
    mockFetch(() => {
      throw new Error("MOCK_TIMEOUT");
    });

    const before = mockRequests;

    const result = await executePreparedOrder(
      order,
      signedBase64
    );

    assert.equal(result.status, "unknown");
    assert.equal(result.signature, expectedSignature);
    assert.equal(mockRequests - before, 1);
  });

  await test("Jupiter signature mismatch rejected", async () => {
    mockFetch(() => json({
      signature: "1".repeat(64),
      status: "Success",
    }));

    const before = mockRequests;

    const result = await executePreparedOrder(
      order,
      signedBase64
    );

    assert.equal(result.status, "unknown");

    assert.equal(
      result.error,
      "JUPITER_SIGNATURE_MISMATCH"
    );

    assert.equal(result.signature, expectedSignature);
    assert.equal(mockRequests - before, 1);
  });

  await test("Jupiter success requires chain finality", async () => {
    mockFetch((url) => {
      if (String(url).includes("api.jup.ag")) {
        return json({
          signature: expectedSignature,
          status: "Success",
        });
      }

      return json({
        result: {
          value: [{
            confirmationStatus: "confirmed",
            err: null,
          }],
        },
      });
    });

    const before = mockRequests;

    const result = await executePreparedOrder(
      order,
      signedBase64
    );

    assert.equal(result.status, "pending");
    assert.equal(mockRequests - before, 2);
  });

  console.log("\n===== TEST RESULT =====");

  console.log("Total:", passed + failed);
  console.log("Passed:", passed);
  console.log("Failed:", failed);

  console.log("Mock requests:", mockRequests);
  console.log("Real Helius requests: 0");
  console.log("Real Jupiter requests: 0");
  console.log("Transactions submitted: 0");

  if (failed === 0) {
    console.log(
      "\nV3.2.9 EXECUTION SECURITY TESTS PASSED"
    );
  } else {
    process.exitCode = 1;
  }

} catch (error) {
  console.error("FATAL:", error.stack);
  process.exitCode = 1;

} finally {
  globalThis.fetch = originalFetch;

  if (moduleCreated) {
    await fs.rm(modulePath, { force: true });
  }

  console.log("Temporary test module removed");
}
