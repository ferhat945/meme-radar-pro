import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// ==========================================
// MEME RADAR PRO
// PERFORMANCE UPGRADE V1.8.6
// ==========================================

const ROOT = process.cwd();
const VERSION = "1.8.6";

const walletFile = path.join(
  ROOT,
  "scripts",
  "wallet-monitor.mjs"
);

const opportunityFile = path.join(
  ROOT,
  "scripts",
  "opportunity-monitor.mjs"
);

const stamp = Date.now();

const backupDir = path.join(
  ROOT,
  "backups",
  `upgrade-v186-${stamp}`
);

function replaceOnce(source, pattern, replacement, label) {
  const regex =
    typeof pattern === "string"
      ? new RegExp(
          pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          "g"
        )
      : new RegExp(
          pattern.source,
          pattern.flags.includes("g")
            ? pattern.flags
            : pattern.flags + "g"
        );

  const matches = [...source.matchAll(regex)];

  if (matches.length !== 1) {
    throw new Error(
      `${label}: expected 1 match, found ${matches.length}`
    );
  }

  console.log("OK:", label);

  return source.replace(regex, () => replacement);
}

function checkSyntax(file) {
  execFileSync(
    process.execPath,
    ["--check", file],
    { stdio: "inherit" }
  );
}

let originalWallet;
let originalOpportunity;

let walletTemp;
let opportunityTemp;

let commitStarted = false;

try {
  console.log("=================================");
  console.log("MEME RADAR PRO V" + VERSION);
  console.log("PERFORMANCE UPGRADE");
  console.log("=================================");

  originalWallet = fs.readFileSync(walletFile, "utf8");
  originalOpportunity = fs.readFileSync(
    opportunityFile,
    "utf8"
  );

  let wallet = originalWallet.replace(/\r\n/g, "\n");

  let opportunity = originalOpportunity.replace(
    /\r\n/g,
    "\n"
  );

  // ==========================================
  // WALLET VERSION
  // ==========================================

  wallet = replaceOnce(
    wallet,
    'const VERSION = "1.8.2";',
    'const VERSION = "1.8.6";',
    "Wallet version"
  );

  // ==========================================
  // LIVE FILE
  // ==========================================

  wallet = replaceOnce(
    wallet,
    'const WALLETS_FILE = path.join(DATA_DIR, "wallets.json");',
    `const WALLETS_FILE = path.join(DATA_DIR, "wallets.json");

const WALLETS_LIVE_FILE = path.join(
  DATA_DIR,
  "wallets-live.json"
);

const ARCHIVE_SAVE_INTERVAL = 15000;

let lastArchiveSavedAt = 0;
let liveSaveErrors = 0;
let archiveSaveErrors = 0;
let liveSaveCount = 0;
let archiveSaveCount = 0;
let lastLiveSaveDurationMs = null;`,
    "Live file configuration"
  );

  // ==========================================
  // SAVE INTERVAL
  // ==========================================

  if (!wallet.includes("const SAVE_INTERVAL = 1000;")) {
    throw new Error("Unexpected Wallet save interval.");
  }

  // ==========================================
  // ATOMIC SAVE WITH WINDOWS RETRY
  // ==========================================

  wallet = replaceOnce(
    wallet,
    "async function saveData() {",
    `async function writeWalletJson(file, value) {
  const tempFile = file + "." + process.pid + ".tmp";

  try {
    const serialized = JSON.stringify(value);

    await fsp.writeFile(
      tempFile,
      serialized,
      "utf8"
    );

    const retryable = new Set([
      "EPERM",
      "EBUSY",
      "EACCES"
    ]);

    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await fsp.rename(tempFile, file);
        return;
      } catch (error) {
        if (
          !retryable.has(error.code) ||
          attempt === 3
        ) {
          throw error;
        }

        await new Promise((resolve) =>
          setTimeout(resolve, 50 * (attempt + 1))
        );
      }
    }
  } finally {
    await fsp.unlink(tempFile).catch(() => {});
  }
}

function buildCompactTokenStats(tokenStats) {
  const compact = {};

  for (const [mint, token] of Object.entries(tokenStats)) {
    compact[mint] = {
      mint: token.mint,

      walletStatus: token.walletStatus,
      walletUpdatedAt: token.walletUpdatedAt,
      walletLastTradeAt: token.walletLastTradeAt,
      walletCreator: token.walletCreator,
      walletQuoteStatus: token.walletQuoteStatus,

      livePrice: token.livePrice,

      walletStats1m: token.walletStats1m,
      walletStats5m: token.walletStats5m,
      walletStats15m: token.walletStats15m
    };
  }

  return compact;
}

async function saveData() {`,
    "Atomic save and compact token statistics"
  );

  // ==========================================
  // ARCHIVE SCHEDULING
  // ==========================================

  wallet = replaceOnce(
    wallet,
    /const now = Date\.now\(\);\s*const sorted = \[\.\.\.events\.values\(\)\]\s*\.sort\(sortEvents\);/,
    `const now = Date.now();

      const archiveDue =
        shuttingDown ||
        lastArchiveSavedAt === 0 ||
        now - lastArchiveSavedAt >= ARCHIVE_SAVE_INTERVAL;

      const sorted = [...events.values()]
        .sort(sortEvents);`,
    "Archive scheduling"
  );

  // ==========================================
  // SKIP EXPENSIVE ARCHIVE CALCULATIONS
  // ==========================================

  wallet = replaceOnce(
    wallet,
    /whaleWallets:\s*buildWalletStats\(sorted, now\),/,
    `whaleWallets:
          archiveDue
            ? buildWalletStats(sorted, now)
            : [],`,
    "Whale archive optimization"
  );

  wallet = replaceOnce(
    wallet,
    "events: [...events.values()],",
    `events: archiveDue
          ? [...events.values()]
          : [],`,
    "Full event archive scheduling"
  );

  // ==========================================
  // SEPARATE LIVE AND ARCHIVE WRITES
  // ==========================================

  wallet = replaceOnce(
    wallet,
    /const tempFile = WALLETS_FILE \+ "\.tmp";\s*await fsp\.writeFile\(\s*tempFile,\s*JSON\.stringify\(output\),\s*"utf8"\s*\);\s*await fsp\.rename\(\s*tempFile,\s*WALLETS_FILE\s*\);/,
    `const liveOutput = {
        version: VERSION,
        snapshotType: "compact_live",

        subscriptionMode: output.subscriptionMode,

        connected: output.connected,
        connectedAt: output.connectedAt,
        confirmedConnected: output.confirmedConnected,
        processedConnected: output.processedConnected,

        updatedAt: output.updatedAt,
        lastMessageAt: output.lastMessageAt,
        lastTradeAt: output.lastTradeAt,

        trackedTokenCount: output.trackedTokenCount,
        retainedEventCount: output.retainedEventCount,

        coverage: output.coverage,

        counters: { ...counters },

        latency: output.latency,

        tokenStats: buildCompactTokenStats(
          output.tokenStats
        ),

        performance: {
          liveIntervalMs: SAVE_INTERVAL,
          archiveIntervalMs: ARCHIVE_SAVE_INTERVAL,
          liveSaveCount,
          archiveSaveCount,
          liveSaveErrors,
          archiveSaveErrors,
          lastArchiveSavedAt,
          lastLiveSaveDurationMs
        }
      };

      try {
        await writeWalletJson(
          WALLETS_LIVE_FILE,
          liveOutput
        );

        liveSaveCount++;
        lastLiveSaveDurationMs = Date.now() - now;

      } catch (error) {
        liveSaveErrors++;
        counters.saveErrors++;

        console.error(
          "LIVE JSON SAVE ERROR:",
          safeError(error)
        );
      }

      if (archiveDue) {
        try {
          await writeWalletJson(
            WALLETS_FILE,
            output
          );

          lastArchiveSavedAt = Date.now();
          archiveSaveCount++;

        } catch (error) {
          archiveSaveErrors++;
          counters.saveErrors++;

          console.error(
            "ARCHIVE JSON SAVE ERROR:",
            safeError(error)
          );
        }
      }`,
    "Separate live and full archive saves"
  );

  // ==========================================
  // WALLET PERFORMANCE LOG
  // ==========================================

  wallet = replaceOnce(
    wallet,
    /console\.log\(\s*"JSON kayit hatasi:",\s*counters\.saveErrors\s*\);/,
    `console.log(
    "JSON kayit hatasi:",
    counters.saveErrors
  );

  console.log(
    "Live save count:",
    liveSaveCount
  );

  console.log(
    "Archive save count:",
    archiveSaveCount
  );

  console.log(
    "Live save errors:",
    liveSaveErrors
  );

  console.log(
    "Archive save errors:",
    archiveSaveErrors
  );

  console.log(
    "Live save duration MS:",
    lastLiveSaveDurationMs
  );`,
    "Performance diagnostics"
  );

  // ==========================================
  // OPPORTUNITY ENGINE
  // ==========================================

  opportunity = replaceOnce(
    opportunity,
    'const VERSION = "1.8.4";',
    'const VERSION = "1.8.6";',
    "Opportunity version"
  );

  opportunity = replaceOnce(
    opportunity,
    'readJson("wallets.json", null),',
    'readJson("wallets-live.json", null),',
    "Opportunity compact live source"
  );

  opportunity = replaceOnce(
    opportunity,
    "const WALLET_STALE_MS = 15000;",
    "const WALLET_STALE_MS = 5000;",
    "Reject stale wallet snapshots"
  );

  opportunity = replaceOnce(
    opportunity,
    /const walletEngine = safeObject\(\s*rawWallets\s*\);/,
    `const walletEngine = safeObject(
    rawWallets?.snapshotType === "compact_live" &&
    rawWallets?.version === "1.8.6"
      ? rawWallets
      : null
  );`,
    "Validate compact snapshot"
  );

  // ==========================================
  // BACKUPS
  // ==========================================

  fs.mkdirSync(backupDir, {
    recursive: true
  });

  fs.writeFileSync(
    path.join(backupDir, "wallet-monitor.mjs"),
    originalWallet
  );

  fs.writeFileSync(
    path.join(backupDir, "opportunity-monitor.mjs"),
    originalOpportunity
  );

  console.log("OK: Original files backed up");

  // ==========================================
  // SYNTAX VALIDATION BEFORE INSTALLATION
  // ==========================================

  walletTemp = path.join(
    ROOT,
    "scripts",
    `wallet-v186-check-${stamp}.mjs`
  );

  opportunityTemp = path.join(
    ROOT,
    "scripts",
    `opportunity-v186-check-${stamp}.mjs`
  );

  fs.writeFileSync(walletTemp, wallet, "utf8");

  fs.writeFileSync(
    opportunityTemp,
    opportunity,
    "utf8"
  );

  checkSyntax(walletTemp);
  checkSyntax(opportunityTemp);

  console.log("OK: Both syntax checks passed");

  // ==========================================
  // INSTALL
  // ==========================================

  commitStarted = true;

  fs.writeFileSync(walletFile, wallet, "utf8");

  fs.writeFileSync(
    opportunityFile,
    opportunity,
    "utf8"
  );

  checkSyntax(walletFile);
  checkSyntax(opportunityFile);

  // ==========================================
  // SUCCESS
  // ==========================================

  console.log("");
  console.log("=================================");
  console.log("V1.8.6 UPGRADE SUCCESSFUL");
  console.log("=================================");
  console.log("Wallet Engine: 1.8.6");
  console.log("Opportunity Engine: 1.8.6");
  console.log("Live interval: 1000 ms");
  console.log("Archive interval: 15000 ms");
  console.log("Max events: 30000");
  console.log("Additional Helius RPC: 0");
  console.log("UI changes: NONE");
  console.log("Backup:", backupDir);
  console.log("=================================");

} catch (error) {
  console.error("");
  console.error("UPGRADE FAILED:", error.message);

  if (commitStarted) {
    try {
      fs.writeFileSync(walletFile, originalWallet);
      fs.writeFileSync(
        opportunityFile,
        originalOpportunity
      );

      console.log("ROLLBACK SUCCESSFUL");

    } catch (rollbackError) {
      console.error(
        "ROLLBACK ERROR:",
        rollbackError.message
      );

      console.error("Backup location:", backupDir);
    }
  } else {
    console.log("Original source files unchanged.");
  }

  process.exitCode = 1;

} finally {
  for (const file of [walletTemp, opportunityTemp]) {
    if (file && fs.existsSync(file)) {
      try {
        fs.unlinkSync(file);
      } catch {
        // Temporary cleanup only.
      }
    }
  }
}