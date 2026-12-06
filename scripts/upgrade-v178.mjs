import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();

const FILE = path.join(
  ROOT,
  "scripts",
  "strategy-monitor.mjs"
);

const BACKUP = path.join(
  ROOT,
  "backups",
  `before-v178-${Date.now()}`
);

const original = fs.readFileSync(FILE, "utf8");

let code = original;

function replaceOnce(search, replacement, label) {
  const matches = code.match(search);

  if (!matches || matches.length !== 1) {
    throw new Error(
      `Upgrade aborted: ${label}`
    );
  }

  code = code.replace(search, replacement);

  console.log("OK:", label);
}

replaceOnce(
  /const VERSION = "[^"]+";/g,
  'const VERSION = "1.7.8";',
  "Version"
);

replaceOnce(
  /function getPrice\(token, source\) \{[\s\S]*?\n\}/g,
  `let marketSnapshot = {};

function loadMarketSnapshot() {
  try {
    const data = readJson(
      path.join(DATA_DIR, "market.json")
    );

    marketSnapshot =
      data &&
      typeof data === "object" &&
      !Array.isArray(data)
        ? data
        : {};
  } catch {
    marketSnapshot = {};
  }
}

function getMarketRecord(mint) {
  if (!validMint(mint)) return null;

  const record = marketSnapshot[mint];

  if (
    !record ||
    record.marketStatus !== "indexed" ||
    !positive(record.price) ||
    !isFresh(
      record.marketUpdatedAt,
      config.maxDataAgeMs
    )
  ) {
    return null;
  }

  return record;
}

function getPositionPrice(mint) {
  return getMarketRecord(mint)?.price ?? null;
}

function getPrice(token, source) {
  if (
    !source ||
    !isFresh(
      source.updatedAt,
      config.maxDataAgeMs
    ) ||
    !token ||
    token.marketFresh !== true
  ) {
    return null;
  }

  return getPositionPrice(token.mint);
}`,
  "Direct market price integration"
);

replaceOnce(
  /const price =\s*getPrice\(token, source\);/g,
  `const price =
      getPositionPrice(position.mint);`,
  "Independent position exit pricing"
);

replaceOnce(
  /if\s*\(\s*token(?:\?\.|\.)opportunityBlocked\s*===\s*true\s*\)\s*\{/g,
  `if (token?.opportunityBlocked === true) {`,
  "Missing token protection"
);

replaceOnce(
  /position\.lastPriceAt = Date\.now\(\);/g,
  `position.lastPriceAt =
      getMarketRecord(position.mint)
        ?.marketUpdatedAt ?? null;

    position.priceSource = "dexscreener";`,
  "Actual price timestamp"
);

replaceOnce(
  /const price = getPrice\(\s*source\?\.tokenStats\[position\.mint\],\s*source\s*\);/g,
  `const price =
      getPositionPrice(position.mint);`,
  "Independent portfolio valuation"
);

replaceOnce(
  /managePositions\(source\);/g,
  `loadMarketSnapshot();

  managePositions(source);`,
  "Market snapshot per round"
);

replaceOnce(
  /function markUnknown\(position\) \{/g,
  `function markUnknown(position) {
  position.lastPriceAt = null;
  position.priceSource = null;`,
  "Unknown price protection"
);

replaceOnce(
  /position\.priceFresh = true;\s*position\.currentPrice = price;\s*position\.currentValue = exit\.net;\s*position\.unrealizedPnl = exit\.pnl;\s*position\.returnPercent = exit\.returnPercent;\s*\}/g,
  `position.priceFresh = true;
    position.currentPrice = price;
    position.currentValue = exit.net;
    position.unrealizedPnl = exit.pnl;
    position.returnPercent = exit.returnPercent;

    position.lastPriceAt =
      getMarketRecord(position.mint)
        ?.marketUpdatedAt ?? null;

    position.priceSource = "dexscreener";
  }`,
  "Portfolio price timestamp"
);

fs.mkdirSync(BACKUP, {
  recursive: true
});

fs.copyFileSync(
  FILE,
  path.join(BACKUP, "strategy-monitor.mjs")
);

for (const name of [
  "strategy.json",
  "strategy-config.json"
]) {
  const source = path.join(ROOT, "data", name);

  if (fs.existsSync(source)) {
    fs.copyFileSync(
      source,
      path.join(BACKUP, name)
    );
  }
}

const TEMP = path.join(
  ROOT,
  "scripts",
  "strategy-monitor-v178-check.mjs"
);

fs.writeFileSync(TEMP, code, "utf8");

const check = spawnSync(
  process.execPath,
  ["--check", TEMP],
  { encoding: "utf8" }
);

if (check.status !== 0) {
  fs.unlinkSync(TEMP);

  throw new Error(
    check.stderr || "Syntax check failed"
  );
}

fs.renameSync(TEMP, FILE);

console.log("");
console.log("=================================");
console.log("MEME RADAR PRO V1.7.8");
console.log("=================================");
console.log("SYNTAX CHECK: OK");
console.log("UPGRADE: SUCCESS");
console.log("Direct market pricing: ACTIVE");
console.log("Independent exits: ACTIVE");
console.log("Stale price protection: ACTIVE");
console.log("Additional Helius RPC: NONE");
console.log("Real transactions: DISABLED");
console.log("Existing positions: PRESERVED");
console.log("Trade history: PRESERVED");
console.log("Backup:", BACKUP);
console.log("=================================");