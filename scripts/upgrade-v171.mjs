import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const SCRIPTS = path.join(ROOT, "scripts");

const BACKUP = path.join(
  ROOT,
  "backups",
  `before-v171-${Date.now()}`
);

const FILES = [
  "curve-monitor.mjs",
  "security-monitor.mjs",
  "market-monitor.mjs",
];

function replaceRequired(source, search, replacement, label) {
  const result = source.replace(search, replacement);

  if (result === source) {
    throw new Error(`Degisiklik uygulanamadi: ${label}`);
  }

  return result;
}

function replaceFunction(source, name, nextMarker, replacement) {
  const start = source.indexOf(name);

  if (start === -1) {
    throw new Error(`Fonksiyon bulunamadi: ${name}`);
  }

  const end = source.indexOf(nextMarker, start);

  if (end === -1) {
    throw new Error(`Fonksiyon sonu bulunamadi: ${name}`);
  }

  return (
    source.slice(0, start) +
    replacement +
    "\n\n" +
    source.slice(end)
  );
}

const cooldownHelper = `
const RPC_COOLDOWN_MS = 15 * 60 * 1000;

let rpcCooldownUntil = 0;

function isRateLimit(error) {
  const message = String(error?.message ?? error);

  return /429|rate.limit|too many requests|credits exhausted/i
    .test(message);
}

function activateCooldown() {
  rpcCooldownUntil = Math.max(
    rpcCooldownUntil,
    Date.now() + RPC_COOLDOWN_MS
  );

  console.log(
    "RPC LIMIT: 15 dakika bekleme aktif."
  );
}

async function waitForCooldown() {
  while (
    !stopping &&
    Date.now() < rpcCooldownUntil
  ) {
    await sleep(
      Math.min(
        5000,
        rpcCooldownUntil - Date.now()
      )
    );
  }
}
`;

function upgradeCurve(source) {
  source = replaceRequired(
    source,
    "const BATCH_SIZE = 25;",
    "const BATCH_SIZE = 100;",
    "Curve batch"
  );

  source = replaceRequired(
    source,
    "const NEWEST_PRIORITY = 50;",
    "const NEWEST_PRIORITY = 70;",
    "Curve priority"
  );

  source = replaceRequired(
    source,
    "VERSION 0.6.2",
    "VERSION 1.7.1",
    "Curve version"
  );

  source = replaceRequired(
    source,
    "let stopping = false;",
    "let stopping = false;\n" + cooldownHelper,
    "Curve cooldown"
  );

  source = replaceRequired(
    source,
    /const connection = new Connection\(\s*RPC_URL,\s*"confirmed"\s*\);/,
    `const connection = new Connection(
      RPC_URL,
      {
        commitment: "confirmed",
        disableRetryOnRateLimit: true,
      }
    );`,
    "Curve RPC retry"
  );

  const selectionStart = source.indexOf(
    "  const newest = sorted.slice("
  );

  const selectionEnd = source.indexOf(
    "  const result = [];",
    selectionStart
  );

  if (
    selectionStart === -1 ||
    selectionEnd === -1
  ) {
    throw new Error("Curve secim bolumu bulunamadi.");
  }

  source =
    source.slice(0, selectionStart) +
    `
  const now = Date.now();

  let walletData = {};
  let opportunityData = {};

  try {
    walletData = JSON.parse(
      fs.readFileSync(
        path.join(DATA_DIR, "wallets.json"),
        "utf8"
      )
    );
  } catch {}

  try {
    opportunityData = JSON.parse(
      fs.readFileSync(
        path.join(DATA_DIR, "opportunities.json"),
        "utf8"
      )
    );
  } catch {}

  const walletFresh =
    walletData.confirmedConnected === true &&
    Number.isFinite(walletData.updatedAt) &&
    now - walletData.updatedAt <= 20000 &&
    walletData.updatedAt <= now + 1000;

  const opportunityFresh =
    Number.isFinite(opportunityData.updatedAt) &&
    now - opportunityData.updatedAt <= 30000 &&
    opportunityData.updatedAt <= now + 1000;

  const ranked = [];

  for (const token of sorted) {
    const previous = curves[token.mint];

    if (previous?.curveStatus === "completed") {
      continue;
    }

    const detectedAt =
      typeof token.detectedAt === "number"
        ? token.detectedAt
        : Date.parse(token.detectedAt ?? "");

    const age = Number.isFinite(detectedAt)
      ? Math.max(0, now - detectedAt)
      : Infinity;

    const wallet = walletFresh
      ? walletData.tokenStats?.[token.mint]
      : null;

    const opportunity = opportunityFresh
      ? opportunityData.tokenStats?.[token.mint]
      : null;

    const lastTrade = Number(
      wallet?.walletLastTradeAt ?? 0
    );

    const active =
      lastTrade > 0 &&
      lastTrade <= now + 1000 &&
      now - lastTrade <= 120000;

    const momentum = Number(
      opportunity?.momentumScore ?? 0
    );

    const nearCompletion =
      previous?.curveStatus === "active" &&
      Number(previous.curveProgress ?? 0) >= 70;

    let interval = 300000;
    let priority = 0;

    if (age <= 300000) {
      interval = 25000;
      priority += 100;
    } else if (age <= 1800000) {
      interval = 60000;
      priority += 40;
    }

    if (active) {
      interval = Math.min(interval, 25000);
      priority += 80;
    }

    if (momentum >= 15) {
      interval = Math.min(interval, 25000);
      priority += 60;
    }

    if (nearCompletion && active) {
      priority += 40;
    }

    if (!previous) {
      priority += 25;
    }

    const lastUpdate =
      Number(previous?.curveUpdatedAt ?? 0);

    const elapsed = Math.max(
      0,
      now - lastUpdate
    );

    if (previous && elapsed < interval) {
      continue;
    }

    ranked.push({
      token,
      priority,
      lastUpdate,
    });
  }

  ranked.sort(
    (a, b) =>
      b.priority - a.priority ||
      a.lastUpdate - b.lastUpdate
  );

  const urgent = ranked
    .slice(0, NEWEST_PRIORITY);

  const remaining = ranked
    .slice(NEWEST_PRIORITY)
    .sort(
      (a, b) =>
        a.lastUpdate - b.lastUpdate
    );

  const selected = [
    ...urgent,
    ...remaining.slice(
      0,
      MAX_TOKENS - urgent.length
    ),
  ].map((item) => item.token);

  console.log(
    "Guncelleme bekleyen curve:",
    ranked.length
  );

` +
    source.slice(selectionEnd);

  source = replaceRequired(
    source,
    '    console.error(\n      "UYARI: Hicbir token icin PDA adresi hesaplanamadi."',
    '    console.log(\n      "Bu turda guncellenecek curve bulunamadi."',
    "Curve empty queue"
  );

  source = replaceRequired(
    source,
    "      await sleep(10000);",
    `
      if (isRateLimit(error)) {
        activateCooldown();
        break;
      }

      await sleep(10000);
`,
    "Curve batch rate limit"
  );

  source = replaceRequired(
    source,
    "      const shouldRefreshGlobal =",
    `
      await waitForCooldown();

      if (stopping) break;

      const shouldRefreshGlobal =`,
    "Curve cooldown wait"
  );

  source = replaceRequired(
    source,
    '"CURVE MOTORU HATA:",\n        errorMessage(error)\n      );',
    `"CURVE MOTORU HATA:",
        errorMessage(error)
      );

      if (isRateLimit(error)) {
        activateCooldown();
      }`,
    "Curve global rate limit"
  );

  return source;
}

function upgradeSecurity(source) {
  const changes = [
    [
      'const VERSION = "1.0.2";',
      'const VERSION = "1.7.1";',
    ],
    [
      "const MAX_TOKENS_PER_ROUND = 10;",
      "const MAX_TOKENS_PER_ROUND = 5;",
    ],
    [
      "const MAX_PRIORITY_PER_ROUND = 7;",
      "const MAX_PRIORITY_PER_ROUND = 4;",
    ],
    [
      "const REFRESH_INTERVAL = 5000;",
      "const REFRESH_INTERVAL = 10000;",
    ],
    [
      "const ERROR_RETRY_DURATION = 60000;",
      "const ERROR_RETRY_DURATION = 300000;",
    ],
  ];

  for (const [search, replacement] of changes) {
    source = replaceRequired(
      source,
      search,
      replacement,
      search
    );
  }

  source = replaceRequired(
    source,
    "let stopping = false;",
    "let stopping = false;\n" + cooldownHelper,
    "Security cooldown"
  );

  source = replaceRequired(
    source,
    "async function waitForRpcSlot() {",
    `async function waitForRpcSlot() {
      await waitForCooldown();

      if (stopping) {
        throw new Error("ENGINE_STOPPING");
      }
`,
    "Security RPC wait"
  );

  source = replaceRequired(
    source,
    `if (rateLimited) {
        counters.rateLimits++;
      }`,
    `if (rateLimited) {
        counters.rateLimits++;
        activateCooldown();
        throw error;
      }`,
    "Security rate limit"
  );

  source = replaceRequired(
    source,
    "  const previous =\n    security[token.mint];",
    `
  const previous =
    security[token.mint];

  const detectedAt =
    typeof token.detectedAt === "number"
      ? token.detectedAt
      : Date.parse(token.detectedAt ?? "");

  const age = Number.isFinite(detectedAt)
    ? Math.max(0, now - detectedAt)
    : Infinity;

  const curveFresh =
    isFresh(
      curve?.curveUpdatedAt,
      CURVE_STALE_MS,
      now
    );

  if (!priority) {
    if (age > 30 * 60 * 1000) {
      return false;
    }

    if (
      curve?.curveStatus === "completed"
    ) {
      return false;
    }

    if (
      age > 5 * 60 * 1000 &&
      !curveFresh
    ) {
      return false;
    }
  }
`,
    "Security candidate filtering"
  );

  source = replaceRequired(
    source,
    "    : CACHE_DURATION;",
    `    : age <= 300000
      ? CACHE_DURATION
      : 900000;`,
    "Security adaptive cache"
  );

  source = replaceRequired(
    source,
    `    if (stopping) {
      break;
    }

    // Refresh all source files`,
    `    if (
      stopping ||
      Date.now() < rpcCooldownUntil
    ) {
      break;
    }

    // Refresh all source files`,
    "Security round cooldown"
  );

  source = replaceRequired(
    source,
    `      creatorError = safeError(error);`,
    `      if (isRateLimit(error)) {
        throw error;
      }

      creatorError = safeError(error);`,
    "Security creator cooldown"
  );

  const startupStart = source.indexOf(
    '  const slot = await rpc(\n    "getSlot",'
  );

  const startupEnd = source.indexOf(
    "  saveStatus();",
    startupStart
  );

  if (
    startupStart === -1 ||
    startupEnd === -1
  ) {
    throw new Error(
      "Security startup RPC bolumu bulunamadi."
    );
  }

  source =
    source.slice(0, startupStart) +
    `
  console.log(
    "RPC baglantisi ilk analizde kontrol edilecek."
  );

` +
    source.slice(startupEnd);

  source = replaceRequired(
    source,
    "      await updateSecurity();",
    `
      await waitForCooldown();

      if (stopping) break;

      await updateSecurity();`,
    "Security main cooldown"
  );

  source = replaceRequired(
    source,
    "    status,\n\n    startedAt,",
    `
    status:
      Date.now() < rpcCooldownUntil
        ? "cooldown"
        : status,

    rpcCooldownUntil:
      rpcCooldownUntil || null,

    startedAt,`,
    "Security status cooldown"
  );

  return source;
}

function upgradeMarket(source) {
  source = replaceRequired(
    source,
    'console.log("MEME RADAR PRO - MARKET ENGINE");',
    'console.log("MEME RADAR PRO - MARKET ENGINE V1.7.1");',
    "Market version"
  );

  source = replaceRequired(
    source,
    '    marketStatus: "indexed",',
    `    marketStatus: "indexed",

    marketName:
      pair.baseToken?.name ?? null,

    marketSymbol:
      pair.baseToken?.symbol ?? null,

    marketMetadataSource:
      "dexscreener",

    marketMetadataUpdatedAt:
      Date.now(),`,
    "Market metadata"
  );

  source = replaceFunction(
    source,
    "function emptyMarketData() {",
    "async function updateMarket() {",
    `function emptyMarketData() {
      return {
        marketStatus: "not_found",

        marketName: null,
        marketSymbol: null,
        marketMetadataSource: null,
        marketMetadataUpdatedAt: null,

        price: null,
        marketCap: null,
        fdv: null,
        liquidity: null,

        volume: null,
        volume5m: null,
        volume1h: null,
        volume6h: null,

        buys5m: null,
        sells5m: null,
        buys1h: null,
        sells1h: null,
        buys24h: null,
        sells24h: null,
        buyRatio: null,

        priceChange5m: null,
        priceChange1h: null,
        priceChange6h: null,
        priceChange24h: null,

        dexId: null,
        pairAddress: null,
        pairCreatedAt: null,
        dexScreenerUrl: null,

        marketImageUrl: null,
        websites: [],
        socials: [],
        boosts: null,

        marketUpdatedAt: Date.now(),
      };
    }`
  );

  source = replaceRequired(
    source,
    "  while (!stopping) {",
    `
  try {
    const previous = JSON.parse(
      fs.readFileSync(MARKET_FILE, "utf8")
    );

    if (
      previous &&
      typeof previous === "object" &&
      !Array.isArray(previous)
    ) {
      market = previous;
    }
  } catch {}

  console.log(
    "Previous market records:",
    Object.keys(market).length
  );

  while (!stopping) {`,
    "Market cache restore"
  );

  source = replaceRequired(
    source,
    'process.on("SIGINT", () => {',
    `process.on("SIGTERM", () => {
      stopping = true;
      process.exit(0);
    });

    process.on("SIGINT", () => {`,
    "Market shutdown"
  );

  return source;
}

const originals = new Map();
const updated = new Map();

let writingStarted = false;

try {
  console.log("==================================");
  console.log("MEME RADAR PRO - UPGRADE V1.7.1");
  console.log("==================================");

  for (const file of FILES) {
    const filename = path.join(SCRIPTS, file);

    if (!fs.existsSync(filename)) {
      throw new Error(
        "Dosya bulunamadi: " + filename
      );
    }

    originals.set(
      file,
      fs.readFileSync(filename, "utf8")
        .replace(/\r\n/g, "\n")
    );
  }

  updated.set(
    "curve-monitor.mjs",
    upgradeCurve(
      originals.get("curve-monitor.mjs")
    )
  );

  updated.set(
    "security-monitor.mjs",
    upgradeSecurity(
      originals.get("security-monitor.mjs")
    )
  );

  updated.set(
    "market-monitor.mjs",
    upgradeMarket(
      originals.get("market-monitor.mjs")
    )
  );

  fs.mkdirSync(BACKUP, {
    recursive: true,
  });

  for (const file of FILES) {
    fs.copyFileSync(
      path.join(SCRIPTS, file),
      path.join(BACKUP, file)
    );
  }

  for (const [file, content] of updated) {
    const temporary = path.join(
      BACKUP,
      `check-${file}`
    );

    fs.writeFileSync(
      temporary,
      content,
      "utf8"
    );

    execFileSync(
      process.execPath,
      ["--check", temporary],
      {
        stdio: "inherit",
      }
    );

    console.log("SYNTAX OK:", file);

    fs.unlinkSync(temporary);
  }

  writingStarted = true;

  for (const [file, content] of updated) {
    const destination = path.join(
      SCRIPTS,
      file
    );

    const temporary =
      destination + ".upgrade.tmp";

    fs.writeFileSync(
      temporary,
      content,
      "utf8"
    );

    fs.renameSync(
      temporary,
      destination
    );
  }

  console.log("==================================");
  console.log("UPGRADE V1.7.1 SUCCESS");
  console.log("==================================");

  console.log("Curve batch size: 100");
  console.log("Adaptive curve selection: ACTIVE");
  console.log("Security priority: ACTIVE");
  console.log("Security normal token filter: ACTIVE");
  console.log("DEX metadata: ACTIVE");
  console.log("Market cache restore: ACTIVE");
  console.log("RPC cooldown: 15 minutes");
  console.log("Backup:", BACKUP);

  console.log("==================================");

} catch (error) {
  console.error(
    "UPGRADE FAILED:",
    error.message
  );

  if (writingStarted) {
    for (const file of FILES) {
      try {
        fs.copyFileSync(
          path.join(BACKUP, file),
          path.join(SCRIPTS, file)
        );

        console.log("RESTORED:", file);

      } catch (restoreError) {
        console.error(
          "RESTORE FAILED:",
          file,
          restoreError.message
        );
      }
    }
  }

  process.exitCode = 1;
}