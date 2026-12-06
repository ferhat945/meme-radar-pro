
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();

const FILE = path.join(
  ROOT,
  "scripts/strategy-monitor.mjs"
);

const BACKUP = path.join(
  ROOT,
  "backups",
  "before-v181-" + Date.now()
);

let code = fs.readFileSync(FILE, "utf8")
  .replace(/\r\n/g, "\n");

function replaceOnce(oldText, newText, label) {
  const count = code.split(oldText).length - 1;

  if (count !== 1) {
    throw new Error(
      "Upgrade aborted: " + label +
      " matches=" + count
    );
  }

  code = code.replace(oldText, () => newText);

  console.log("OK:", label);
}

// ==========================================
// VERSION
// ==========================================

replaceOnce(
  'const VERSION = "1.7.8";',
  'const VERSION = "1.8.1";',
  "Version"
);

// ==========================================
// SIGNAL VALIDATION
// ==========================================

replaceOnce(
  "function canBuy(token, source) {",
  `function getFreshSignal(token, source) {
  if (
    !source ||
    !isFresh(
      source.updatedAt,
      config.maxDataAgeMs
    )
  ) {
    return null;
  }

  const signal = token?.tradeSignal;

  if (
    !signal ||
    !isFresh(
      signal.evaluatedAt,
      Math.min(config.maxDataAgeMs, 20000)
    )
  ) {
    return null;
  }

  return signal;
}

function canBuy(token, source) {
  const signal = getFreshSignal(token, source);

  if (
    !signal ||
    !["BUY", "STRONG_BUY"].includes(signal.type)
  ) {
    return false;
  }

  // Prevent repeated entries from the same signal.
  if (
    !positive(signal.since) ||
    signal.since > signal.evaluatedAt
  ) {
    return false;
  }

  const signalLastExit = state.cooldowns[token.mint];

  if (
    isNumber(signalLastExit) &&
    signal.since <= signalLastExit
  ) {
    return false;
  }
`,
  "Signal-based entry"
);

// ==========================================
// ENTRY INFORMATION
// ==========================================

replaceOnce(
  "    entryOpportunityScore:\n      token.opportunityScore,",
  `    entrySignalType:
      token.tradeSignal.type,

    entrySignalSince:
      token.tradeSignal.since,

    entrySignalReasons:
      token.tradeSignal.reasons ?? [],

    entryOpportunityScore:
      token.opportunityScore,`,
  "Position signal information"
);

replaceOnce(
  '    reason: "qualified_opportunity",',
  `    reason:
      token.tradeSignal.type === "STRONG_BUY"
        ? "signal_strong_buy"
        : "signal_buy",

    signalType: token.tradeSignal.type,

    signalReasons:
      token.tradeSignal.reasons ?? [],`,
  "Buy history"
);

// ==========================================
// CLOSED TRADE INFORMATION
// ==========================================

replaceOnce(
  "    entryOpportunityScore:\n      position.entryOpportunityScore,",
  `    entrySignalType:
      position.entrySignalType ?? null,

    entrySignalSince:
      position.entrySignalSince ?? null,

    entrySignalReasons:
      position.entrySignalReasons ?? [],

    entryOpportunityScore:
      position.entryOpportunityScore,`,
  "Closed trade signal information"
);

// ==========================================
// SIGNAL-BASED EXIT
// ==========================================

replaceOnce(
  `    if (token?.opportunityBlocked === true) {
      sell(position, price, "risk_exit");
      continue;
    }`,
  `    const signal = getFreshSignal(token, source);

    if (signal?.type === "AVOID") {
      sell(position, price, "signal_avoid");
      continue;
    }

    if (signal?.type === "SELL") {
      sell(position, price, "signal_sell");
      continue;
    }

    if (
      source &&
      isFresh(source.updatedAt, config.maxDataAgeMs) &&
      token?.opportunityBlocked === true
    ) {
      sell(position, price, "risk_exit");
      continue;
    }`,
  "Signal-based exit"
);

// ==========================================
// STARTUP INFORMATION
// ==========================================

replaceOnce(
  "function getFreshSignal(token, source) {",
  `console.log("SMART SIGNAL TRADING: V1.8.1");
console.log("ENTRY: BUY / STRONG_BUY");
console.log("EXIT: SELL / AVOID / RISK RULES");
console.log("REAL TRADING: DISABLED");

function getFreshSignal(token, source) {`,
  "Startup information"
);

// ==========================================
// VALIDATION AND BACKUP
// ==========================================

const TEMP = FILE + ".upgrade.mjs";

try {
  fs.writeFileSync(TEMP, code, "utf8");

  const check = spawnSync(
    process.execPath,
    ["--check", TEMP],
    {
      encoding: "utf8",
      windowsHide: true
    }
  );

  if (check.error || check.status !== 0) {
    throw new Error(
      check.stderr ||
      "Syntax validation failed"
    );
  }

  fs.mkdirSync(BACKUP, {
    recursive: true
  });

  fs.copyFileSync(
    FILE,
    path.join(
      BACKUP,
      "strategy-monitor.mjs"
    )
  );

  for (const name of [
    "strategy.json",
    "strategy-config.json"
  ]) {
    const source = path.join(
      ROOT,
      "data",
      name
    );

    if (fs.existsSync(source)) {
      fs.copyFileSync(
        source,
        path.join(BACKUP, name)
      );
    }
  }

  fs.renameSync(TEMP, FILE);

  console.log("");
  console.log("======================================");
  console.log("MEME RADAR PRO V1.8.1");
  console.log("SMART SIGNAL TRADING: INSTALLED");
  console.log("SYNTAX CHECK: OK");
  console.log("PORTFOLIO: PRESERVED");
  console.log("TRADE HISTORY: PRESERVED");
  console.log("ADDITIONAL RPC REQUESTS: 0");
  console.log("REAL TRADING: DISABLED");
  console.log("UPGRADE SUCCESS");
  console.log("Backup:", BACKUP);
  console.log("======================================");

} finally {
  if (fs.existsSync(TEMP)) {
    fs.unlinkSync(TEMP);
  }
}
