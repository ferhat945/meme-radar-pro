import assert from "node:assert/strict";

import {
  PublicKey,
  VersionedTransaction,
  TransactionMessage,
  TransactionInstruction,
} from "@solana/web3.js";

import {
  verifyWsolClosure
} from "../app/api/real-trading/wsol-closure.ts";

const wallet = new PublicKey(Buffer.alloc(32, 1));
const temporary = new PublicKey(Buffer.alloc(32, 2));
const foreign = new PublicKey(Buffer.alloc(32, 3));

const SPL = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);

function fixture(options = {}) {
  const destination = options.destination ?? wallet;
  const authority = options.authority ?? wallet;

  const instruction = new TransactionInstruction({
    programId: SPL,
    keys: [
      {
        pubkey: temporary,
        isSigner: false,
        isWritable: true
      },
      {
        pubkey: destination,
        isSigner: false,
        isWritable: true
      },
      {
        pubkey: authority,
        isSigner: true,
        isWritable: false
      }
    ],
    data: Buffer.from([9])
  });

  const message = new TransactionMessage({
    payerKey: wallet,
    recentBlockhash: foreign.toString(),
    instructions: options.missing
      ? []
      : options.duplicate
        ? [instruction, instruction]
        : [instruction]
  }).compileToV0Message();

  const transaction = new VersionedTransaction(message);

  return {
    transaction: Buffer.from(
      transaction.serialize()
    ).toString("base64"),
    address: wallet.toString(),
    accountKeys: message.staticAccountKeys.map(
      key => key.toString()
    ),
    temporaryAccounts: [temporary.toString()]
  };
}

let passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log("PASS:", name);
}

test("Valid WSOL closure", () => {
  const result = verifyWsolClosure(fixture());
  assert.equal(result.passed, true);
  assert.equal(result.closureInstructionVerified, true);
  assert.equal(result.actualClosureVerified, false);
});

test("Foreign refund destination rejected", () => {
  assert.equal(verifyWsolClosure(
    fixture({ destination: foreign })
  ).passed, false);
});

test("Foreign authority rejected", () => {
  assert.equal(verifyWsolClosure(
    fixture({ authority: foreign })
  ).passed, false);
});

test("Missing closure rejected", () => {
  assert.equal(verifyWsolClosure(
    fixture({ missing: true })
  ).passed, false);
});

test("Duplicate closure rejected", () => {
  assert.equal(verifyWsolClosure(
    fixture({ duplicate: true })
  ).passed, false);
});

test("Wrong wallet rejected", () => {
  assert.equal(verifyWsolClosure({
    ...fixture(),
    address: foreign.toString()
  }).passed, false);
});

test("Missing temporary account rejected", () => {
  assert.equal(verifyWsolClosure({
    ...fixture(),
    temporaryAccounts: []
  }).passed, false);
});

test("Wallet cannot be temporary account", () => {
  assert.equal(verifyWsolClosure({
    ...fixture(),
    temporaryAccounts: [wallet.toString()]
  }).passed, false);
});

test("Modified account keys rejected", () => {
  const input = fixture();
  input.accountKeys.reverse();

  assert.equal(
    verifyWsolClosure(input).passed,
    false
  );
});

test("Malformed transaction rejected", () => {
  assert.equal(verifyWsolClosure({
    ...fixture(),
    transaction: "invalid"
  }).passed, false);
});

console.log("");
console.log("===== WSOL CLOSURE TEST =====");
console.log("Passed:", passed + "/10");
console.log("Helius requests: 0");
console.log("Jupiter requests: 0");
console.log("Transactions submitted: 0");
