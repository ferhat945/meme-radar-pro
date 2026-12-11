import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FILE = path.resolve(
  "scripts/early-opportunity-monitor.mjs"
);

const BACKUP = path.resolve(
  "backups",
  "v196-" + Date.now()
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
    'const VERSION = "1.9.5";',
    'const VERSION = "1.9.6";'
  );

  replaceOnce(
    "const priceHistory = new Map();",
    `const HISTORY_FILE = path.join(
  DATA,
  "early-opportunity-history.json"
);

const TRACK_DURATION = 300000;
const DISPLAY_DURATION = 60000;
const HISTORY_RETENTION = 7 * 86400000;
const HORIZONS = [10, 30, 60, 300];
const MAX_HISTORY = 10000;

let opportunityHistory = [];
let lastHistorySaveAt = 0;

const priceHistory = new Map();`
  );

  replaceOnce(
    "async function priceLoop() {",
    `async function loadOpportunityHistory() {
  try {
    const data = await readJson(HISTORY_FILE);

    opportunityHistory = Array.isArray(data.records)
      ? data.records
      : [];

    console.log(
      "History loaded:",
      opportunityHistory.length
    );

  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

function getReturn(entry, current) {
  if (
    !Number.isFinite(entry) ||
    entry <= 0 ||
    !Number.isFinite(current) ||
    current <= 0
  ) {
    return null;
  }

  return round(
    (current / entry - 1) * 100,
    4
  );
}

function getActiveHistory(now) {
  return opportunityHistory.filter(
    (record) =>
      now - record.detectedAt <= TRACK_DURATION
  );
}

function updateOpportunityHistory(now) {
  const activeMints = new Set();

  for (const token of candidates) {
    if (
      token.stage !== "EARLY_MOVEMENT" &&
      token.stage !== "STRENGTHENING"
    ) {
      continue;
    }

    activeMints.add(token.mint);

    let record = opportunityHistory.find(
      (item) =>
        item.mint === token.mint &&
        now - item.detectedAt <= TRACK_DURATION
    );

    if (!record) {
      record = {
        id: token.mint + "-" + now,

        mint: token.mint,
        symbol: token.symbol,
        name: token.name,

        detectedAt: now,
        lastSignalAt: now,

        initialStage: token.stage,
        latestStage: token.stage,

        initialScore: token.score,
        highestScore: token.score,

        initialNetSol: token.window10s.netSol,
        initialBuyers: token.window10s.uniqueBuyers,

        initialReserve: token.realSolReserves,

        initialWarnings: [...token.warnings],

        entryPriceUsd: null,
        entryPriceAt: null,

        latestPriceUsd: null,
        latestPriceAt: null,

        returnPercent: null,
        maxReturnPercent: null,
        minReturnPercent: null,

        checkpoints: {},

        status: "active",

        priceSource: "jupiter_price_v3",

        executionVerified: false,
        tradingCostsIncluded: false,

        jupiterUrl: token.jupiterUrl
      };

      opportunityHistory.unshift(record);

      console.log(
        "NEW OPPORTUNITY:",
        token.symbol,
        "| Score:", token.score,
        "| Net SOL:", token.window10s.netSol
      );
    }

    record.lastSignalAt = now;
    record.latestStage = token.stage;

    record.highestScore = Math.max(
      record.highestScore,
      token.score
    );
  }

  for (const record of opportunityHistory) {
    const elapsed = now - record.detectedAt;

    if (elapsed > TRACK_DURATION + 5000) {
      record.status = "completed";
      continue;
    }

    record.status = activeMints.has(record.mint)
      ? "active"
      : "tracking";

    const price = latestPrices.get(record.mint);

    if (
      !price ||
      price.observedAt < record.detectedAt ||
      now - price.observedAt >
        SETTINGS.maxPriceAgeMs
    ) {
      continue;
    }

    if (
      record.entryPriceUsd === null &&
      price.observedAt - record.detectedAt <= 5000
    ) {
      record.entryPriceUsd = price.price;
      record.entryPriceAt = price.observedAt;

      record.entryDelayMs =
        price.observedAt - record.detectedAt;
    }

    if (
      record.entryPriceUsd === null ||
      price.observedAt > record.detectedAt +
        TRACK_DURATION + 5000
    ) {
      continue;
    }

    record.latestPriceUsd = price.price;
    record.latestPriceAt = price.observedAt;

    const result = getReturn(
      record.entryPriceUsd,
      price.price
    );

    record.returnPercent = result;

    record.maxReturnPercent = Math.max(
      record.maxReturnPercent ?? 0,
      result
    );

    record.minReturnPercent = Math.min(
      record.minReturnPercent ?? 0,
      result
    );

    for (const seconds of HORIZONS) {
      const key = String(seconds);

      if (record.checkpoints[key]) continue;

      const target =
        record.detectedAt + seconds * 1000;

      if (
        price.observedAt >= target &&
        price.observedAt <= target + 5000
      ) {
        record.checkpoints[key] = {
          seconds,
          observedAt: price.observedAt,
          priceUsd: price.price,
          returnPercent: result,

          delayMs: price.observedAt - target,

          executionVerified: false
        };
      }
    }
  }

  opportunityHistory = opportunityHistory
    .filter(
      (record) =>
        now - record.detectedAt <= HISTORY_RETENTION
    )
    .slice(0, MAX_HISTORY);
}

async function saveOpportunityHistory(now) {
  if (now - lastHistorySaveAt < 2000) {
    return;
  }

  const temp =
    HISTORY_FILE + "." + process.pid + ".tmp";

  const measured = opportunityHistory.filter(
    (record) => record.entryPriceUsd !== null
  );

  const completed = opportunityHistory.filter(
    (record) => record.status === "completed"
  );

  await fs.writeFile(
    temp,
    JSON.stringify({
      version: VERSION,
      updatedAt: now,

      totalDetected: opportunityHistory.length,
      measuredCount: measured.length,
      completedCount: completed.length,

      executionVerified: false,
      tradingCostsIncluded: false,
      modelBacktested: false,

      records: opportunityHistory
    })
  );

  await fs.rename(temp, HISTORY_FILE);

  lastHistorySaveAt = now;
}

async function priceLoop() {`
  );

  replaceOnce(
    `      const mints = candidates
        .slice(0, SETTINGS.maxPriceTokens)
        .map((token) => token.mint);`,
    `      const nowForSelection = Date.now();

      const activeSignals = candidates
        .filter(
          (token) =>
            token.stage === "EARLY_MOVEMENT" ||
            token.stage === "STRENGTHENING"
        )
        .map((token) => token.mint);

      const trackedMints = getActiveHistory(
        nowForSelection
      )
        .sort(
          (a, b) =>
            (latestPrices.get(a.mint)?.observedAt || 0) -
            (latestPrices.get(b.mint)?.observedAt || 0)
        )
        .map((record) => record.mint);

      const remainingMints = candidates.map(
        (token) => token.mint
      );

      const mints = [
        ...new Set([
          ...activeSignals,
          ...trackedMints,
          ...remainingMints
        ])
      ].slice(0, SETTINGS.maxPriceTokens);`
  );

  replaceOnce(
    "    const earlyCount = candidates.filter(",
    `    try {
      updateOpportunityHistory(Date.now());

      await saveOpportunityHistory(Date.now());

    } catch (error) {
      console.error(
        "HISTORY ERROR:",
        error.message
      );
    }

    const earlyCount = candidates.filter(`
  );

  replaceOnce(
    `        candidates,
      });`,
    `        recentOpportunities:
          opportunityHistory.filter(
            (record) =>
              Date.now() - record.detectedAt <=
                DISPLAY_DURATION
          ),

        trackedOpportunityCount:
          getActiveHistory(Date.now()).length,

        totalDetectedOpportunities:
          opportunityHistory.length,

        candidates,
      });`
  );

  replaceOnce(
    `  await Promise.all([
    scanLoop(),
    priceLoop(),
  ]);`,
    `  await loadOpportunityHistory();

  await Promise.all([
    scanLoop(),
    priceLoop(),
  ]);`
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
  console.log("V1.9.6 UPDATE SUCCESSFUL");
  console.log("==============================");
  console.log("JavaScript syntax: PASSED");
  console.log("Opportunity retention: 60 seconds");
  console.log("Price tracking: 5 minutes");
  console.log("Checkpoints: 10, 30, 60, 300 sec");
  console.log("History retention: 7 days");
  console.log("Jupiter request interval: UNCHANGED");
  console.log("Additional Helius RPC: NONE");
  console.log("Other engines: UNCHANGED");
  console.log("Real trading: DISABLED");
  console.log("Backup:", BACKUP);
  console.log("==============================");

} catch (error) {
  console.error(
    "UPDATE FAILED:",
    error.message
  );

  process.exitCode = 1;
}