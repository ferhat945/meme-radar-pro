import fs from "node:fs";
import path from "node:path";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

const start = original.indexOf("    rpcRequests += 4;");
const end = original.indexOf(
  "    if (\n      !Number.isSafeInteger(",
  start
);

if (start < 0 || end < 0) {
  throw new Error("RPC block not found. No files changed.");
}

const replacement = `    const MAX_SNAPSHOT_ATTEMPTS = 3;

    async function readSnapshot() {
      rpcRequests += 3;

      const [balance, fee, accounts] = await Promise.all([
        rpc("getBalance", [
          address,
          { commitment: "confirmed" },
        ]),

        rpc("getFeeForMessage", [
          messageBase64,
          { commitment: "confirmed" },
        ]),

        rpc("getMultipleAccounts", [
          accountKeys,
          {
            commitment: "confirmed",
            encoding: "base64",
          },
        ]),
      ]);

      const slots = [
        balance?.context?.slot,
        fee?.context?.slot,
        accounts?.context?.slot,
      ];

      if (
        !slots.every(
          slot => Number.isSafeInteger(slot) && slot >= 0
        )
      ) {
        throw new Error("RPC_SNAPSHOT_SLOT_UNAVAILABLE");
      }

      const minContextSlot = Math.max(
        ...slots,
        resolvedTables.slot ?? 0
      );

      rpcRequests++;

      const simulated = await rpc("simulateTransaction", [
        input.transaction,
        {
          encoding: "base64",
          commitment: "confirmed",
          minContextSlot,

          sigVerify: false,
          replaceRecentBlockhash: false,

          accounts: {
            encoding: "base64",
            addresses: accountKeys,
          },
        },
      ]);

      return {
        balance,
        fee,
        accounts,
        simulated,
      };
    }

    let snapshot = await readSnapshot();

    for (
      let attempt = 1;
      attempt < MAX_SNAPSHOT_ATTEMPTS;
      attempt++
    ) {
      if (snapshot.simulated?.value?.err !== null) {
        break;
      }

      const slot = snapshot.simulated?.context?.slot;

      const matched =
        Number.isSafeInteger(slot) &&
        snapshot.balance?.context?.slot === slot &&
        snapshot.accounts?.context?.slot === slot;

      if (matched) {
        break;
      }

      console.log(
        "[SIMULATION] Snapshot retry:",
        attempt,
        "balance:", snapshot.balance?.context?.slot,
        "accounts:", snapshot.accounts?.context?.slot,
        "simulation:", slot
      );

      snapshot = await readSnapshot();
    }

    const balanceResult = snapshot.balance;
    const feeResult = snapshot.fee;
    const accountResult = snapshot.accounts;
    const simulationResult = snapshot.simulated;

`;

const updated =
  original.slice(0, start) +
  replacement +
  original.slice(end);

const backup = path.join(
  "backups",
  "v350-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, updated, "utf8");

console.log("========================================");
console.log("MEME RADAR PRO V3.5.0");
console.log("RPC SNAPSHOT OPTIMIZATION INSTALLED");
console.log("========================================");
console.log("Maximum snapshot attempts: 3");
console.log("Economic validation: PRESERVED");
console.log("Live execution: UNCHANGED");
console.log("Backup:", backup);

