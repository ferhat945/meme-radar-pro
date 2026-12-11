import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const root = process.cwd();

const source = await fs.readFile(
  "app/api/real-trading/order-store.ts",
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

const temp = await fs.mkdtemp(
  path.join(os.tmpdir(), "radar-order-test-")
);

const modulePath = path.join(
  root,
  "scripts",
  ".order-store-test-" + randomUUID() + ".mjs"
);

const directory = path.join(
  temp,
  "data",
  "real-trading",
  "orders"
);

const signature = "2".repeat(88);
const otherSignature = "3".repeat(88);

const originalFetch = globalThis.fetch;

let passed = 0;
let failed = 0;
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

try {
  globalThis.fetch = async () => {
    throw new Error("NETWORK_DISABLED");
  };

  await fs.writeFile(modulePath, compiled, {
    encoding: "utf8",
    flag: "wx",
  });

  moduleCreated = true;

  process.chdir(temp);

  const {
    createOrder,
    getOrder,
    claimOrder,
    updateOrderResult,
    publicOrder,
  } = await import(
    pathToFileURL(modulePath).href
  );

  function input(overrides = {}) {
    return {
      requestId: randomUUID(),
      address: "11111111111111111111111111111111",
      mint: "So11111111111111111111111111111111111111112",
      side: "buy",
      inputMint: "So11111111111111111111111111111111111111112",
      outputMint: "11111111111111111111111111111111",
      inAmount: "100000000",
      outAmount: "500000",
      minimumOutAmount: "490000",
      transaction: Buffer.from(
        "offline-test-transaction"
      ).toString("base64"),
      expiresAt: Date.now() + 600000,
      ...overrides,
    };
  }

  function result(status, sig = signature, error = null) {
    return {
      status,
      signature: sig,
      error,
    };
  }

  async function createClaimed() {
    const order = await createOrder(input());

    return claimOrder(
      order.id,
      signature
    );
  }

  console.log(
    "\n===== V3.2.10 ORDER STORE TEST =====\n"
  );

  await test("Create prepared order", async () => {
    const order = await createOrder(input());

    assert.equal(order.status, "prepared");
    assert.equal(order.signature, null);
    assert.equal(order.submittedAt, null);
    assert.equal(order.confirmedAt, null);

    assert.match(
      order.transactionHash,
      /^[a-f0-9]{64}$/
    );
  });

  await test("Persistent order read", async () => {
    const order = await createOrder(input());

    const loaded = await getOrder(order.id);

    assert.deepEqual(loaded, order);
  });

  await test("Missing order returns null", async () => {
    const loaded = await getOrder(randomUUID());

    assert.equal(loaded, null);
  });

  await test("Invalid order ID rejected", async () => {
    await assert.rejects(
      getOrder("../invalid"),
      /INVALID_ORDER_ID/
    );
  });

  await test("Expired creation rejected", async () => {
    await assert.rejects(
      createOrder(input({
        expiresAt: Date.now() - 1000,
      })),
      /ORDER_EXPIRED/
    );
  });

  await test("Empty transaction rejected", async () => {
    await assert.rejects(
      createOrder(input({
        transaction: "",
      })),
      /INVALID_TRANSACTION/
    );
  });

  await test("Missing request ID rejected", async () => {
    await assert.rejects(
      createOrder(input({
        requestId: "",
      })),
      /INVALID_REQUEST_ID/
    );
  });

  await test("Transaction integrity protection", async () => {
    const order = await createOrder(input());

    const filename = path.join(
      directory,
      order.id + ".json"
    );

    const stored = JSON.parse(
      await fs.readFile(filename, "utf8")
    );

    stored.transaction = Buffer.from(
      "modified-transaction"
    ).toString("base64");

    await fs.writeFile(
      filename,
      JSON.stringify(stored),
      "utf8"
    );

    await assert.rejects(
      getOrder(order.id),
      /ORDER_INTEGRITY_FAILED/
    );
  });

  await test("Claim persists signature before submission", async () => {
    const order = await createClaimed();

    assert.equal(order.status, "submitting");
    assert.equal(order.signature, signature);
    assert.ok(order.submittedAt > 0);

    const loaded = await getOrder(order.id);

    assert.equal(loaded.status, "submitting");
    assert.equal(loaded.signature, signature);
  });

  await test("Duplicate claim rejected", async () => {
    const order = await createClaimed();

    await assert.rejects(
      claimOrder(order.id, signature),
      /ORDER_ALREADY_CLAIMED/
    );
  });

  await test("Twenty simultaneous claims", async () => {
    const order = await createOrder(input());

    const attempts = await Promise.allSettled(
      Array.from(
        { length: 20 },
        () => claimOrder(order.id, signature)
      )
    );

    const successful = attempts.filter(
      item => item.status === "fulfilled"
    );

    const rejected = attempts.filter(
      item => item.status === "rejected"
    );

    assert.equal(successful.length, 1);
    assert.equal(rejected.length, 19);

    for (const item of rejected) {
      assert.match(
        item.reason.message,
        /ORDER_ALREADY_CLAIMED/
      );
    }
  });

  await test("Expired claim rejected", async () => {
    const order = await createOrder(input());

    const filename = path.join(
      directory,
      order.id + ".json"
    );

    const stored = JSON.parse(
      await fs.readFile(filename, "utf8")
    );

    stored.expiresAt = Date.now() - 1000;

    await fs.writeFile(
      filename,
      JSON.stringify(stored),
      "utf8"
    );

    await assert.rejects(
      claimOrder(order.id, signature),
      /ORDER_EXPIRED/
    );

    const loaded = await getOrder(order.id);

    assert.equal(loaded.status, "expired");
  });

  await test("Invalid signature rejected", async () => {
    const order = await createOrder(input());

    await assert.rejects(
      claimOrder(order.id, "invalid"),
      /INVALID_SIGNATURE/
    );

    const loaded = await getOrder(order.id);

    assert.equal(loaded.status, "prepared");
    assert.equal(loaded.signature, null);
  });

  await test("Prepared order cannot become confirmed", async () => {
    const order = await createOrder(input());

    await assert.rejects(
      updateOrderResult(
        order.id,
        result("confirmed")
      ),
      /INVALID_ORDER_STATUS_TRANSITION/
    );
  });

  await test("Submitting to pending", async () => {
    const order = await createClaimed();

    const updated = await updateOrderResult(
      order.id,
      result("pending")
    );

    assert.equal(updated.status, "pending");
    assert.equal(updated.signature, signature);
  });

  await test("Unknown result preserves signature", async () => {
    const order = await createClaimed();

    const updated = await updateOrderResult(
      order.id,
      result(
        "unknown",
        null,
        "MOCK_TIMEOUT"
      )
    );

    assert.equal(updated.status, "unknown");
    assert.equal(updated.signature, signature);

    const loaded = await getOrder(order.id);

    assert.equal(loaded.signature, signature);
    assert.equal(loaded.error, "MOCK_TIMEOUT");

    await assert.rejects(
      claimOrder(order.id, signature),
      /ORDER_ALREADY_CLAIMED/
    );
  });

  await test("Signature replacement rejected", async () => {
    const order = await createClaimed();

    await assert.rejects(
      updateOrderResult(
        order.id,
        result("confirmed", otherSignature)
      ),
      /ORDER_SIGNATURE_MISMATCH/
    );

    const loaded = await getOrder(order.id);

    assert.equal(loaded.signature, signature);
    assert.equal(loaded.status, "submitting");
  });

  await test("Unknown recovery to confirmed", async () => {
    const order = await createClaimed();

    await updateOrderResult(
      order.id,
      result("unknown", null, "MOCK_TIMEOUT")
    );

    const recovered = await updateOrderResult(
      order.id,
      result("confirmed")
    );

    assert.equal(recovered.status, "confirmed");
    assert.equal(recovered.signature, signature);
    assert.ok(recovered.confirmedAt > 0);
    assert.equal(recovered.error, null);
  });

  await test("Terminal orders cannot be changed", async () => {
    for (const status of ["confirmed", "failed"]) {
      const order = await createClaimed();

      await updateOrderResult(
        order.id,
        result(status)
      );

      await assert.rejects(
        updateOrderResult(
          order.id,
          result("pending")
        ),
        /INVALID_ORDER_STATUS_TRANSITION/
      );

      await assert.rejects(
        claimOrder(order.id, signature),
        /ORDER_ALREADY_CLAIMED/
      );

      const loaded = await getOrder(order.id);

      assert.equal(loaded.status, status);
    }
  });

  await test("Public order hides private transaction fields", async () => {
    const order = await createClaimed();

    const exposed = publicOrder(order);

    assert.equal(exposed.id, order.id);
    assert.equal(exposed.signature, signature);
    assert.equal(exposed.status, "submitting");

    for (const key of [
      "transaction",
      "transactionHash",
      "requestId",
    ]) {
      assert.equal(
        Object.hasOwn(exposed, key),
        false
      );
    }
  });

  console.log("\n===== TEST RESULT =====");

  console.log("Total:", passed + failed);
  console.log("Passed:", passed);
  console.log("Failed:", failed);
  console.log("Helius RPC requests: 0");
  console.log("Jupiter requests: 0");
  console.log("Transactions submitted: 0");

  if (failed === 0) {
    console.log(
      "\nV3.2.10 ORDER STORE TESTS PASSED"
    );
  } else {
    process.exitCode = 1;
  }

} catch (error) {
  console.error("FATAL:", error.stack);
  process.exitCode = 1;

} finally {
  globalThis.fetch = originalFetch;

  process.chdir(root);

  if (moduleCreated) {
    await fs.rm(modulePath, {
      force: true,
    });
  }

  await fs.rm(temp, {
    recursive: true,
    force: true,
  });

  console.log("Temporary test files removed");
}
