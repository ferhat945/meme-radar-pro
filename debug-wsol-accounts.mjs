import fs from "node:fs";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");

const target = "accounts: sellOutput?.temporaryAccounts ?? []";

if (original.split(target).length !== 2) {
  throw new Error("TARGET_NOT_UNIQUE");
}

const updated = original.replace(target, `accounts: (sellOutput?.temporaryAccounts ?? []).map(account => {
        const index = accountKeys.indexOf(account);
        return {
          account,
          index,
          beforeNull: accountResult?.value?.[index] === null,
          afterNull: simulation?.accounts?.[index] === null,
          beforeLamports: accountResult?.value?.[index]?.lamports ?? null,
          afterLamports: simulation?.accounts?.[index]?.lamports ?? null,
          preBalance: simulation?.preBalances?.[index] ?? null,
          postBalance: simulation?.postBalances?.[index] ?? null
        };
      })`);

fs.writeFileSync(file + ".account-debug.bak", original);
fs.writeFileSync(file, updated, "utf8");

console.log("WSOL ACCOUNT DETAILS ENABLED");
