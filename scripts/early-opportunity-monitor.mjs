import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

const VERSION = "1.9.7";
const DATA = path.resolve("data");

const INPUT = path.join(DATA, "early-trades.json");
const OUTPUT = path.join(DATA, "early-opportunities.json");

const API_KEY = process.env.JUPITER_API_KEY || "";

const SETTINGS = {
  scanIntervalMs: 500,
  priceIntervalMs: API_KEY ? 1200 : 2500,

  maxSourceAgeMs: 2500,
  maxTradeAgeMs: 8000,
  maxDetectionAgeMs: 3000,
  maxPriceAgeMs: 5000,

  earlyMinNetSol: 0.5,
  earlyMinBuyers: 3,
  earlyMinBuyRatio: 60,
  earlyMinRealSol: 5,
  earlyMaxBuyerShare: 60,

  minNetSol: 3,
  minBuyers: 5,
  minBuyRatio: 70,
  minRealSol: 20,
  maxBuyerShare: 40,

  maxEarlyChange10s: 15,
  maxEarlyChange30s: 30,

  maxPriceTokens: 50,
  historyRetentionMs: 120000,
};

const HISTORY_FILE = path.join(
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

const QUOTE_SETTINGS = {
  solMint:
    "So11111111111111111111111111111111111111112",

  amountLamports: 500000000,

  slippageBps: 100,

  maxImpactPercent: 3,
  maxRoundTripLossPercent: 7,

  estimatedFeesLamports: 1000000,

  maxEntryDelayMs: 8000,
  maxQuoteLatencyMs: 2000,

  requestIntervalMs: 1200,
  exitRefreshMs: 5000
};

let quoteRequests = 0;
let quoteErrors = 0;
let quoteRateLimits = 0;
let quoteBlockedUntil = 0;

const priceHistory = new Map();
const latestPrices = new Map();

let running = true;
let candidates = [];

let requests = 0;
let errors = 0;
let rateLimits = 0;
let scanErrors = 0;
let lastLatencyMs = null;
let lastPriceError = null;

process.on("SIGINT", () => {
  running = false;
});

process.on("SIGTERM", () => {
  running = false;
});

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null;

  const factor = 10 ** digits;

  return Math.round(value * factor) / factor;
}

async function readJson(file) {
  return JSON.parse(
    await fs.readFile(file, "utf8")
  );
}

async function saveJson(data) {
  const temp = `${OUTPUT}.${process.pid}.tmp`;

  await fs.writeFile(
    temp,
    JSON.stringify(data)
  );

  await fs.rename(temp, OUTPUT);
}

// ==========================================
// TRADE WINDOW ANALYSIS
// ==========================================

function windowStats(events, now, seconds) {
  const start = now - seconds * 1000;

  const buyers = new Map();
  const sellers = new Set();

  let buySol = 0;
  let sellSol = 0;

  let buys = 0;
  let sells = 0;

  let creatorSells = 0;
  let whaleBuys = 0;

  for (const event of events) {
    if (
      event.timestamp < start ||
      event.timestamp > now
    ) {
      continue;
    }

    const amount = Number(event.solAmount);

    if (
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      continue;
    }

    if (event.side === "buy") {
      buys++;
      buySol += amount;

      buyers.set(
        event.wallet,
        (buyers.get(event.wallet) || 0) + amount
      );

      if (event.isWhale === true) {
        whaleBuys++;
      }

    } else if (event.side === "sell") {
      sells++;
      sellSol += amount;

      sellers.add(event.wallet);

      if (event.isCreator === true) {
        creatorSells++;
      }
    }
  }

  const volume = buySol + sellSol;

  const largestBuyer = Math.max(
    0,
    ...buyers.values()
  );

  return {
    buys,
    sells,

    buySol: round(buySol, 6),
    sellSol: round(sellSol, 6),

    netSol: round(buySol - sellSol, 6),

    uniqueBuyers: buyers.size,
    uniqueSellers: sellers.size,

    buyRatio: volume > 0
      ? round(buySol / volume * 100)
      : 0,

    largestBuyerShare: buySol > 0
      ? round(largestBuyer / buySol * 100)
      : 0,

    creatorSells,
    whaleBuys,
  };
}

// ==========================================
// JUPITER PRICE HISTORY
// ==========================================

function priceChange(mint, seconds, now) {
  const samples = priceHistory.get(mint) || [];

  const latest = samples.at(-1);

  if (
    !latest ||
    now - latest.time > SETTINGS.maxPriceAgeMs
  ) {
    return null;
  }

  const target = latest.time - seconds * 1000;

  const previous = samples.findLast(
    (sample) => sample.time <= target
  );

  if (
    !previous ||
    previous.price <= 0 ||
    target - previous.time > 3000
  ) {
    return null;
  }

  return round(
    (latest.price / previous.price - 1) * 100
  );
}

// ==========================================
// EARLY OPPORTUNITY SCORING
// ==========================================

function analyzeToken(mint, events, now) {
  const sorted = [...events].sort(
    (a, b) =>
      b.timestamp - a.timestamp ||
      (b.slot || 0) - (a.slot || 0) ||
      (b.logIndex || 0) - (a.logIndex || 0)
  );

  const latest = sorted[0];

  if (!latest) return null;

  const tradeAgeMs = now - latest.timestamp;

  const detectionAgeMs =
    now - Number(latest.detectedAt);

  if (
    tradeAgeMs < 0 ||
    tradeAgeMs > SETTINGS.maxTradeAgeMs ||
    !Number.isFinite(latest.detectedAt) ||
    detectionAgeMs < 0 ||
    detectionAgeMs > SETTINGS.maxDetectionAgeMs
  ) {
    return null;
  }

  const w5 = windowStats(sorted, now, 5);
  const w10 = windowStats(sorted, now, 10);
  const w30 = windowStats(sorted, now, 30);
  const w60 = windowStats(sorted, now, 60);

  const previous5sNet =
    w10.netSol - w5.netSol;

  const acceleration =
    w5.netSol - previous5sNet;

  const realSol = Number(
    latest.realSolReserves
  );

  const price = latestPrices.get(mint);

  const priceAgeMs = price
    ? now - price.observedAt
    : null;

  const priceFresh =
    priceAgeMs !== null &&
    priceAgeMs >= 0 &&
    priceAgeMs <= SETTINGS.maxPriceAgeMs;

  const change5s = priceChange(mint, 5, now);
  const change10s = priceChange(mint, 10, now);
  const change30s = priceChange(mint, 30, now);

  const reasons = [];
  const warnings = [];

  let score = 0;

  if (w10.netSol >= SETTINGS.minNetSol) {
    score += 20;
    reasons.push("POSITIVE_SOL_FLOW");
  }

  if (w10.uniqueBuyers >= SETTINGS.minBuyers) {
    score += 15;
    reasons.push("MULTIPLE_BUYERS");
  }

  if (w10.buyRatio >= SETTINGS.minBuyRatio) {
    score += 15;
    reasons.push("BUY_PRESSURE");
  }

  if (w5.netSol > 0 && acceleration > 0) {
    score += 20;
    reasons.push("ACCELERATING_FLOW");
  }

  if (
    Number.isFinite(realSol) &&
    realSol >= SETTINGS.minRealSol
  ) {
    score += 10;
    reasons.push("REAL_SOL_RESERVE");
  }

  if (
    w10.uniqueBuyers > 0 &&
    w10.largestBuyerShare <= SETTINGS.maxBuyerShare
  ) {
    score += 10;
    reasons.push("DISTRIBUTED_BUYERS");
  }

  if (
    priceFresh &&
    change5s !== null &&
    change5s > 0 &&
    change5s <= 10
  ) {
    score += 10;
    reasons.push("EARLY_PRICE_MOMENTUM");
  }

  const alreadyPumped =
    (
      change10s !== null &&
      change10s > SETTINGS.maxEarlyChange10s
    ) ||
    (
      change30s !== null &&
      change30s > SETTINGS.maxEarlyChange30s
    );

  if (alreadyPumped) {
    warnings.push("ALREADY_PUMPED");
  }

  if (w60.creatorSells > 0) {
    warnings.push("CREATOR_SELLING");
  }

  if (!latest.creator) {
    warnings.push("CREATOR_UNKNOWN");
  }

  if (w10.largestBuyerShare > SETTINGS.maxBuyerShare) {
    warnings.push("BUYER_CONCENTRATION");
  }

  if (
    !Number.isFinite(realSol) ||
    realSol < SETTINGS.minRealSol
  ) {
    warnings.push("LOW_REAL_SOL_RESERVE");
  }

  if (w5.netSol < 0) {
    warnings.push("SELL_PRESSURE");
  }

  if (!priceFresh) {
    warnings.push("JUPITER_PRICE_UNAVAILABLE");
  }

  if (change10s === null || change30s === null) {
    warnings.push("PRICE_HISTORY_INCOMPLETE");
  }

  const flowQualified =
    w10.netSol >= SETTINGS.minNetSol &&
    w10.uniqueBuyers >= SETTINGS.minBuyers &&
    w10.buyRatio >= SETTINGS.minBuyRatio &&
    w10.largestBuyerShare <= SETTINGS.maxBuyerShare &&
    w5.netSol > 0 &&
    acceleration > 0;

  const earlyFlowQualified =
    w10.netSol >= SETTINGS.earlyMinNetSol &&
    w10.uniqueBuyers >= SETTINGS.earlyMinBuyers &&
    w10.buyRatio >= SETTINGS.earlyMinBuyRatio &&
    w10.largestBuyerShare <=
      SETTINGS.earlyMaxBuyerShare &&
    w5.netSol > 0 &&
    acceleration > 0;

  const riskBlocked =
    w60.creatorSells > 0 ||
    !latest.creator ||
    !Number.isFinite(realSol) ||
    realSol < SETTINGS.earlyMinRealSol;

  let stage = "WATCH";

  if (riskBlocked) {
    stage = "RISK_WARNING";

  } else if (alreadyPumped) {
    stage = "LATE_MOVEMENT";

  } else if (earlyFlowQualified) {
    stage = "EARLY_MOVEMENT";

    if (
      flowQualified &&
      realSol >= SETTINGS.minRealSol &&
      priceFresh &&
      change5s !== null &&
      change5s > 0 &&
      change5s <= 10 &&
      change10s !== null &&
      change30s !== null
    ) {
      stage = "STRENGTHENING";
    }
  }

  return {
    mint,

    symbol: latest.symbol || mint.slice(0, 8),
    name: latest.name || null,

    score,
    stage,

    earlyFlowQualified,
    strongFlowQualified: flowQualified,

    observationOnly: true,
    entryApproved: false,

    reasons,
    warnings,

    priceUsd: priceFresh ? price.price : null,

    priceSource: "jupiter_price_v3",

    priceStatus: priceFresh
      ? "available"
      : "unavailable",

    priceObservedAt: priceFresh
      ? price.observedAt
      : null,

    priceAgeMs,
    priceBlockId: price?.blockId ?? null,

    change5s,
    change10s,
    change30s,

    realSolReserves: round(realSol, 6),

    acceleration: round(acceleration, 6),

    tradeAgeMs,

    window5s: w5,
    window10s: w10,
    window30s: w30,
    window60s: w60,

    creator: latest.creator || null,

    walletLastTradeAt: latest.timestamp,

    independentlyVerified:
      latest.independentlyVerified === true,

    securityVerified: false,
    executableQuote: false,
    sellRouteVerified: false,

    jupiterUrl:
      `https://jup.ag/swap/SOL-${mint}`,
  };
}

// ==========================================
// JUPITER PRICE LOOP
// ==========================================

async function loadOpportunityHistory() {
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

      quoteDiagnostics: {
        requests: quoteRequests,
        errors: quoteErrors,
        rateLimits: quoteRateLimits,

        accepted: opportunityHistory.filter(
          (r) => r.quoteStatus === "accepted"
        ).length,

        rejected: opportunityHistory.filter(
          (r) => r.quoteStatus === "rejected"
        ).length,

        failed: opportunityHistory.filter(
          (r) => r.quoteStatus === "failed"
        ).length,

        expired: opportunityHistory.filter(
          (r) => r.quoteStatus === "expired"
        ).length
      },

      quoteSettings: QUOTE_SETTINGS,

      records: opportunityHistory
    })
  );

  await fs.rename(temp, HISTORY_FILE);

  lastHistorySaveAt = now;
}

async function getJupiterQuote(
  inputMint,
  outputMint,
  amount
) {
  if (Date.now() < quoteBlockedUntil) {
    throw new Error("QUOTE_BACKOFF");
  }

  const params = new URLSearchParams({
    inputMint,
    outputMint,
    amount: String(amount),
    slippageBps: String(
      QUOTE_SETTINGS.slippageBps
    ),
    swapMode: "ExactIn"
  });

  const started = Date.now();

  quoteRequests++;

  const response = await fetch(
    "https://api.jup.ag/swap/v1/quote?" +
      params.toString(),
    {
      headers: API_KEY
        ? { "x-api-key": API_KEY }
        : {},

      signal: AbortSignal.timeout(5000)
    }
  );

  if (response.status === 429) {
    quoteRateLimits++;

    quoteBlockedUntil =
      Date.now() + 30000;

    throw new Error("QUOTE_RATE_LIMIT");
  }

  if (!response.ok) {
    throw new Error(
      "QUOTE_HTTP_" + response.status
    );
  }

  const data = await response.json();

  if (
    data.inputMint !== inputMint ||
    data.outputMint !== outputMint ||
    String(data.inAmount) !== String(amount) ||
    !data.outAmount ||
    !/^\d+$/.test(String(data.outAmount)) ||
    BigInt(data.outAmount) <= 0n ||
    !Array.isArray(data.routePlan) ||
    data.routePlan.length === 0
  ) {
    throw new Error("INVALID_QUOTE");
  }

  const impactPercent =
    Number(data.priceImpactPct) * 100;

  if (!Number.isFinite(impactPercent)) {
    throw new Error("INVALID_PRICE_IMPACT");
  }

  return {
    inAmount: String(data.inAmount),
    outAmount: String(data.outAmount),

    minimumOutAmount:
      String(data.otherAmountThreshold || "0"),

    impactPercent:
      Math.max(0, impactPercent),

    latencyMs: Date.now() - started,

    observedAt: Date.now(),

    contextSlot: data.contextSlot ?? null,

    routes: data.routePlan.map(
      (route) =>
        route.swapInfo?.label || "Unknown"
    )
  };
}

async function verifyEntryQuote(record) {
  const started = Date.now();

  record.quoteStatus = "checking";

  record.quoteStartedAt = started;

  try {
    const buy = await getJupiterQuote(
      QUOTE_SETTINGS.solMint,
      record.mint,
      QUOTE_SETTINGS.amountLamports
    );

    record.buyQuote = buy;

    if (
      buy.latencyMs >
        QUOTE_SETTINGS.maxQuoteLatencyMs
    ) {
      record.quoteStatus = "rejected";
      record.quoteReason = "BUY_QUOTE_TOO_SLOW";
      return;
    }

    if (
      buy.impactPercent >
        QUOTE_SETTINGS.maxImpactPercent
    ) {
      record.quoteStatus = "rejected";
      record.quoteReason = "BUY_IMPACT_TOO_HIGH";
      return;
    }

    await sleep(
      QUOTE_SETTINGS.requestIntervalMs
    );

    const sell = await getJupiterQuote(
      record.mint,
      QUOTE_SETTINGS.solMint,
      buy.outAmount
    );

    record.initialSellQuote = sell;

    const cost =
      QUOTE_SETTINGS.amountLamports;

    const recovered =
      Number(sell.outAmount);

    const netRecovered =
      recovered -
      QUOTE_SETTINGS.estimatedFeesLamports;

    const roundTripReturn =
      (netRecovered / cost - 1) * 100;

    record.roundTripReturnPercent =
      round(roundTripReturn, 4);

    record.quoteDelayMs =
      Date.now() - record.detectedAt;

    record.sellRouteVerified = true;

    record.quoteVerifiedAt = Date.now();

    if (
      sell.latencyMs >
        QUOTE_SETTINGS.maxQuoteLatencyMs ||
      Date.now() - buy.observedAt > 5000
    ) {
      record.quoteStatus = "rejected";
      record.quoteReason = "QUOTES_TOO_OLD";
      return;
    }

    if (
      record.quoteDelayMs >
        QUOTE_SETTINGS.maxEntryDelayMs
    ) {
      record.quoteStatus = "rejected";
      record.quoteReason = "ENTRY_TOO_LATE";
      return;
    }

    if (
      sell.impactPercent >
        QUOTE_SETTINGS.maxImpactPercent
    ) {
      record.quoteStatus = "rejected";
      record.quoteReason = "SELL_IMPACT_TOO_HIGH";
      return;
    }

    if (
      roundTripReturn <
        -QUOTE_SETTINGS.maxRoundTripLossPercent
    ) {
      record.quoteStatus = "rejected";
      record.quoteReason = "ROUND_TRIP_LOSS_HIGH";
      return;
    }

    record.quoteStatus = "accepted";
    record.quoteReason = null;

    record.paperEntrySol = cost / 1e9;

    record.paperTokenAmount = buy.outAmount;

    record.paperEntryAt = buy.observedAt;

    record.paperReturnPercent =
      round(roundTripReturn, 4);

    record.paperPnlSol =
      (netRecovered - cost) / 1e9;

    record.paperMaxReturnPercent =
      record.paperReturnPercent;

    record.paperMinReturnPercent =
      record.paperReturnPercent;

    record.paperLastExitQuoteAt =
      sell.observedAt;

    record.quoteCostsEstimated = true;

    record.executionVerified = false;

    console.log(
      "QUOTE ACCEPTED:",
      record.symbol,
      "| Round trip:",
      record.roundTripReturnPercent + "%",
      "| Delay:",
      record.quoteDelayMs + "ms"
    );

  } catch (error) {
    quoteErrors++;

    record.quoteStatus = "failed";

    record.quoteReason = error.message;

    record.sellRouteVerified = false;
  }
}

async function refreshPaperExit(record) {
  record.lastExitAttemptAt = Date.now();

  try {
    const sell = await getJupiterQuote(
      record.mint,
      QUOTE_SETTINGS.solMint,
      record.paperTokenAmount
    );

    const cost =
      QUOTE_SETTINGS.amountLamports;

    const recovered =
      Number(sell.outAmount) -
      QUOTE_SETTINGS.estimatedFeesLamports;

    const result =
      (recovered / cost - 1) * 100;

    record.latestSellQuote = sell;

    record.paperReturnPercent =
      round(result, 4);

    record.paperPnlSol =
      (recovered - cost) / 1e9;

    record.paperMaxReturnPercent =
      Math.max(
        record.paperMaxReturnPercent ??
          result,
        result
      );

    record.paperMinReturnPercent =
      Math.min(
        record.paperMinReturnPercent ??
          result,
        result
      );

    record.paperLastExitQuoteAt =
      sell.observedAt;

    record.sellRouteVerified = true;

    record.exitQuoteError = null;

  } catch (error) {
    quoteErrors++;

    record.sellRouteVerified = false;

    record.exitQuoteError = error.message;

    record.paperReturnPercent = null;
    record.paperPnlSol = null;
  }
}

async function quoteLoop() {
  while (running) {
    const now = Date.now();

    if (now < quoteBlockedUntil) {
      await sleep(1000);
      continue;
    }

    for (const record of opportunityHistory) {
      if (
        !record.quoteStatus &&
        now - record.detectedAt >
          QUOTE_SETTINGS.maxEntryDelayMs
      ) {
        record.quoteStatus = "expired";
        record.quoteReason = "ENTRY_WINDOW_MISSED";
      }

      if (
        record.quoteStatus === "checking" &&
        now - (record.quoteStartedAt || 0) >
          20000
      ) {
        record.quoteStatus = "failed";
        record.quoteReason = "INTERRUPTED_CHECK";
      }
    }

    const pending = opportunityHistory.find(
      (record) =>
        !record.quoteStatus &&
        now - record.detectedAt <=
          QUOTE_SETTINGS.maxEntryDelayMs
    );

    if (pending) {
      await verifyEntryQuote(pending);

    } else {
      const position = opportunityHistory
        .filter(
          (record) =>
            record.quoteStatus === "accepted" &&
            now - record.detectedAt <=
              TRACK_DURATION &&
            now -
              (record.lastExitAttemptAt ||
                record.paperLastExitQuoteAt ||
                0) >=
              QUOTE_SETTINGS.exitRefreshMs
        )
        .sort(
          (a, b) =>
            (a.lastExitAttemptAt ||
              a.paperLastExitQuoteAt || 0) -
            (b.lastExitAttemptAt ||
              b.paperLastExitQuoteAt || 0)
        )[0];

      if (position) {
        await refreshPaperExit(position);
      }
    }

    await sleep(
      QUOTE_SETTINGS.requestIntervalMs
    );
  }
}

async function priceLoop() {
  while (running) {
    let delay = SETTINGS.priceIntervalMs;

    try {
      const nowForSelection = Date.now();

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
      ].slice(0, SETTINGS.maxPriceTokens);

      if (mints.length > 0) {
        const started = Date.now();

        requests++;

        const response = await fetch(
          "https://api.jup.ag/price/v3?ids=" +
            mints.join(","),
          {
            headers: API_KEY
              ? { "x-api-key": API_KEY }
              : {},

            signal: AbortSignal.timeout(5000),
          }
        );

        if (response.status === 429) {
          rateLimits++;
          throw new Error("JUPITER_RATE_LIMIT");
        }

        if (!response.ok) {
          throw new Error(
            `JUPITER_HTTP_${response.status}`
          );
        }

        const prices = await response.json();

        const now = Date.now();

        lastLatencyMs = now - started;
        lastPriceError = null;

        for (const mint of mints) {
          const item = prices[mint];
          const price = Number(item?.usdPrice);

          if (
            !Number.isFinite(price) ||
            price <= 0
          ) {
            latestPrices.delete(mint);
            continue;
          }

          latestPrices.set(mint, {
            price,
            observedAt: now,
            blockId: item.blockId ?? null,
          });

          const samples =
            priceHistory.get(mint) || [];

          samples.push({
            price,
            time: now,
            blockId: item.blockId ?? null,
          });

          priceHistory.set(
            mint,
            samples.filter(
              (sample) =>
                now - sample.time <=
                SETTINGS.historyRetentionMs
            )
          );
        }
      }
    } catch (error) {
      errors++;
      lastPriceError = error.message;

      delay =
        error.message === "JUPITER_RATE_LIMIT"
          ? 30000
          : 5000;
    }

    const now = Date.now();

    for (const [mint, samples] of priceHistory) {
      if (
        !samples.length ||
        now - samples.at(-1).time >
          SETTINGS.historyRetentionMs
      ) {
        priceHistory.delete(mint);
        latestPrices.delete(mint);
      }
    }

    await sleep(delay);
  }
}

// ==========================================
// LIVE TRADE SCANNER
// ==========================================

async function scanLoop() {
  let lastLogAt = 0;

  while (running) {
    const started = Date.now();

    let sourceAgeMs = null;
    let eventCount = 0;
    let sourceConnected = false;
    let coverage = null;
    let status = "running";
    let scanError = null;

    try {
      const source = await readJson(INPUT);

      const now = Date.now();

      sourceAgeMs = now - source.updatedAt;
      sourceConnected = source.connected === true;
      coverage = source.coverage ?? null;

      if (
        !sourceConnected ||
        !Number.isFinite(sourceAgeMs) ||
        sourceAgeMs < 0 ||
        sourceAgeMs > SETTINGS.maxSourceAgeMs
      ) {
        candidates = [];
        status = "waiting_for_live_data";

      } else {
        const grouped = new Map();
        const seen = new Set();

        for (const event of source.events || []) {
          if (
            !event.id ||
            seen.has(event.id) ||
            event.commitment !== "confirmed" ||
            typeof event.wallet !== "string" ||
            typeof event.mint !== "string" ||
            !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(
              event.mint
            ) ||
            !Number.isFinite(event.timestamp) ||
            event.timestamp < now - 60000 ||
            event.timestamp > now
          ) {
            continue;
          }

          seen.add(event.id);
          eventCount++;

          if (!grouped.has(event.mint)) {
            grouped.set(event.mint, []);
          }

          grouped.get(event.mint).push(event);
        }

        const result = [];

        for (const [mint, events] of grouped) {
          const token = analyzeToken(
            mint,
            events,
            now
          );

          if (!token) continue;

          token.coverageVerified = false;

          token.coverageGapDetected =
            coverage?.connectionGapDetected === true;

          if (token.coverageGapDetected) {
            token.warnings.push("COVERAGE_GAP");

            if (token.stage === "STRENGTHENING") {
              token.stage = "EARLY_MOVEMENT";
            }
          }

          result.push(token);
        }

        const priority = {
          STRENGTHENING: 4,
          EARLY_MOVEMENT: 3,
          WATCH: 2,
          LATE_MOVEMENT: 1,
          RISK_WARNING: 0,
        };

        candidates = result.sort(
          (a, b) =>
            priority[b.stage] - priority[a.stage] ||
            b.score - a.score ||
            b.window10s.netSol - a.window10s.netSol
        );
      }

    } catch (error) {
      scanErrors++;
      candidates = [];

      status = "degraded";
      scanError = error.message;
    }

    try {
      updateOpportunityHistory(Date.now());

      await saveOpportunityHistory(Date.now());

    } catch (error) {
      console.error(
        "HISTORY ERROR:",
        error.message
      );
    }

    const earlyCount = candidates.filter(
      (token) =>
        token.stage === "EARLY_MOVEMENT"
    ).length;

    const strengtheningCount = candidates.filter(
      (token) =>
        token.stage === "STRENGTHENING"
    ).length;

    const lateCount = candidates.filter(
      (token) =>
        token.stage === "LATE_MOVEMENT"
    ).length;

    const pricedCount = candidates.filter(
      (token) => token.priceUsd !== null
    ).length;

    try {
      await saveJson({
        version: VERSION,
        status,

        updatedAt: Date.now(),

        mode: "early_opportunity",

        realTrading: false,
        heliusRpcRequests: 0,

        modelBacktested: false,
        fullChainCoverage: false,

        sourceConnected,
        sourceAgeMs,
        coverage,

        eventCount,

        candidateCount: candidates.length,
        pricedCount,

        earlyCount,
        strengtheningCount,
        lateCount,

        settings: SETTINGS,

        diagnostics: {
          requests,
          errors,
          rateLimits,
          scanErrors,
          lastLatencyMs,
          lastPriceError,
          scanError,
        },

        recentOpportunities:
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
      });

    } catch (error) {
      console.error(
        "SAVE ERROR:",
        error.message
      );
    }

    if (Date.now() - lastLogAt >= 2000) {
      lastLogAt = Date.now();

      console.log(
        new Date().toLocaleTimeString("tr-TR"),
        "| Events:", eventCount,
        "| Candidates:", candidates.length,
        "| Early:", earlyCount,
        "| Strong:", strengtheningCount,
        "| Late:", lateCount,
        "| Jupiter:", pricedCount,
        "| Source:", sourceAgeMs, "ms",
        "| API:", lastLatencyMs, "ms",
        "| Errors:", errors + scanErrors
      );

      const top = candidates.find(
        (token) =>
          token.stage === "EARLY_MOVEMENT" ||
          token.stage === "STRENGTHENING"
      );

      if (top) {
        console.log(
          ">>>",
          top.stage,
          "|", top.symbol,
          "| Score:", top.score,
          "| Net SOL:", top.window10s.netSol,
          "| Buyers:", top.window10s.uniqueBuyers,
          "| Reserve:", top.realSolReserves,
          "| Change 10s:", top.change10s,
          "| Mint:", top.mint
        );
      }
    }

    await sleep(
      Math.max(
        50,
        SETTINGS.scanIntervalMs -
          (Date.now() - started)
      )
    );
  }
}

// ==========================================
// START
// ==========================================

async function main() {
  await fs.mkdir(DATA, {
    recursive: true,
  });

  console.log("");
  console.log("==============================");
  console.log(`EARLY OPPORTUNITY ENGINE V${VERSION}`);
  console.log("==============================");
  console.log("Mode: EARLY MOVEMENT DETECTION");
  console.log("Price source: JUPITER");
  console.log("Trade source: EXISTING WALLET ENGINE");
  console.log("Scan interval: 500 ms");
  console.log("Helius RPC requests: NONE");
  console.log("Real trading: DISABLED");
  console.log("Model backtested: NO");
  console.log("==============================");
  console.log("");

  await loadOpportunityHistory();

  await Promise.all([
    scanLoop(),
    priceLoop(),
    quoteLoop(),
  ]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});