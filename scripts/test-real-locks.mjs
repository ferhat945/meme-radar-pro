import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const originalDirectory = process.cwd();

const source = await fs.readFile(
  "app/api/real-trading/operation-guard.ts",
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

const tempDirectory = await fs.mkdtemp(
  path.join(os.tmpdir(), "radar-lock-test-")
);

const modulePath = path.join(
  originalDirectory,
  "scripts",
  ".operation-guard-test-" +
    process.pid + ".mjs"
);

const address =
  "11111111111111111111111111111111";

const secondAddress =
  "So11111111111111111111111111111111111111112";

const lockDirectory = path.join(
  tempDirectory,
  "data",
  "real-trading",
  "operation-locks"
);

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
  await fs.writeFile(
    modulePath,
    compiled,
    { encoding: "utf8", flag: "wx" }
  );

  moduleCreated = true;

  process.chdir(tempDirectory);

  const { acquireOperationLock } =
    await import(
      pathToFileURL(modulePath).href
    );

  let first;
  let second;

  console.log(
    "\n===== V3.2.8 OPERATION LOCK TEST =====\n"
  );

  await test("First operation lock", async () => {
    first = await acquireOperationLock(
      address,
      "execute"
    );

    assert.equal(first.acquired, true);
    assert.equal(typeof first.release, "function");

    await fs.access(
      path.join(lockDirectory, address + ".lock")
    );
  });

  await test("Duplicate execution blocked", async () => {
    assert.equal(first?.acquired, true);

    const result = await acquireOperationLock(
      address,
      "execute"
    );

    assert.equal(result.acquired, false);

    assert.equal(
      result.reason,
      "WALLET_OPERATION_LOCKED"
    );
  });

  await test("Concurrent recovery blocked", async () => {
    assert.equal(first?.acquired, true);

    const result = await acquireOperationLock(
      address,
      "recover"
    );

    assert.equal(result.acquired, false);

    assert.equal(
      result.reason,
      "WALLET_OPERATION_LOCKED"
    );
  });

  await test("Independent wallet lock", async () => {
    second = await acquireOperationLock(
      secondAddress,
      "execute"
    );

    assert.equal(second.acquired, true);
  });

  await test("Safe lock release", async () => {
    assert.equal(first?.acquired, true);

    await first.release();

    await assert.rejects(
      fs.access(
        path.join(lockDirectory, address + ".lock")
      ),
      { code: "ENOENT" }
    );

    await fs.access(
      path.join(
        lockDirectory,
        secondAddress + ".lock"
      )
    );
  });

  await test("Reacquire after release", async () => {
    const result = await acquireOperationLock(
      address,
      "recover"
    );

    assert.equal(result.acquired, true);

    await result.release();
  });

  await test("Simultaneous execution race", async () => {
    const results = await Promise.all(
      Array.from(
        { length: 20 },
        () => acquireOperationLock(
          address,
          "execute"
        )
      )
    );

    const winners = results.filter(
      (item) => item.acquired === true
    );

    try {
      assert.equal(winners.length, 1);

      const blocked = results.filter(
        (item) =>
          item.acquired === false &&
          item.reason === "WALLET_OPERATION_LOCKED"
      );

      assert.equal(blocked.length, 19);

    } finally {
      for (const winner of winners) {
        await winner.release();
      }
    }
  });

  await test("Repeated release is harmless", async () => {
    assert.equal(second?.acquired, true);

    await second.release();
    await second.release();
  });

  await test("Invalid wallet rejected", async () => {
    await assert.rejects(
      acquireOperationLock(
        "invalid-wallet",
        "execute"
      )
    );
  });

  await test("Lock owner mismatch protection", async () => {
    const result = await acquireOperationLock(
      address,
      "execute"
    );

    assert.equal(result.acquired, true);

    const filename = path.join(
      lockDirectory,
      address + ".lock"
    );

    const stored = JSON.parse(
      await fs.readFile(filename, "utf8")
    );

    stored.lockId = "different-owner";

    await fs.writeFile(
      filename,
      JSON.stringify(stored),
      "utf8"
    );

    await assert.rejects(
      result.release(),
      /OPERATION_LOCK_OWNER_MISMATCH/
    );

    await fs.access(filename);

    // Remove only the artificial test lock.
    await fs.unlink(filename);
  });

  await test("No remaining test locks", async () => {
    const files = await fs.readdir(
      lockDirectory
    );

    assert.equal(files.length, 0);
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
      "\nV3.2.8 LOCK TESTS PASSED"
    );
  } else {
    process.exitCode = 1;
  }

} catch (error) {
  console.error("FATAL:", error.message);
  process.exitCode = 1;

} finally {
  process.chdir(originalDirectory);

  if (moduleCreated) {
    await fs.rm(modulePath, {
      force: true,
    });
  }

  await fs.rm(tempDirectory, {
    recursive: true,
    force: true,
  });

  console.log(
    "Temporary test files removed"
  );
}
