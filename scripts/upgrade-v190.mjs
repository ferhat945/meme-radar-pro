import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();

const FILES = {
  execution: "scripts/jupiter-execution.mjs",
  strategy: "scripts/strategy-realistic-monitor.mjs",
  api: "app/api/settings/jupiter/route.ts",
  panel: "app/components/JupiterSettingsPanel.tsx",
};

const BACKUP = path.join(
  ROOT,
  "backups",
  `v190-${Date.now()}`
);

const originals = new Map();
const changes = new Map();

const LIMITS = {
  tradeBudget: [5, 150],
  minTradeBudget: [5, 150],
  maxPositions: [1, 20],
  minOpportunityScore: [0, 100],
  minDataQualityScore: [0, 70],
  minRealSol: [5, 1000000],
  slippageBps: [10, 500],
  maxImpactPct: [0.1, 10],
  maxRoundTripLossPct: [1, 15],
  maxQuoteAgeMs: [1000, 5000],
};

function read(file) {
  return fs.readFileSync(
    path.join(ROOT, file),
    "utf8"
  ).replace(/\r\n/g, "\n");
}

function replaceOnce(source, oldText, newText) {
  const count = source.split(oldText).length - 1;

  if (count !== 1) {
    throw new Error(
      `PATCH_MATCH_ERROR (${count}): ${oldText}`
    );
  }

  return source.replace(oldText, newText);
}

function updateLimit(source, key, min, max) {
  const pattern = new RegExp(
    "(\\b" + key + "\\s*:\\s*)\\[" +
    "\\s*[\\d.]+\\s*,\\s*[\\d.]+\\s*\\]",
    "g"
  );

  const matches = [...source.matchAll(pattern)];

  if (matches.length !== 1) {
    throw new Error(
      "LIMIT_NOT_FOUND: " + key +
      " matches=" + matches.length
    );
  }

  return source.replace(
    pattern,
    (_, prefix) =>
      prefix + "[" + min + ", " + max + "]"
  );
}

function updateFields(source) {
  const pattern =
    /(const FIELDS(?:\s*:[\s\S]*?)?\s*=\s*)(\[\[.*?\]\])(\s*;)/;

  const match = source.match(pattern);

  if (!match) {
    throw new Error("FIELDS_NOT_FOUND");
  }

  const fields = JSON.parse(match[2]);
  const updated = new Set();

  for (const field of fields) {
    const key = field[0];

    if (!LIMITS[key]) continue;

    field[2] = LIMITS[key][0];
    field[3] = LIMITS[key][1];

    updated.add(key);
  }

  for (const key of Object.keys(LIMITS)) {
    if (!updated.has(key)) {
      throw new Error(
        "FIELD_NOT_FOUND: " + key
      );
    }
  }

  return source.replace(
    pattern,
    () =>
      match[1] +
      JSON.stringify(fields) +
      match[3]
  );
}

try {
  console.log("");
  console.log("====================================");
  console.log("MEME RADAR PRO");
  console.log("V1.9.0 SETTINGS RANGE UPDATE");
  console.log("====================================");

  let execution = read(FILES.execution);
  let strategy = read(FILES.strategy);
  let api = read(FILES.api);
  let panel = read(FILES.panel);

  // =====================================
  // 1. JUPITER EXECUTION LIMITS
  // =====================================

  execution = updateLimit(
    execution,
    "slippageBps",
    10,
    500
  );

  execution = updateLimit(
    execution,
    "maxImpactPct",
    0.1,
    10
  );

  execution = updateLimit(
    execution,
    "maxRoundTripLossPct",
    1,
    15
  );

  execution = updateLimit(
    execution,
    "maxQuoteAgeMs",
    1000,
    5000
  );

  // Remove the internal 30 SOL floor.
  // The saved strategy config remains unchanged.

  execution = replaceOnce(
    execution,
    "minRealSol: 30,",
    "minRealSol: 5,"
  );

  // Allow dynamic budgets below 25 USDC.

  execution = replaceOnce(
    execution,
    "const minimum = Math.max(25, minimumUsdc);",
    "const minimum = Math.max(5, minimumUsdc);"
  );

  // Add intermediate budget options.

  execution = replaceOnce(
    execution,
    `      100,
      50,
      minimum,`,
    `      100,
      75,
      50,
      25,
      15,
      10,
      minimum,`
  );

  console.log("JUPITER EXECUTION LIMITS: READY");

  // =====================================
  // 2. REALISTIC STRATEGY LIMITS
  // =====================================

  const strategyKeys = [
    "tradeBudget",
    "minTradeBudget",
    "maxPositions",
    "minOpportunityScore",
    "minDataQualityScore",
    "minRealSol",
  ];

  for (const key of strategyKeys) {
    const [min, max] = LIMITS[key];

    strategy = updateLimit(
      strategy,
      key,
      min,
      max
    );
  }

  // Preserve compatibility with existing
  // V1.8.8 and V1.8.9 portfolio records.

  const versionCheck =
    /saved\.version\s*!==\s*VERSION/g;

  const versionMatches = [
    ...strategy.matchAll(versionCheck)
  ];

  if (versionMatches.length === 1) {
    strategy = strategy.replace(
      versionCheck,
      `!["1.8.8", "1.8.9", VERSION].includes(saved.version)`
    );
  } else {
    throw new Error(
      "STATE_VERSION_CHECK_NOT_FOUND"
    );
  }

  // Keep the engine version unchanged.
  // This update does not require a new state schema.

  console.log("STRATEGY LIMITS: READY");
  console.log("STATE COMPATIBILITY: READY");

  // =====================================
  // 3. SETTINGS API LIMITS
  // =====================================

  api = updateFields(api);

  console.log("SETTINGS API LIMITS: READY");

  // =====================================
  // 4. SETTINGS PANEL LIMITS
  // =====================================

  panel = updateFields(panel);

  panel = replaceOnce(
    panel,
    "Bağımsız strateji ayarları • V1.8.9",
    "Bağımsız strateji ayarları • V1.9.0"
  );

  panel = replaceOnce(
    panel,
    `Sanal işlem aktif. Gerçek cüzdan işlemleri kapalı.`,
    `Sanal test modu. Gerçek cüzdan işlemleri kapalı.`
  );

  console.log("SETTINGS PANEL LIMITS: READY");

  // =====================================
  // 5. PREPARE FILES
  // =====================================

  changes.set(FILES.execution, execution);
  changes.set(FILES.strategy, strategy);
  changes.set(FILES.api, api);
  changes.set(FILES.panel, panel);

  // =====================================
  // 6. BACKUP ORIGINAL FILES
  // =====================================

  for (const file of changes.keys()) {
    const full = path.join(ROOT, file);
    const original = fs.readFileSync(full);

    originals.set(file, original);

    const backupFile = path.join(
      BACKUP,
      file
    );

    fs.mkdirSync(
      path.dirname(backupFile),
      { recursive: true }
    );

    fs.writeFileSync(
      backupFile,
      original
    );
  }

  console.log("BACKUP: CREATED");

  // =====================================
  // 7. INSTALL AND VERIFY
  // =====================================

  try {
    for (const [file, content] of changes) {
      fs.writeFileSync(
        path.join(ROOT, file),
        content,
        "utf8"
      );

      console.log("UPDATED:", file);
    }

    for (const file of [
      FILES.execution,
      FILES.strategy,
    ]) {
      execFileSync(
        process.execPath,
        ["--check", file],
        { stdio: "inherit" }
      );
    }

    console.log("JAVASCRIPT CHECK: PASSED");

    const tsc = path.join(
      ROOT,
      "node_modules",
      "typescript",
      "bin",
      "tsc"
    );

    execFileSync(
      process.execPath,
      [tsc, "--noEmit"],
      { stdio: "inherit" }
    );

    console.log("TYPESCRIPT CHECK: PASSED");

  } catch (error) {
    for (const [file, original] of originals) {
      fs.writeFileSync(
        path.join(ROOT, file),
        original
      );
    }

    throw new Error(
      "INSTALLATION_FAILED_ROLLED_BACK: " +
      error.message
    );
  }

  console.log("");
  console.log("====================================");
  console.log("V1.9.0 INSTALLATION SUCCESSFUL");
  console.log("====================================");
  console.log("Minimum SOL reserve: 5");
  console.log("Trade budget range: 5 - 150 USDC");
  console.log("Maximum positions: 20");
  console.log("Opportunity score: 0 - 100");
  console.log("Data quality score: 0 - 70");
  console.log("Maximum impact limit: 10%");
  console.log("Maximum round-trip loss: 15%");
  console.log("Maximum slippage: 5%");
  console.log("Maximum quote age: 5000 ms");
  console.log("------------------------------------");
  console.log("Saved config modified: NO");
  console.log("Portfolio reset: NO");
  console.log("Trade history deleted: NO");
  console.log("Real trading: DISABLED");
  console.log("Additional Helius RPC: NONE");
  console.log("Backup:", BACKUP);
  console.log("====================================");

} catch (error) {
  console.error("");
  console.error(
    "INSTALLATION ERROR:",
    error.message
  );

  process.exitCode = 1;
}