import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();

const FILES = {
  strategy: "scripts/strategy-realistic-monitor.mjs",
  api: "app/api/settings/jupiter/route.ts",
  panel: "app/components/JupiterSettingsPanel.tsx",
};

const BACKUP = path.join(
  ROOT,
  "backups",
  `v191-${Date.now()}`
);

const originals = new Map();
const changes = new Map();

const DEFAULTS = {
  smartExitEnabled: 1,
  earlyProfitUsdc: 5,
  profitProtectionStartPercent: 5,
  trailingDrawdownPercent: 3,
  earlyExitOnWeakness: 1,
};

const NEW_FIELDS = [
  [
    "smartExitEnabled",
    "Akilli satis (0: Kapali, 1: Acik)",
    0, 1, 1, ""
  ],
  [
    "earlyProfitUsdc",
    "Erken net kar hedefi",
    0, 10000, 0.5, "USDC"
  ],
  [
    "profitProtectionStartPercent",
    "Kar koruma baslangici",
    1, 1000, 0.5, "%"
  ],
  [
    "trailingDrawdownPercent",
    "Zirveden geri cekilme",
    0.5, 50, 0.5, "%"
  ],
  [
    "earlyExitOnWeakness",
    "Zayif momentumda erken satis (0/1)",
    0, 1, 1, ""
  ],
];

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
      `PATCH_MATCH_ERROR (${count}): ` +
      oldText.slice(0, 150)
    );
  }

  return source.replace(oldText, newText);
}

function appendFields(source) {
  const pattern =
    /(const FIELDS(?:\s*:[\s\S]*?)?\s*=\s*)(\[\[.*?\]\])(\s*;)/;

  const match = source.match(pattern);

  if (!match) {
    throw new Error("FIELDS_NOT_FOUND");
  }

  const fields = JSON.parse(match[2]);

  if (
    fields.some(
      field => field[0] === "smartExitEnabled"
    )
  ) {
    throw new Error(
      "SMART_EXIT_ALREADY_INSTALLED"
    );
  }

  fields.push(...NEW_FIELDS);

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
  console.log("V1.9.1 SMART EXIT UPDATE");
  console.log("====================================");

  let strategy = read(FILES.strategy);
  let api = read(FILES.api);
  let panel = read(FILES.panel);

  if (strategy.includes("function getSmartExitReason(")) {
    throw new Error(
      "V1.9.1_ALREADY_INSTALLED"
    );
  }

  // =====================================
  // 1. STRATEGY DEFAULT CONFIGURATION
  // =====================================

  strategy = replaceOnce(
    strategy,
    "const DEFAULT_CONFIG = {",
    `const DEFAULT_CONFIG = {
  smartExitEnabled: 1,
  earlyProfitUsdc: 5,
  profitProtectionStartPercent: 5,
  trailingDrawdownPercent: 3,
  earlyExitOnWeakness: 1,`
  );

  strategy = replaceOnce(
    strategy,
    "  const limits = {",
    `  const limits = {
    smartExitEnabled: [0, 1],
    earlyProfitUsdc: [0, 10000],
    profitProtectionStartPercent: [1, 1000],
    trailingDrawdownPercent: [0.5, 50],
    earlyExitOnWeakness: [0, 1],`
  );

  // Validate binary switches.

  strategy = replaceOnce(
    strategy,
    "  return next;",
    `  if (
    ![0, 1].includes(next.smartExitEnabled) ||
    ![0, 1].includes(next.earlyExitOnWeakness)
  ) {
    throw new Error(
      "INVALID_SMART_EXIT_SWITCH"
    );
  }

  return next;`
  );

  console.log("SMART EXIT CONFIG: READY");

  // =====================================
  // 2. SMART EXIT ENGINE
  // =====================================

  const smartExitCode = `
function getSmartExitReason(
  position,
  exit,
  source
) {
  if (
    !Number.isFinite(exit.returnPercent)
  ) {
    return null;
  }

  const currentReturn = exit.returnPercent;

  const currentPnl =
    Number.isFinite(exit.pnl)
      ? exit.pnl
      : Number.isFinite(position.unrealizedPnl)
        ? position.unrealizedPnl
        : null;

  const previousPeak =
    Number.isFinite(position.smartPeakReturnPercent)
      ? position.smartPeakReturnPercent
      : currentReturn;

  const peak = Math.max(
    previousPeak,
    currentReturn
  );

  position.smartPeakReturnPercent = peak;
  position.smartPeakUpdatedAt = Date.now();

  if (config.smartExitEnabled !== 1) {
    position.smartProtectionArmed = false;
    position.smartProtectionFloorPercent = null;
    return null;
  }

  // =====================================
  // TRAILING PROFIT PROTECTION
  // =====================================

  const activation =
    config.profitProtectionStartPercent;

  const drawdown =
    config.trailingDrawdownPercent;

  const protectionArmed =
    peak >= activation;

  const protectionFloor =
    protectionArmed
      ? Math.max(0, peak - drawdown)
      : null;

  position.smartProtectionArmed =
    protectionArmed;

  position.smartProtectionFloorPercent =
    protectionFloor;

  if (
    protectionArmed &&
    currentReturn <= protectionFloor
  ) {
    return "trailing_profit";
  }

  // =====================================
  // FRESH MARKET / WALLET EVIDENCE
  // =====================================

  const token =
    source?.tokenStats?.[position.mint];

  const sourceFresh =
    Number.isFinite(source?.updatedAt) &&
    Date.now() - source.updatedAt >= -1000 &&
    Date.now() - source.updatedAt <=
      config.maxDataAgeMs;

  const signal = sourceFresh
    ? getFreshSignal(token, source)
    : null;

  const walletFresh =
    sourceFresh &&
    token?.walletFresh === true;

  const stats =
    token?.walletStats1m;

  function firstNumber(...values) {
    for (const value of values) {
      if (
        typeof value === "number" &&
        Number.isFinite(value)
      ) {
        return value;
      }
    }

    return null;
  }

  const netSol = firstNumber(
    stats?.netSol,
    stats?.netFlowSol,
    token?.walletNetSol1m
  );

  const buyRatio = firstNumber(
    stats?.buyRatio,
    stats?.buyRatioPercent,
    token?.walletBuyRatio1m
  );

  const creatorSells = firstNumber(
    stats?.creatorSells,
    stats?.creatorSellCount,
    token?.creatorSells1m
  );

  // Negative flow is used only when fresh.
  // Unknown fields do not become risk signals.

  const negativeFlow =
    walletFresh &&
    netSol !== null &&
    netSol < 0;

  const creatorSelling =
    walletFresh &&
    creatorSells !== null &&
    creatorSells > 0;

  const weakMomentum =
    signal?.type === "SELL" ||
    signal?.type === "AVOID" ||
    negativeFlow ||
    creatorSelling;

  const strongMomentum =
    signal?.type === "STRONG_BUY" ||
    (
      signal?.type === "BUY" &&
      walletFresh &&
      netSol !== null &&
      netSol > 0 &&
      !creatorSelling
    );

  position.smartExitAnalysis = {
    updatedAt: Date.now(),
    sourceFresh,
    walletFresh,
    netSol,
    buyRatio,
    creatorSells,
    weakMomentum,
    strongMomentum,
    currentPnl,
    currentReturn,
    peakReturnPercent: peak,
    protectionFloorPercent: protectionFloor,
  };

  // =====================================
  // EARLY NET PROFIT EXIT
  // =====================================

  const profitTargetReached =
    config.earlyProfitUsdc > 0 &&
    currentPnl !== null &&
    currentPnl >= config.earlyProfitUsdc;

  if (profitTargetReached) {
    // Strong momentum can continue running.
    // The trailing protection remains active.

    if (
      config.earlyExitOnWeakness === 0 ||
      weakMomentum ||
      !strongMomentum
    ) {
      return "early_profit";
    }
  }

  return null;
}

`;

  strategy = replaceOnce(
    strategy,
    "async function managePositions() {",
    smartExitCode +
    "async function managePositions() {"
  );

  // Existing stop-loss, risk exits and
  // take-profit retain priority.

  strategy = replaceOnce(
    strategy,
    `    if (reason) {
      position.exitRequestedReason = reason;

      sell(`,
    `    const smartReason = getSmartExitReason(
      position,
      exit,
      source
    );

    if (!reason && smartReason) {
      reason = smartReason;
    }

    if (reason) {
      position.exitRequestedReason = reason;

      sell(`
  );

  console.log("SMART EXIT ENGINE: READY");

  // =====================================
  // 3. SETTINGS API
  // =====================================

  api = appendFields(api);

  const defaultsPattern =
    /const DEFAULTS = (\{[^\n]*\});/;

  const defaultsMatch =
    api.match(defaultsPattern);

  if (!defaultsMatch) {
    throw new Error(
      "API_DEFAULTS_NOT_FOUND"
    );
  }

  const apiDefaults = {
    ...JSON.parse(defaultsMatch[1]),
    ...DEFAULTS,
  };

  api = api.replace(
    defaultsPattern,
    () =>
      "const DEFAULTS = " +
      JSON.stringify(apiDefaults) +
      ";"
  );

  api = replaceOnce(
    api,
    "      !Number.isInteger(next.maxPositions) ||",
    `      ![0, 1].includes(next.smartExitEnabled) ||
      ![0, 1].includes(next.earlyExitOnWeakness) ||
      !Number.isInteger(next.maxPositions) ||`
  );

  console.log("SMART EXIT API: READY");

  // =====================================
  // 4. SETTINGS DASHBOARD
  // =====================================

  panel = appendFields(panel);

  panel = replaceOnce(
    panel,
    "Bağımsız strateji ayarları • V1.9.0",
    "Bağımsız strateji ayarları • V1.9.1"
  );

  panel = replaceOnce(
    panel,
    `          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">`,
    `          <div className="mb-5 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4">
            <h3 className="font-bold text-cyan-400">
              Akıllı Satış ve Kâr Koruma
            </h3>

            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              Jupiter satış teklifine göre net kâr hesaplanır.
              Erken kâr hedefi, momentum ve zirveden geri
              çekilme birlikte değerlendirilir.
              Yeni akıllı satış ayarları açık pozisyonlara
              da uygulanır.
            </p>

            <p className="mt-2 text-xs text-amber-400">
              0 = Kapalı, 1 = Açık.
              Erken net kâr hedefi 0 ise erken kâr
              satışı devre dışı kalır.
              Kâr koruma sınırı satış garantisi değildir.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">`
  );

  console.log("SMART EXIT PANEL: READY");

  // =====================================
  // 5. PREPARE INSTALLATION
  // =====================================

  changes.set(FILES.strategy, strategy);
  changes.set(FILES.api, api);
  changes.set(FILES.panel, panel);

  // =====================================
  // 6. BACKUP
  // =====================================

  for (const file of changes.keys()) {
    const full = path.join(ROOT, file);

    const original =
      fs.readFileSync(full);

    originals.set(file, original);

    const backupFile =
      path.join(BACKUP, file);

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

    execFileSync(
      process.execPath,
      ["--check", FILES.strategy],
      { stdio: "inherit" }
    );

    console.log(
      "JAVASCRIPT CHECK: PASSED"
    );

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

    console.log(
      "TYPESCRIPT CHECK: PASSED"
    );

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
  console.log("V1.9.1 INSTALLATION SUCCESSFUL");
  console.log("====================================");
  console.log("Smart exit: ENABLED");
  console.log("Early profit target: 5 USDC");
  console.log("Profit protection start: 5%");
  console.log("Trailing drawdown: 3 percentage points");
  console.log("Existing risk exits: PRESERVED");
  console.log("Existing buy rules: PRESERVED");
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