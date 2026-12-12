import fs from "node:fs";
import path from "node:path";

const simFile =
  "app/api/real-trading/simulation.ts";

const orderFile =
  "app/api/real-trading/order/route.ts";

const originalSim =
  fs.readFileSync(simFile, "utf8");

const originalOrder =
  fs.readFileSync(orderFile, "utf8");

let sim = originalSim.replace(/\r\n/g, "\n");

let order = originalOrder.replace(/\r\n/g, "\n");

function replaceRequired(source, before, after) {
  if (!source.includes(before)) {
    throw new Error(
      "PATCH_TARGET_NOT_FOUND: " + before
    );
  }

  return source.replace(before, after);
}

const start = sim.indexOf(
  "    const MAX_SNAPSHOT_ATTEMPTS = 3;"
);

const end = sim.indexOf(
  "    const balanceResult = snapshot.balance;",
  start
);

if (start < 0 || end < 0) {
  throw new Error("SNAPSHOT_BLOCK_NOT_FOUND");
}

sim = sim.slice(0, start) + `    const MAX_SNAPSHOT_ATTEMPTS = 3;

    const walletIndexForSnapshot =
      accountKeys.indexOf(address);

    async function readSnapshot() {
      rpcRequests += 2;

      const [fee, accounts] = await Promise.all([
        rpc("getFeeForMessage", [
          messageBase64,
          { commitment: "confirmed" },
        ]),

        rpc("getMultipleAccounts", [
          accountKeys,
          {
            commitment: "confirmed",
            encoding: "base64",
            minContextSlot: resolvedTables.slot ?? 0,
          },
        ]),
      ]);

      const wallet =
        accounts?.value?.[walletIndexForSnapshot];

      if (
        !wallet ||
        wallet.owner !== "11111111111111111111111111111111" ||
        wallet.executable !== false ||
        !Number.isSafeInteger(wallet.lamports) ||
        wallet.lamports < 0
      ) {
        throw new Error("INVALID_WALLET_SNAPSHOT");
      }

      const balance = {
        context: accounts.context,
        value: wallet.lamports,
      };

      const slots = [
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

      if (
        Number.isSafeInteger(slot) &&
        snapshot.accounts?.context?.slot === slot
      ) {
        break;
      }

      snapshot = await readSnapshot();
    }

` + sim.slice(end);

sim = replaceRequired(
  sim,
  'const VERSION = "3.0.5";',
  'const VERSION = "3.0.6";'
);

order = replaceRequired(
  order,
  'error: "TRANSACTION_SIMULATION_FAILED",\n        simulation,',
  `error: simulation.reasons.join(" | ") ||
          "TRANSACTION_SIMULATION_FAILED",
        simulation,`
);

order = replaceRequired(
  order,
  'simulationOnly: side === "buy",',
  'simulationOnly: true,'
);

const backupDir = path.join(
  "backups",
  "v353-" + Date.now()
);

for (const [file, original] of [
  [simFile, originalSim],
  [orderFile, originalOrder]
]) {
  const backup = path.join(backupDir, file);

  fs.mkdirSync(path.dirname(backup), {
    recursive: true
  });

  fs.writeFileSync(backup, original, "utf8");
}

fs.writeFileSync(simFile, sim, "utf8");
fs.writeFileSync(orderFile, order, "utf8");

console.log("");
console.log("====================================");
console.log("MEME RADAR PRO V3.5.3");
console.log("DUPLICATE BALANCE RPC: REMOVED");
console.log("SNAPSHOT RPC: OPTIMIZED");
console.log("DETAILED ERROR REPORTING: ACTIVE");
console.log("BUY AND SELL: SIGNATURE TEST ONLY");
console.log("SECURITY CHECKS: PRESERVED");
console.log("LIVE EXECUTION: UNCHANGED");
console.log("====================================");
console.log("Backup:", backupDir);
