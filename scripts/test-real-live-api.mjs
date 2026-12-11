import nextEnv from "@next/env";
import assert from "node:assert/strict";

nextEnv.loadEnvConfig(process.cwd());

const rpc = process.env.SOLANA_RPC_URL;
const apiKey = process.env.JUPITER_API_KEY;

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

let passed = 0;
let failed = 0;
let heliusRequests = 0;
let jupiterRequests = 0;

async function test(name, fn) {
  try {
    const start = Date.now();

    await fn();

    console.log(
      "PASS:", name,
      "-", Date.now() - start, "ms"
    );

    passed++;
  } catch (error) {
    console.error(
      "FAIL:", name,
      "-", error.name
    );

    failed++;
  }
}

console.log("\n===== V3.2.5 LIVE API TEST =====\n");

await test("Helius RPC connection", async () => {
  assert.ok(rpc);

  heliusRequests++;

  const response = await fetch(rpc, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getSlot",
      params: [
        { commitment: "confirmed" }
      ],
    }),
    signal: AbortSignal.timeout(10000),
  });

  assert.ok(response.ok);

  const data = await response.json();

  assert.ok(!data.error);
  assert.ok(Number.isSafeInteger(data.result));
  assert.ok(data.result > 0);

  console.log("Current slot:", data.result);
});

async function quote(inputMint, outputMint, amount) {
  assert.ok(apiKey);

  const url = new URL(
    "https://api.jup.ag/swap/v2/order"
  );

  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", outputMint);
  url.searchParams.set("amount", amount);

  jupiterRequests++;

  const response = await fetch(url, {
    headers: {
      "x-api-key": apiKey,
    },
    signal: AbortSignal.timeout(10000),
  });

  console.log("Jupiter HTTP:", response.status);

  assert.ok(response.ok);

  const data = await response.json();

  assert.ok(!data.error);
  assert.ok(!data.errorCode);

  assert.equal(data.inputMint, inputMint);
  assert.equal(data.outputMint, outputMint);
  assert.equal(data.inAmount, amount);

  assert.ok(/^\d+$/.test(data.outAmount));
  assert.ok(BigInt(data.outAmount) > 0n);

  assert.ok(
    /^\d+$/.test(data.otherAmountThreshold)
  );

  assert.ok(
    BigInt(data.otherAmountThreshold) > 0n
  );

  assert.ok(
    BigInt(data.otherAmountThreshold) <=
    BigInt(data.outAmount)
  );

  assert.ok(Array.isArray(data.routePlan));
  assert.ok(data.routePlan.length > 0);

  console.log("Router:", data.router);
  console.log("Input:", data.inAmount);
  console.log("Output:", data.outAmount);
  console.log("Minimum:", data.otherAmountThreshold);
}

await test("Jupiter buy quote SOL -> USDC", async () => {
  await quote(SOL, USDC, "10000000");
});

await test("Jupiter sell quote USDC -> SOL", async () => {
  await quote(USDC, SOL, "1000000");
});

console.log("\n===== TEST RESULT =====");

console.log("Passed:", passed);
console.log("Failed:", failed);
console.log("Helius RPC requests:", heliusRequests);
console.log("Jupiter requests:", jupiterRequests);
console.log("Transactions submitted: 0");

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("\nV3.2.5 LIVE API TESTS PASSED");
}
