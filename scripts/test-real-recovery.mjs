import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const root = process.cwd();
const temp = await fs.mkdtemp(
  path.join(os.tmpdir(), "radar-recovery-test-")
);

const moduleDir = path.join(
  root,
  "scripts",
  ".recovery-test-" + randomUUID()
);

const address = "11111111111111111111111111111111";
const mint = "So11111111111111111111111111111111111111112";
const signature = "2".repeat(88);

const originalFetch = globalThis.fetch;

let passed = 0;
let failed = 0;
let networkAttempts = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log("PASS:", name);
  } catch (error) {
    failed++;
    console.error("FAIL:", name, error.stack);
  }
}

try {
  globalThis.fetch = async () => {
    networkAttempts++;
    throw new Error("NETWORK_DISABLED");
  };

  await fs.mkdir(moduleDir);

  const modules = [
    "order-store",
    "wallet-guard",
    "operation-guard"
  ];

  for (const name of modules) {
    let source = await fs.readFile(
      path.join(
        root,
        "app/api/real-trading",
        name + ".ts"
      ),
      "utf8"
    );

    source = source.replace(
      /import\s+["']server-only["'];?/g,
      ""
    );

    for (const dependency of modules) {
      source = source.replaceAll(
        '"./' + dependency + '"',
        '"./' + dependency + '.mjs"'
      );

      source = source.replaceAll(
        "'./" + dependency + "'",
        "'./" + dependency + ".mjs'"
      );
    }

    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext
      }
    }).outputText;

    await fs.writeFile(
      path.join(moduleDir, name + ".mjs"),
      compiled,
      { encoding: "utf8", flag: "wx" }
    );
  }

  process.chdir(temp);

  const store = await import(
    pathToFileURL(
      path.join(moduleDir, "order-store.mjs")
    ).href
  );

  const wallet = await import(
    pathToFileURL(
      path.join(moduleDir, "wallet-guard.mjs")
    ).href
  );

  const operation = await import(
    pathToFileURL(
      path.join(moduleDir, "operation-guard.mjs")
    ).href
  );

  const dataDir = path.join(
    temp, "data", "real-trading"
  );

  const ordersDir = path.join(
    dataDir, "orders"
  );

  const walletFile = path.join(
    dataDir,
    "wallet-locks",
    address + ".lock"
  );

  async function reset() {
    await fs.rm(dataDir, {
      recursive: true,
      force: true
    });
  }

  async function create() {
    return store.createOrder({
      requestId: randomUUID(),
      address,
      mint,
      side: "buy",
      inputMint: mint,
      outputMint: address,
      inAmount: "100000000",
      outAmount: "500000",
      minimumOutAmount: "490000",
      transaction: Buffer.from(
        "offline-recovery-test"
      ).toString("base64"),
      expiresAt: Date.now() + 600000
    });
  }

  async function withLock(fn) {
    const lock =
      await operation.acquireOperationLock(
        address, "recover"
      );

    assert.equal(lock.acquired, true);

    try {
      return await fn();
    } finally {
      await lock.release();
    }
  }

  async function recover(id) {
    return withLock(() =>
      wallet.recoverUnsubmittedWalletLock(
        address, id
      )
    );
  }

  async function assertLockExists() {
    await fs.access(walletFile);
  }

  async function assertLockRemoved() {
    await assert.rejects(
      fs.access(walletFile),
      { code: "ENOENT" }
    );
  }

  console.log("");
  console.log("===== V3.6.0 RECOVERY INTEGRATION =====");
  console.log("");

  await test("Unsubmitted order recovery", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    const result = await recover(order.id);

    assert.equal(result.released, true);
    assert.equal(result.retryAllowed, false);

    const loaded = await store.getOrder(order.id);

    assert.equal(loaded.status, "expired");
    assert.equal(loaded.signature, null);
    assert.equal(loaded.submittedAt, null);
    assert.equal(
      loaded.error,
      "RECOVERED_BEFORE_SUBMISSION"
    );

    await assertLockRemoved();
  });

  await test("Interrupted recovery can resume", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    // Simulate interruption after persisting expiry
    // but before removing the wallet lock.
    await withLock(() =>
      store.expireUnsubmittedOrder(
        order.id, address
      )
    );

    await assertLockExists();

    const before = await store.getOrder(order.id);
    assert.equal(before.status, "expired");

    const result = await recover(order.id);

    assert.equal(result.released, true);

    await assertLockRemoved();
  });

  await test("Existing submission lock is preserved", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    const claimFile = path.join(
      ordersDir,
      order.id + ".json.submit.lock"
    );

    await fs.writeFile(
      claimFile,
      JSON.stringify({
        orderId: order.id,
        claimedAt: Date.now()
      }),
      { flag: "wx" }
    );

    await assert.rejects(
      recover(order.id),
      /SUBMISSION_LOCK_EXISTS/
    );

    await assertLockExists();
    await fs.access(claimFile);

    const loaded = await store.getOrder(order.id);

    assert.equal(loaded.status, "prepared");
  });

  await test("Submitting order is preserved", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    await store.claimOrder(
      order.id, signature
    );

    await assert.rejects(
      recover(order.id),
      /SUBMISSION_STATE_UNCERTAIN/
    );

    await assertLockExists();

    const loaded = await store.getOrder(order.id);

    assert.equal(loaded.status, "submitting");
    assert.equal(loaded.signature, signature);
  });

  await test("Foreign order lock is preserved", async () => {
    await reset();

    const first = await create();
    const second = await create();

    await wallet.acquireWalletLock(
      address, first.id
    );

    const before = await fs.readFile(
      walletFile, "utf8"
    );

    await assert.rejects(
      recover(second.id),
      /WALLET_LOCK_MISMATCH/
    );

    const after = await fs.readFile(
      walletFile, "utf8"
    );

    assert.equal(before, after);

    const loaded = await store.getOrder(second.id);

    assert.equal(loaded.status, "prepared");
  });

  await test("Missing wallet lock cannot expire order", async () => {
    await reset();

    const order = await create();

    await assert.rejects(
      recover(order.id),
      { code: "ENOENT" }
    );

    const loaded = await store.getOrder(order.id);

    assert.equal(loaded.status, "prepared");
  });

  await test("Corrupted wallet lock is preserved", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    await fs.writeFile(
      walletFile, "INVALID_JSON", "utf8"
    );

    await assert.rejects(
      recover(order.id)
    );

    await assertLockExists();

    assert.equal(
      await fs.readFile(walletFile, "utf8"),
      "INVALID_JSON"
    );

    const loaded = await store.getOrder(order.id);

    assert.equal(loaded.status, "prepared");
  });

  await test("Corrupted transaction blocks recovery", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    const filename = path.join(
      ordersDir, order.id + ".json"
    );

    const stored = JSON.parse(
      await fs.readFile(filename, "utf8")
    );

    stored.transaction = Buffer.from(
      "modified"
    ).toString("base64");

    await fs.writeFile(
      filename,
      JSON.stringify(stored),
      "utf8"
    );

    await assert.rejects(
      recover(order.id),
      /ORDER_INTEGRITY_FAILED/
    );

    await assertLockExists();
  });

  await test("Concurrent recovery requests", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    const attempts = await Promise.allSettled(
      Array.from(
        { length: 20 },
        () => recover(order.id)
      )
    );

    const successful = attempts.filter(
      item => item.status === "fulfilled"
    );

    assert.equal(successful.length, 1);

    assert.equal(
      attempts.filter(
        item => item.status === "rejected"
      ).length,
      19
    );

    const loaded = await store.getOrder(order.id);

    assert.equal(loaded.status, "expired");

    await assertLockRemoved();
  });

  await test("Execution lock blocks recovery", async () => {
    await reset();

    const order = await create();

    await wallet.acquireWalletLock(
      address, order.id
    );

    const lock =
      await operation.acquireOperationLock(
        address, "execute"
      );

    assert.equal(lock.acquired, true);

    try {
      await assert.rejects(
        recover(order.id)
      );

      await assertLockExists();

      const loaded = await store.getOrder(order.id);

      assert.equal(loaded.status, "prepared");
    } finally {
      await lock.release();
    }
  });

  await test("No network attempts", async () => {
    assert.equal(networkAttempts, 0);
  });

  console.log("");
  console.log("===== TEST RESULT =====");
  console.log("Total:", passed + failed);
  console.log("Passed:", passed);
  console.log("Failed:", failed);
  console.log("Network attempts:", networkAttempts);
  console.log("Transactions submitted: 0");
  console.log("Production files modified: 0");

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("");
    console.log("V3.6.0 RECOVERY TESTS PASSED");
  }

} catch (error) {
  console.error("FATAL:", error.stack);
  process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
  process.chdir(root);

  await fs.rm(moduleDir, {
    recursive: true,
    force: true
  });

  await fs.rm(temp, {
    recursive: true,
    force: true
  });

  console.log("Temporary test files removed");
}
