import fs from "node:fs";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");

const target = "simulatedWsolClosureVerified =\n        temporaryAccounts.length > 0";

const source = original.replace(/\r\n/g, "\n");

if (source.split(target).length !== 2) {
  throw new Error("TARGET_NOT_UNIQUE");
}

const updated = source.replace(target, `console.log(
        "===== WSOL CLOSURE DIAGNOSTICS =====",
        JSON.stringify({
          candidatePassed: sellOutput.candidatePassed,
          closurePassed: wsolClosure.passed,
          accountCount: accountKeys.length,
          beforeLength: before?.length,
          afterLength: after?.length,
          accounts: temporaryAccounts.map(account => {
            const index = accountKeys.indexOf(account);

            return {
              account,
              index,
              beforeNull: before?.[index] === null,
              afterNull: after?.[index] === null,
              beforeLamports: before?.[index]?.lamports ?? null,
              afterLamports: after?.[index]?.lamports ?? null,
              preBalance: preBalances?.[index],
              postBalance: postBalances?.[index],
              closureFound: wsolClosure?.closedAccounts.includes(account)
            };
          })
        }, null, 2)
      );

      ${target}`);

fs.writeFileSync(file + ".closure-debug.bak", original);
fs.writeFileSync(file, updated);

console.log("WSOL DIAGNOSTICS ENABLED");
