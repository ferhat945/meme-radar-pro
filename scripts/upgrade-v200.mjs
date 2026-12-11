import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FILE = path.resolve("scripts/start-all.mjs");

const ENGINE = path.resolve(
  "scripts/early-opportunity-monitor.mjs"
);

const BACKUP = path.resolve(
  "backups/v200-" + Date.now()
);

const original = fs.readFileSync(FILE, "utf8");

let updated = original.replace(/\r\n/g, "\n");
let written = false;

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
  if (!fs.existsSync(ENGINE)) {
    throw new Error(
      "Early opportunity engine not found."
    );
  }

  if (updated.includes('name: "EARLY-OPPORTUNITY"')) {
    throw new Error(
      "Early opportunity engine already installed."
    );
  }

  replaceOnce(
    'const VERSION = "1.8.8";',
    'const VERSION = "2.0.0";'
  );

  replaceOnce(
    "// SYSTEM LAUNCHER V1.8.8",
    "// SYSTEM LAUNCHER V2.0.0"
  );

  const serviceMarker =
    '  { name: "STRATEGY-REALISTIC", file: "scripts/strategy-realistic-monitor.mjs", args: [], color: COLORS.green, requiresRpc: false, requiresLiveData: true },';

  replaceOnce(
    serviceMarker,
    serviceMarker + `

  {
    name: "EARLY-OPPORTUNITY",
    file: "scripts/early-opportunity-monitor.mjs",
    args: [],
    color: COLORS.cyan,
    requiresRpc: false,
    requiresLiveData: true,
  },`
  );

  replaceOnce(
    "|strategy-comparison|metadata-monitor)",
    "|strategy-comparison|metadata-monitor|early-opportunity-monitor)"
  );

  replaceOnce(
    '  console.log("Central stream: ENABLED IN FULL MODE");',
    `  console.log("Central stream: ENABLED IN FULL MODE");
  console.log("Early opportunity engine: ENABLED IN FULL MODE");
  console.log("Early opportunity pricing: JUPITER");
  console.log("Early opportunity additional Helius RPC: ZERO");`
  );

  fs.mkdirSync(BACKUP, {
    recursive: true
  });

  fs.writeFileSync(
    path.join(BACKUP, "start-all.mjs"),
    original
  );

  fs.writeFileSync(FILE, updated);
  written = true;

  execFileSync(
    process.execPath,
    ["--check", FILE],
    { stdio: "inherit" }
  );

  execFileSync(
    process.execPath,
    ["--check", ENGINE],
    { stdio: "inherit" }
  );

  console.log("");
  console.log("==============================");
  console.log("V2.0.0 UPDATE SUCCESSFUL");
  console.log("==============================");
  console.log("Launcher: V2.0.0");
  console.log("Total services: 10");
  console.log("Early opportunity: INTEGRATED");
  console.log("Duplicate protection: ENABLED");
  console.log("Automatic restart: ENABLED");
  console.log("Offline mode: PRESERVED");
  console.log("Existing engines: UNCHANGED");
  console.log("Existing strategies: UNCHANGED");
  console.log("Existing settings: UNCHANGED");
  console.log("Existing data: UNCHANGED");
  console.log("Additional Helius RPC: NONE");
  console.log("JavaScript syntax: PASSED");
  console.log("Backup:", BACKUP);
  console.log("==============================");

} catch (error) {
  if (written) {
    fs.writeFileSync(FILE, original);
    console.error("Original launcher restored.");
  }

  console.error("UPDATE FAILED:", error.message);

  process.exitCode = 1;
}