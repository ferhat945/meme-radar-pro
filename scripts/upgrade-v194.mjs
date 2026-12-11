import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FILE = path.resolve(
  "scripts/early-opportunity-monitor.mjs"
);

const BACKUP = path.resolve(
  "backups",
  "v194-" + Date.now()
);

const original = fs.readFileSync(FILE, "utf8");

let updated = original.replace(/\r\n/g, "\n");

function replaceOnce(before, after) {
  const count = updated.split(before).length - 1;

  if (count !== 1) {
    throw new Error(
      "Expected unique code block: " + before
    );
  }

  updated = updated.replace(before, after);
}

try {
  replaceOnce(
    'const VERSION = "1.9.3";',
    'const VERSION = "1.9.4";'
  );

  replaceOnce(
    "  minNetSol: 3,",
    `  earlyMinNetSol: 0.5,
  earlyMinBuyers: 3,
  earlyMinBuyRatio: 60,
  earlyMinRealSol: 5,
  earlyMaxBuyerShare: 60,

  minNetSol: 3,`
  );

  replaceOnce(
    '  const riskBlocked =',
    `  const earlyFlowQualified =
    w10.netSol >= SETTINGS.earlyMinNetSol &&
    w10.uniqueBuyers >= SETTINGS.earlyMinBuyers &&
    w10.buyRatio >= SETTINGS.earlyMinBuyRatio &&
    w10.largestBuyerShare <=
      SETTINGS.earlyMaxBuyerShare &&
    w5.netSol > 0 &&
    acceleration > 0;

  const riskBlocked =`
  );

  replaceOnce(
    `    realSol < SETTINGS.minRealSol;

  let stage = "WATCH";`,
    `    realSol < SETTINGS.earlyMinRealSol;

  let stage = "WATCH";`
  );

  replaceOnce(
    '} else if (flowQualified) {',
    '} else if (earlyFlowQualified) {'
  );

  replaceOnce(
    `      priceFresh &&
      change5s !== null &&
      change5s > 0 &&
      change5s <= 10 &&
      change10s !== null &&
      change30s !== null`,
    `      flowQualified &&
      realSol >= SETTINGS.minRealSol &&
      priceFresh &&
      change5s !== null &&
      change5s > 0 &&
      change5s <= 10 &&
      change10s !== null &&
      change30s !== null`
  );

  replaceOnce(
    `    score,
    stage,`,
    `    score,
    stage,

    earlyFlowQualified,
    strongFlowQualified: flowQualified,

    observationOnly: true,
    entryApproved: false,`
  );

  replaceOnce(
    `          if (token.coverageGapDetected) {
            token.warnings.push("COVERAGE_GAP");
          }`,
    `          if (token.coverageGapDetected) {
            token.warnings.push("COVERAGE_GAP");

            if (token.stage === "STRENGTHENING") {
              token.stage = "EARLY_MOVEMENT";
            }
          }`
  );

  fs.mkdirSync(BACKUP, {
    recursive: true
  });

  fs.writeFileSync(
    path.join(
      BACKUP,
      "early-opportunity-monitor.mjs"
    ),
    original
  );

  fs.writeFileSync(FILE, updated);

  try {
    execFileSync(
      process.execPath,
      ["--check", FILE],
      { stdio: "inherit" }
    );
  } catch (error) {
    fs.writeFileSync(FILE, original);
    throw error;
  }

  console.log("");
  console.log("==============================");
  console.log("V1.9.4 UPDATE SUCCESSFUL");
  console.log("==============================");
  console.log("JavaScript syntax: PASSED");
  console.log("Early net SOL: 0.5");
  console.log("Early buyers: 3");
  console.log("Early buy ratio: 60%");
  console.log("Early reserve: 5 SOL");
  console.log("Early max buyer share: 60%");
  console.log("Strong criteria: PRESERVED");
  console.log("Coverage gap protection: ENABLED");
  console.log("Real trading: DISABLED");
  console.log("Other engines: UNCHANGED");
  console.log("Additional Helius RPC: NONE");
  console.log("Backup:", BACKUP);
  console.log("==============================");

} catch (error) {
  console.error("UPDATE FAILED:", error.message);
  process.exitCode = 1;
}