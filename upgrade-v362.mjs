import fs from "node:fs";
import path from "node:path";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");

let source = original.replace(/\r\n/g, "\n");

function replace(before, after) {
  if (source.split(before).length !== 2) {
    throw new Error("PATCH_TARGET_INVALID: " + before.slice(0, 100));
  }

  source = source.replace(before, after);
}

replace(
  'const VERSION = "3.0.6";',
  'const VERSION = "3.0.8";'
);

replace(
  `      rpcRequests += 2;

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
      ]);`,
  `      rpcRequests++;

      const accounts = await rpc("getMultipleAccounts", [
        accountKeys,
        {
          commitment: "confirmed",
          encoding: "base64",
          minContextSlot: resolvedTables.slot ?? 0,
        },
      ]);`
);

replace(
  `    const messageBase64 = Buffer.from(
      transaction.message.serialize()
    ).toString("base64");

`,
  ""
);

replace(
  `        fee?.context?.slot,
        accounts?.context?.slot,`,
  `        accounts?.context?.slot,`
);

replace(
  `          replaceRecentBlockhash: false,

          accounts:`,
  `          replaceRecentBlockhash: false,
          innerInstructions: true,

          accounts:`
);

replace(
  `      return {
        balance,
        fee,
        accounts,
        simulated,
      };`,
  `      const fee = {
        context: simulated?.context,
        value: simulated?.value?.fee,
      };

      return {
        balance,
        fee,
        accounts,
        simulated,
      };`
);

replace(
  `    const walletIndex =
      accountKeys.indexOf(address);`,
  `    const walletIndex =
      accountKeys.indexOf(address);

    if (simulationPassed) {
      const preBalances = simulation?.preBalances;
      const postBalances = simulation?.postBalances;

      const validBalances = (values: unknown): values is number[] =>
        Array.isArray(values) &&
        values.length === accountKeys.length &&
        values.every(value =>
          Number.isSafeInteger(value) && value >= 0
        );

      if (
        !validBalances(preBalances) ||
        !validBalances(postBalances)
      ) {
        reasons.push("ATOMIC_BALANCES_UNAVAILABLE");
      } else {
        const preWallet = accountResult?.value?.[walletIndex];
        const postWallet = simulation?.accounts?.[walletIndex];

        if (
          preWallet?.lamports !== preBalances[walletIndex] ||
          postWallet?.lamports !== postBalances[walletIndex]
        ) {
          reasons.push("ATOMIC_WALLET_BALANCE_MISMATCH");
        }
      }

      const loaded = simulation?.loadedAddresses;

      if (
        !Array.isArray(loaded?.writable) ||
        !Array.isArray(loaded?.readonly) ||
        JSON.stringify(loaded.writable) !==
          JSON.stringify(resolvedTables.writable) ||
        JSON.stringify(loaded.readonly) !==
          JSON.stringify(resolvedTables.readonly)
      ) {
        reasons.push("SIMULATION_LOADED_ADDRESSES_MISMATCH");
      }
    }`
);

const execute = fs.readFileSync(
  "app/api/real-trading/execute/route.ts",
  "utf8"
);

if (!execute.includes("const EXECUTION_READY = false;")) {
  throw new Error("LIVE_EXECUTION_GATE_NOT_SAFE");
}

const backup = path.join(
  "backups",
  "v362-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

console.log("");
console.log("===== MEME RADAR PRO V3.6.2 =====");
console.log("RPC FEE SOURCE: SIMULATION");
console.log("REDUNDANT FEE RPC: REMOVED");
console.log("INNER INSTRUCTIONS: ENABLED");
console.log("ATOMIC BALANCE CROSS CHECK: ENABLED");
console.log("LOADED ADDRESS CROSS CHECK: ENABLED");
console.log("TOKEN AUTHORITY CHECKS: PRESERVED");
console.log("SLOT PROTECTION: PRESERVED");
console.log("LIVE EXECUTION: DISABLED");
console.log("Backup:", backup);
