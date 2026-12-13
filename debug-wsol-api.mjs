import fs from "node:fs";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");
let source = original.replace(/\r\n/g, "\n");

const target = "    if (!economics?.passed) {";
const declaration = "  let simulatedWsolClosureVerified = false;";
const output = "    simulatedWsolClosureVerified,";

for (const item of [target, declaration, output]) {
  if (source.split(item).length !== 2) {
    throw new Error("TARGET_NOT_UNIQUE: " + item);
  }
}

source = source.replace(
  declaration,
  declaration + "\n  let wsolDiagnostics: unknown = null;"
);

source = source.replace(target, `    wsolDiagnostics = {
      simulationSlot,
      accountSnapshotSlot,
      atomicBalanceVerified,
      solSnapshotPassed,
      candidatePassed: sellOutput?.candidatePassed ?? false,
      closurePassed: wsolClosure?.passed ?? false,
      accounts: sellOutput?.temporaryAccounts ?? []
    };

${target}`);

source = source.replace(
  output,
  output + "\n    wsolDiagnostics,"
);

fs.writeFileSync(file + ".diagnostics.bak", original);
fs.writeFileSync(file, source, "utf8");

console.log("WSOL API DIAGNOSTICS ENABLED");
