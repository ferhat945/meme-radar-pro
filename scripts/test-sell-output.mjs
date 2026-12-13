import assert from "node:assert/strict";
import { inspectSellOutput } from "../app/api/real-trading/sell-output.ts";

const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const WSOL = "So11111111111111111111111111111111111111112";

const input = {
  address: "wallet",
  minimumOutAmount: "990000",
  preSolLamports: "198090396",
  postSolLamports: "199079115",
  feeLamports: "8254",
  innerInstructions: [{
    index: 0,
    instructions: [
      {
        programId: SPL,
        parsed: {
          type: "initializeAccount3",
          info: {
            account: "temporary-wsol",
            owner: "wallet",
            mint: WSOL
          }
        }
      },
      {
        programId: SPL,
        parsed: {
          type: "transfer",
          info: {
            source: "pool",
            destination: "temporary-wsol",
            amount: "996973"
          }
        }
      }
    ]
  }]
};

let passed = 0;

function test(name, callback) {
  callback();
  passed++;
  console.log("PASS:", name);
}

test("Valid sell output", () => {
  const result = inspectSellOutput(input);
  assert.equal(result.candidatePassed, true);
  assert.equal(result.observedWsolOutputLamports, "996973");
});

test("Minimum output protection", () => {
  assert.equal(inspectSellOutput({
    ...input,
    minimumOutAmount: "1000000"
  }).candidatePassed, false);
});

test("Excessive fee protection", () => {
  assert.equal(inspectSellOutput({
    ...input,
    feeLamports: "1230239"
  }).candidatePassed, false);
});

test("Wallet balance mismatch", () => {
  assert.equal(inspectSellOutput({
    ...input,
    postSolLamports: "199179115"
  }).candidatePassed, false);
});

test("Negative wallet result", () => {
  assert.equal(inspectSellOutput({
    ...input,
    postSolLamports: "197857933"
  }).candidatePassed, false);
});

test("Missing WSOL instructions", () => {
  assert.equal(inspectSellOutput({
    ...input,
    innerInstructions: []
  }).candidatePassed, false);
});

test("Wrong wallet owner", () => {
  assert.equal(inspectSellOutput({
    ...input,
    address: "another-wallet"
  }).candidatePassed, false);
});

test("Invalid amount", () => {
  assert.equal(inspectSellOutput({
    ...input,
    feeLamports: "-1"
  }).candidatePassed, false);
});

test("No false verification claims", () => {
  const result = inspectSellOutput(input);
  assert.equal(result.accountClosureVerified, false);
  assert.equal(result.grossSwapOutputVerified, false);
  assert.equal(result.realTradeExecuted, false);
});

console.log("");
console.log("===== SELL OUTPUT TEST =====");
console.log("Passed:", passed + "/9");
console.log("Helius requests: 0");
console.log("Jupiter requests: 0");
console.log("Transactions submitted: 0");
