import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();

const FILE = path.join(
  ROOT,
  "scripts",
  "start-all.mjs"
);

const BACKUP = path.join(
  ROOT,
  "backups",
  `launcher-v187-${Date.now()}`
);

const TEMP = path.join(
  ROOT,
  "scripts",
  "start-all-v187-temp.mjs"
);

const original = fs.readFileSync(FILE, "utf8");

let code = original.replace(/\r\n/g, "\n");

function replaceRequired(search, replacement) {
  if (!code.includes(search)) {
    throw new Error(
      "Beklenen kod bulunamadi: " + search
    );
  }

  code = code.replace(search, replacement);
}

// ==========================================
// VERSION
// ==========================================

replaceRequired(
  'const VERSION = "1.7.9";',
  'const VERSION = "1.8.7";'
);

replaceRequired(
  "// SYSTEM LAUNCHER V1.6.0",
  "// SYSTEM LAUNCHER V1.8.7"
);

// ==========================================
// INDEPENDENT PAPER STRATEGIES
// ==========================================

replaceRequired(
  `  {
    name: "STRATEGY",
    file: "scripts/strategy-monitor.mjs",
    args: [],
    color: COLORS.green,
    requiresRpc: false,
  },`,
  `  {
    name: "STRATEGY-OPPORTUNITY",
    file: "scripts/strategy-opportunity-monitor.mjs",
    args: [],
    color: COLORS.green,
    requiresRpc: false,
    requiresLiveData: true,
  },
  {
    name: "STRATEGY-SIGNAL",
    file: "scripts/strategy-signal-monitor.mjs",
    args: [],
    color: COLORS.magenta,
    requiresRpc: false,
    requiresLiveData: true,
  },`
);

// ==========================================
// DUPLICATE PROCESS PROTECTION
// ==========================================

replaceRequired(
  "|strategy-monitor|metadata-monitor)",
  "|strategy-monitor|strategy-opportunity-monitor|strategy-signal-monitor|strategy-comparison|metadata-monitor)"
);

// ==========================================
// OFFLINE SAFETY
// ==========================================

replaceRequired(
  "!OFFLINE || !service.requiresRpc",
  "!OFFLINE || (!service.requiresRpc && !service.requiresLiveData)"
);

// ==========================================
// STARTUP INFORMATION
// ==========================================

replaceRequired(
  'console.log("Trading: SIMULATION ONLY");',
  `console.log("Trading: SIMULATION ONLY");
  console.log("Opportunity strategy: ENABLED IN FULL MODE");
  console.log("Signal strategy: ENABLED IN FULL MODE");
  console.log("Legacy strategy: ARCHIVED");
  console.log("Additional strategy RPC: ZERO");`
);

// ==========================================
// VALIDATE REQUIRED ENGINES
// ==========================================

for (const name of [
  "strategy-opportunity-monitor.mjs",
  "strategy-signal-monitor.mjs",
]) {
  const file = path.join(ROOT, "scripts", name);

  if (!fs.existsSync(file)) {
    throw new Error("Motor bulunamadi: " + name);
  }

  execFileSync(
    process.execPath,
    ["--check", file],
    { stdio: "inherit" }
  );
}

// ==========================================
// BACKUP AND SAFE INSTALLATION
// ==========================================

fs.mkdirSync(BACKUP, { recursive: true });

fs.copyFileSync(
  FILE,
  path.join(BACKUP, "start-all.mjs")
);

try {
  fs.writeFileSync(TEMP, code, "utf8");

  execFileSync(
    process.execPath,
    ["--check", TEMP],
    { stdio: "inherit" }
  );

  fs.writeFileSync(FILE, code, "utf8");

  console.log("");
  console.log("====================================");
  console.log("SYSTEM LAUNCHER V1.8.7 READY");
  console.log("====================================");
  console.log("Total services: 8");
  console.log("Opportunity strategy: READY");
  console.log("Signal strategy: READY");
  console.log("Legacy history: PRESERVED");
  console.log("Duplicate protection: ACTIVE");
  console.log("Automatic restart: ACTIVE");
  console.log("Radar engines: UNCHANGED");
  console.log("Additional Helius RPC: ZERO");
  console.log("Syntax check: OK");
  console.log("Backup:", BACKUP);
  console.log("====================================");

} catch (error) {
  fs.writeFileSync(FILE, original, "utf8");
  throw error;

} finally {
  fs.rmSync(TEMP, { force: true });
}