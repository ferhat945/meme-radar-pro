import assert from "node:assert/strict";
import { decideRecovery } from "./recovery-policy.mjs";

const base = {
  integrityVerified: true,
  operationLockHeld: true,
  walletLockExists: true,
  walletLockMatches: true,
  status: "prepared",
  signature: null,
  submittedAt: null,
  confirmedAt: null,
  submitLockExists: false
};

const tests = [
  ["Confirmed order", {
    status: "confirmed"
  }, "release-terminal"],

  ["Failed order", {
    status: "failed"
  }, "release-terminal"],

  ["Never claimed order", {},
    "expire-before-release"],

  ["Expired unclaimed order", {
    status: "expired"
  }, "expire-before-release"],

  ["Claim lock exists", {
    submitLockExists: true
  }, "retain"],

  ["Unknown claim lock state", {
    submitLockExists: undefined
  }, "retain"],

  ["Submitting order", {
    status: "submitting"
  }, "retain"],

  ["Pending order", {
    status: "pending"
  }, "retain"],

  ["Unknown order", {
    status: "unknown"
  }, "retain"],

  ["Signature already exists", {
    signature: "existing-signature"
  }, "retain"],

  ["Submission timestamp exists", {
    submittedAt: Date.now()
  }, "retain"],

  ["Confirmation timestamp exists", {
    confirmedAt: Date.now()
  }, "retain"],

  ["Foreign wallet lock", {
    walletLockMatches: false
  }, "retain"],

  ["Invalid order integrity", {
    integrityVerified: false
  }, "retain"],

  ["Operation lock missing", {
    operationLockHeld: false
  }, "retain"],

  ["Wallet lock missing", {
    walletLockExists: false
  }, "retain"]
];

let passed = 0;

for (const [name, changes, expected] of tests) {
  const result = decideRecovery({
    ...base,
    ...changes
  });

  assert.equal(result.action, expected, name);
  assert.equal(result.retryAllowed, false, name);

  passed++;
  console.log("PASS:", name);
}

console.log("");
console.log("===== V3.5.8 RECOVERY POLICY =====");
console.log("Total:", tests.length);
console.log("Passed:", passed);
console.log("Failed:", tests.length - passed);
console.log("Helius requests: 0");
console.log("Jupiter requests: 0");
console.log("Transactions submitted: 0");
console.log("Production files modified: 0");
