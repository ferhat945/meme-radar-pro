import fs from "node:fs";
import path from "node:path";

const VERSION = "1.7.7";

const DATA_DIR = path.join(process.cwd(), "data");

const TOKEN_FILE = path.join(DATA_DIR, "tokens.json");
const MARKET_FILE = path.join(DATA_DIR, "market.json");
const STRATEGY_FILE = path.join(DATA_DIR, "strategy.json");
const STATUS_FILE = path.join(DATA_DIR, "market-status.json");

const API_URL =
  "https://api.dexscreener.com/tokens/v1/solana";

const REFRESH_INTERVAL = 10000;
const PRIORITY_INTERVAL = 2000;
const BATCH_SIZE = 30;
const REQUEST_DELAY = 500;
const REQUEST_TIMEOUT = 5000;
const MAX_REQUESTS_PER_MINUTE = 120;
const RATE_LIMIT_COOLDOWN = 30000;

let stopping = false;
let market = {};
let round = 0;

let blockedUntil = 0;
let lastRequestAt = 0;
let lastPriorityAt = 0;

let requestTimes = [];

const startedAt = Date.now();

const counters = {
  requests: 0,
  successfulRequests: 0,
  failedRequests: 0,
  rateLimits: 0,
  priorityRequests: 0,
  normalRequests: 0,
  indexed: 0,
  notFound: 0,
  saveErrors: 0
};

fs.mkdirSync(DATA_DIR, { recursive: true });

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function readJson(file, fallback) {
  try {
    return JSON.parse(
      fs.readFileSync(file, "utf8")
        .replace(/^\uFEFF/, "")
    );
  } catch {
    return fallback;
  }
}

function validMint(mint) {
  return (
    typeof mint === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)
  );
}

function numberOrNull(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function positiveNumber(value) {
  const number = numberOrNull(value);

  return number !== null && number > 0
    ? number
    : null;
}

function writeJson(file, data) {
  const temp = file + ".tmp";

  fs.writeFileSync(
    temp,
    JSON.stringify(data),
    "utf8"
  );

  fs.renameSync(temp, file);
}

function saveMarket() {
  try {
    writeJson(MARKET_FILE, market);
  } catch (error) {
    counters.saveErrors++;

    console.log(
      "MARKET SAVE ERROR:",
      error.message
    );
  }
}

function readTokens() {
  const data = readJson(TOKEN_FILE, null);

  if (!Array.isArray(data)) {
    return null;
  }

  const unique = new Map();

  for (const token of data) {
    if (!validMint(token?.mint)) continue;

    unique.set(token.mint, token);
  }

  return [...unique.values()];
}

let lastKnownPositions = [];

function readOpenPositions() {
  const strategy = readJson(
    STRATEGY_FILE,
    null
  );

  if (!Array.isArray(strategy?.positions)) {
    return lastKnownPositions;
  }

  const positions = new Map();

  for (const position of strategy.positions) {
    if (!validMint(position?.mint)) {
      continue;
    }

    const status = String(
      position.status ?? ""
    ).toLowerCase();

    if (
      status === "closed" ||
      status === "sold" ||
      position.closedAt
    ) {
      continue;
    }

    positions.set(position.mint, {
      mint: position.mint,
      name: position.name ?? null,
      symbol: position.symbol ?? null
    });
  }

  lastKnownPositions = [
    ...positions.values()
  ];

  return lastKnownPositions;
}

function saveStatus(status = "running") {
  try {
    const now = Date.now();

    const positions = readOpenPositions();

    const positionPrices = positions.map(
      (position) => {
        const record = market[position.mint];

        return {
          mint: position.mint,
          symbol: position.symbol,
          price: record?.price ?? null,
          marketStatus:
            record?.marketStatus ?? "waiting",
          priceObservedAt:
            record?.priceObservedAt ?? null,
          priceAgeMs:
            typeof record?.priceObservedAt ===
            "number"
              ? now - record.priceObservedAt
              : null
        };
      }
    );

    writeJson(STATUS_FILE, {
      version: VERSION,
      status,
      startedAt,
      updatedAt: now,
      round,

      totalRecords:
        Object.keys(market).length,

      openPositionCount:
        positions.length,

      priorityIntervalMs:
        PRIORITY_INTERVAL,

      normalIntervalMs:
        REFRESH_INTERVAL,

      maxRequestsPerMinute:
        MAX_REQUESTS_PER_MINUTE,

      blockedUntil:
        blockedUntil > now
          ? blockedUntil
          : null,

      heliusRpcRequests: 0,

      priceTimestampType:
        "local_api_observation",

      exchangePriceTimestampVerified:
        false,

      positionPrices,

      counters
    });
  } catch (error) {
    counters.saveErrors++;

    console.log(
      "STATUS SAVE ERROR:",
      error.message
    );
  }
}

async function waitForRequestSlot() {
  while (!stopping) {
    const now = Date.now();

    requestTimes = requestTimes.filter(
      (time) => now - time < 60000
    );

    const cooldownWait = Math.max(
      0,
      blockedUntil - now
    );

    const spacingWait = Math.max(
      0,
      REQUEST_DELAY -
        (now - lastRequestAt)
    );

    const budgetWait =
      requestTimes.length >=
      MAX_REQUESTS_PER_MINUTE
        ? Math.max(
            0,
            requestTimes[0] +
              60000 -
              now +
              50
          )
        : 0;

    const wait = Math.max(
      cooldownWait,
      spacingWait,
      budgetWait
    );

    if (wait === 0) {
      return true;
    }

    await sleep(Math.min(wait, 500));
  }

  return false;
}

async function fetchBatch(
  addresses,
  priority = false
) {
  if (!(await waitForRequestSlot())) {
    throw new Error("Engine stopping");
  }

  const now = Date.now();

  lastRequestAt = now;
  requestTimes.push(now);

  counters.requests++;

  if (priority) {
    counters.priorityRequests++;
  } else {
    counters.normalRequests++;
  }

  try {
    const response = await fetch(
      `${API_URL}/${addresses.join(",")}`,
      {
        headers: {
          Accept: "application/json"
        },

        signal:
          AbortSignal.timeout(
            REQUEST_TIMEOUT
          )
      }
    );

    if (response.status === 429) {
      counters.rateLimits++;

      const retryAfter =
        response.headers.get("retry-after");

      let retryMs = RATE_LIMIT_COOLDOWN;

      if (retryAfter) {
        const seconds = Number(retryAfter);

        if (
          Number.isFinite(seconds) &&
          seconds >= 0
        ) {
          retryMs = Math.max(
            retryMs,
            seconds * 1000
          );
        } else {
          const retryDate =
            Date.parse(retryAfter);

          if (Number.isFinite(retryDate)) {
            retryMs = Math.max(
              retryMs,
              retryDate - Date.now()
            );
          }
        }
      }

      blockedUntil =
        Date.now() + retryMs;

      throw new Error("HTTP 429");
    }

    if (!response.ok) {
      throw new Error(
        `HTTP ${response.status}`
      );
    }

    const data = await response.json();

    if (!Array.isArray(data)) {
      throw new Error(
        "Unexpected API response"
      );
    }

    counters.successfulRequests++;

    return data;
  } catch (error) {
    counters.failedRequests++;
    throw error;
  }
}

function getBestPair(
  pairs,
  mint,
  preferredPair = null
) {
  const matching = pairs.filter(
    (pair) =>
      pair?.chainId === "solana" &&
      pair.baseToken?.address === mint &&
      positiveNumber(pair.priceUsd) !== null
  );

  if (preferredPair) {
    const existing = matching.find(
      (pair) =>
        pair.pairAddress === preferredPair
    );

    if (existing) {
      return existing;
    }
  }

  return matching.sort(
    (a, b) =>
      (numberOrNull(b.liquidity?.usd) ?? 0) -
      (numberOrNull(a.liquidity?.usd) ?? 0)
  )[0] ?? null;
}

function buildMarketData(
  pair,
  previous,
  priority
) {
  const now = Date.now();

  const price = positiveNumber(
    pair.priceUsd
  );

  const buys5m = numberOrNull(
    pair.txns?.m5?.buys
  );

  const sells5m = numberOrNull(
    pair.txns?.m5?.sells
  );

  const total5m =
    buys5m !== null &&
    sells5m !== null
      ? buys5m + sells5m
      : null;

  const samePair =
    previous?.pairAddress ===
    pair.pairAddress;

  const priceChanged =
    !samePair ||
    previous?.lastKnownPrice !== price;

  return {
    marketStatus: "indexed",

    marketName:
      pair.baseToken?.name ?? null,

    marketSymbol:
      pair.baseToken?.symbol ?? null,

    marketMetadataSource:
      "dexscreener",

    marketMetadataUpdatedAt: now,

    price,

    lastKnownPrice: price,

    priceObservedAt: now,

    lastKnownPriceObservedAt: now,

    priceChangedAt:
      priceChanged
        ? now
        : previous?.priceChangedAt ?? null,

    priceSource: "dexscreener",

    priceTimestampType:
      "local_api_observation",

    exchangePriceTimestampVerified:
      false,

    priorityTracked: priority,

    marketCap:
      numberOrNull(pair.marketCap),

    fdv:
      numberOrNull(pair.fdv),

    liquidity:
      numberOrNull(pair.liquidity?.usd),

    volume:
      numberOrNull(pair.volume?.h24),

    volume5m:
      numberOrNull(pair.volume?.m5),

    volume1h:
      numberOrNull(pair.volume?.h1),

    volume6h:
      numberOrNull(pair.volume?.h6),

    buys5m,
    sells5m,

    buys1h:
      numberOrNull(pair.txns?.h1?.buys),

    sells1h:
      numberOrNull(pair.txns?.h1?.sells),

    buys24h:
      numberOrNull(pair.txns?.h24?.buys),

    sells24h:
      numberOrNull(pair.txns?.h24?.sells),

    buyRatio:
      total5m !== null && total5m > 0
        ? (buys5m / total5m) * 100
        : null,

    priceChange5m:
      numberOrNull(pair.priceChange?.m5),

    priceChange1h:
      numberOrNull(pair.priceChange?.h1),

    priceChange6h:
      numberOrNull(pair.priceChange?.h6),

    priceChange24h:
      numberOrNull(pair.priceChange?.h24),

    dexId:
      pair.dexId ?? null,

    pairAddress:
      pair.pairAddress ?? null,

    previousPairAddress:
      previous?.pairAddress ?? null,

    pairChanged:
      Boolean(
        previous?.pairAddress &&
        !samePair
      ),

    pairCreatedAt:
      pair.pairCreatedAt ?? null,

    dexScreenerUrl:
      pair.url ?? null,

    marketImageUrl:
      pair.info?.imageUrl ?? null,

    websites:
      pair.info?.websites ?? [],

    socials:
      pair.info?.socials ?? [],

    boosts:
      numberOrNull(pair.boosts?.active),

    marketUpdatedAt: now,

    marketAttemptAt: now,

    marketError: null
  };
}

function unavailableMarketData(
  previous,
  status,
  priority,
  error = null
) {
  const now = Date.now();

  return {
    marketStatus: status,

    marketName:
      previous?.marketName ?? null,

    marketSymbol:
      previous?.marketSymbol ?? null,

    marketMetadataSource:
      previous?.marketMetadataSource ??
      null,

    marketMetadataUpdatedAt:
      previous?.marketMetadataUpdatedAt ??
      null,

    price: null,

    priceObservedAt: null,

    lastKnownPrice:
      previous?.lastKnownPrice ??
      previous?.price ??
      null,

    lastKnownPriceObservedAt:
      previous?.lastKnownPriceObservedAt ??
      previous?.priceObservedAt ??
      previous?.marketUpdatedAt ??
      null,

    priceChangedAt:
      previous?.priceChangedAt ?? null,

    priceSource: "dexscreener",

    priceTimestampType:
      "local_api_observation",

    exchangePriceTimestampVerified:
      false,

    priorityTracked: priority,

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

    dexId:
      previous?.dexId ?? null,

    pairAddress:
      previous?.pairAddress ?? null,

    pairCreatedAt:
      previous?.pairCreatedAt ?? null,

    dexScreenerUrl:
      previous?.dexScreenerUrl ?? null,

    marketImageUrl:
      previous?.marketImageUrl ?? null,

    websites:
      previous?.websites ?? [],

    socials:
      previous?.socials ?? [],

    boosts: null,

    marketUpdatedAt:
      previous?.marketUpdatedAt ?? null,

    marketAttemptAt: now,

    marketError: error
  };
}

async function updateBatch(
  tokens,
  priority = false
) {
  if (
    stopping ||
    tokens.length === 0
  ) {
    return;
  }

  const addresses = [
    ...new Set(
      tokens
        .map((token) => token.mint)
        .filter(validMint)
    )
  ];

  if (addresses.length === 0) {
    return;
  }

  try {
    const pairs = await fetchBatch(
      addresses,
      priority
    );

    for (const mint of addresses) {
      const previous = market[mint];

      const preferredPair =
        priority
          ? previous?.pairAddress
          : null;

      const pair = getBestPair(
        pairs,
        mint,
        preferredPair
      );

      if (!pair) {
        market[mint] =
          unavailableMarketData(
            previous,
            "not_found",
            priority
          );

        counters.notFound++;

        continue;
      }

      market[mint] = buildMarketData(
        pair,
        previous,
        priority
      );

      counters.indexed++;
    }
  } catch (error) {
    if (stopping) return;

    for (const mint of addresses) {
      market[mint] =
        unavailableMarketData(
          market[mint],
          "error",
          priority,
          error.message
        );
    }

    console.log(
      priority
        ? "PRIORITY MARKET ERROR:"
        : "MARKET ERROR:",
      error.message
    );

    if (error.message === "HTTP 429") {
      console.log(
        "API cooldown:",
        Math.ceil(
          (blockedUntil - Date.now()) /
            1000
        ),
        "seconds"
      );
    }
  }

  saveMarket();
}

async function updatePriority(
  force = false
) {
  if (stopping) return;

  const now = Date.now();

  if (
    !force &&
    now - lastPriorityAt <
      PRIORITY_INTERVAL
  ) {
    return;
  }

  lastPriorityAt = now;

  const positions = readOpenPositions();

  if (positions.length === 0) {
    return;
  }

  if (blockedUntil > now) {
    return;
  }

  for (
    let i = 0;
    i < positions.length && !stopping;
    i += BATCH_SIZE
  ) {
    await updateBatch(
      positions.slice(i, i + BATCH_SIZE),
      true
    );

    if (blockedUntil > Date.now()) {
      break;
    }
  }

  saveStatus();
}

function cleanupMarket(
  tokens,
  positions
) {
  if (!Array.isArray(tokens)) {
    return;
  }

  const active = new Set([
    ...tokens.map((token) => token.mint),
    ...positions.map(
      (position) => position.mint
    )
  ]);

  for (const mint of Object.keys(market)) {
    if (!active.has(mint)) {
      delete market[mint];
    }
  }
}

async function waitWithPriority(ms) {
  const until = Date.now() + ms;

  while (
    !stopping &&
    Date.now() < until
  ) {
    await updatePriority();

    await sleep(250);
  }
}

async function updateMarket() {
  round++;

  const tokens = readTokens();
  const positions = readOpenPositions();

  if (tokens !== null) {
    cleanupMarket(tokens, positions);
  }

  await updatePriority(true);

  const normalTokens = tokens ?? [];

  for (
    let i = 0;
    i < normalTokens.length && !stopping;
    i += BATCH_SIZE
  ) {
    if (blockedUntil > Date.now()) {
      break;
    }

    await updatePriority();

    const currentPositions =
      readOpenPositions();

    const priorityMints = new Set(
      currentPositions.map(
        (position) => position.mint
      )
    );

    const batch = normalTokens
      .slice(i, i + BATCH_SIZE)
      .filter(
        (token) =>
          !priorityMints.has(token.mint)
      );

    if (batch.length > 0) {
      await updateBatch(batch, false);
    }

    await updatePriority();
  }

  saveMarket();
  saveStatus();

  const now = Date.now();

  const records = Object.values(market);

  const indexed = records.filter(
    (record) =>
      record.marketStatus === "indexed"
  ).length;

  const pending = records.filter(
    (record) =>
      record.marketStatus === "not_found"
  ).length;

  const errors = records.filter(
    (record) =>
      record.marketStatus === "error"
  ).length;

  console.log(
    "\n================================="
  );

  console.log(
    "MARKET ENGINE V" + VERSION
  );

  console.log(
    "================================="
  );

  console.log("Round:", round);

  console.log(
    "Radar tokens:",
    normalTokens.length
  );

  console.log(
    "Open positions:",
    readOpenPositions().length
  );

  console.log(
    "Market records:",
    records.length
  );

  console.log("Indexed:", indexed);
  console.log("Pending:", pending);
  console.log("Errors:", errors);

  console.log(
    "Priority requests:",
    counters.priorityRequests
  );

  console.log(
    "Normal requests:",
    counters.normalRequests
  );

  console.log(
    "Total requests:",
    counters.requests
  );

  console.log(
    "Rate limits:",
    counters.rateLimits
  );

  console.log(
    "Save errors:",
    counters.saveErrors
  );

  console.log("Helius RPC requests: 0");

  console.log(
    "Updated:",
    new Date(now).toLocaleString("tr-TR")
  );

  console.log(
    "================================="
  );
}

async function start() {
  const previous = readJson(
    MARKET_FILE,
    {}
  );

  if (
    previous &&
    typeof previous === "object" &&
    !Array.isArray(previous)
  ) {
    market = previous;
  }

  console.log(
    "================================="
  );

  console.log(
    "MEME RADAR PRO - MARKET ENGINE"
  );

  console.log("VERSION:", VERSION);

  console.log(
    "DEX SCREENER: ACTIVE"
  );

  console.log(
    "POSITION PRIORITY: ACTIVE"
  );

  console.log(
    "PRIORITY INTERVAL:",
    PRIORITY_INTERVAL,
    "ms"
  );

  console.log(
    "REQUEST BUDGET:",
    MAX_REQUESTS_PER_MINUTE,
    "/ minute"
  );

  console.log(
    "HELIUS RPC: DISABLED"
  );

  console.log(
    "Previous records:",
    Object.keys(market).length
  );

  console.log(
    "================================="
  );

  saveStatus();

  while (!stopping) {
    try {
      await updateMarket();
    } catch (error) {
      console.log(
        "ENGINE ERROR:",
        error.message
      );
    }

    if (!stopping) {
      await waitWithPriority(
        REFRESH_INTERVAL
      );
    }
  }

  saveMarket();
  saveStatus("stopped");

  console.log(
    "Market Engine stopped."
  );
}

function shutdown() {
  if (stopping) return;

  stopping = true;

  console.log(
    "Market Engine stopping..."
  );
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

start().catch((error) => {
  console.error(
    "FATAL ERROR:",
    error.message
  );

  process.exitCode = 1;
});