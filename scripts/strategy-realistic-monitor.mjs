import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import {
  SETTINGS,
  checkDynamicEntry,
  checkExit,
  quoteFresh,
  counters as jupiterCounters,
} from "./jupiter-execution.mjs";

// ==========================================
// MEME RADAR PRO V1.8.8
// REALISTIC PAPER TRADING ENGINE
// ==========================================

const VERSION = "1.8.9";
const STRATEGY_MODE = "realistic";

const DATA_DIR = path.join(process.cwd(), "data");

const STATE_FILE = path.join(
  DATA_DIR,
  "strategy-realistic.json"
);

const CONFIG_FILE = path.join(
  DATA_DIR,
  "strategy-realistic-config.json"
);

const OPPORTUNITY_FILE = path.join(
  DATA_DIR,
  "opportunities.json"
);

const DEFAULT_CONFIG = {
  smartExitEnabled: 1,
  earlyProfitUsdc: 5,
  profitProtectionStartPercent: 5,
  trailingDrawdownPercent: 3,
  earlyExitOnWeakness: 1,
  enabled: true,
  initialBalance: 5000,
  tradeBudget: 150,
  minTradeBudget: 25,
  maxPositions: 5,

  minOpportunityScore: 60,
  minDataQualityScore: 60,

  minRealSol: 30,

  stopLossPercent: 15,
  takeProfitPercent: 100,

  estimatedNetworkFeeUsdc: 0.25,

  maxHoldingMinutes: 120,
  cooldownMinutes: 30,

  refreshIntervalMs: 2000,
  maxDataAgeMs: 5000,

  rejectedRetryMs: 30000,
  testDurationHours: 72,
};

let config;
let state;
let stopping = false;
let round = 0;

const rejectedUntil = new Map();

fs.mkdirSync(DATA_DIR, {
  recursive: true,
});

// ==========================================
// HELPERS
// ==========================================

function sleep(ms) {
  return new Promise(resolve =>
    setTimeout(resolve, ms)
  );
}

function isNumber(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  );
}

function positive(value) {
  return isNumber(value) && value > 0;
}

function money(value) {
  if (!isNumber(value)) {
    return "UNKNOWN";
  }

  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

function validMint(value) {
  return (
    typeof value === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
  );
}

function validRawAmount(value) {
  return (
    typeof value === "string" &&
    /^\d+$/.test(value) &&
    BigInt(value) > 0n
  );
}

function isFresh(timestamp, maxAge) {
  const now = Date.now();

  return (
    positive(timestamp) &&
    timestamp <= now &&
    now - timestamp <= maxAge
  );
}

function readJson(file) {
  return JSON.parse(
    fs.readFileSync(file, "utf8")
  );
}

function writeJson(file, value) {
  const temp = `${file}.${process.pid}.tmp`;

  try {
    fs.writeFileSync(
      temp,
      JSON.stringify(value, null, 2),
      "utf8"
    );

    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) {
      try {
        fs.unlinkSync(temp);
      } catch {}
    }
  }
}

// ==========================================
// CONFIG
// ==========================================

function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) {
    writeJson(CONFIG_FILE, DEFAULT_CONFIG);
  }

  const saved = readJson(CONFIG_FILE);

  if (
    !saved ||
    typeof saved !== "object" ||
    Array.isArray(saved)
  ) {
    throw new Error("INVALID_CONFIG");
  }

  const next = {
    ...DEFAULT_CONFIG,
    ...saved,
  };

  const limits = {
    smartExitEnabled: [0, 1],
    earlyProfitUsdc: [0, 10000],
    profitProtectionStartPercent: [1, 1000],
    trailingDrawdownPercent: [0.5, 50],
    earlyExitOnWeakness: [0, 1],
    initialBalance: [1, 1000000],
    tradeBudget: [5, 150],
    minTradeBudget: [5, 150],
    maxPositions: [1, 20],
    minOpportunityScore: [0, 100],
    minDataQualityScore: [0, 70],
    minRealSol: [5, 1000000],
    stopLossPercent: [1, 99],
    takeProfitPercent: [1, 10000],
    estimatedNetworkFeeUsdc: [0, 100],
    maxHoldingMinutes: [1, 10080],
    cooldownMinutes: [0, 10080],
    refreshIntervalMs: [1000, 60000],
    maxDataAgeMs: [1000, 5000],
    rejectedRetryMs: [10000, 600000],
    testDurationHours: [1, 720],
  };

  for (const [key, range] of Object.entries(limits)) {
    if (
      !isNumber(next[key]) ||
      next[key] < range[0] ||
      next[key] > range[1]
    ) {
      throw new Error(`INVALID_CONFIG_${key}`);
    }
  }

  if (
    typeof next.enabled !== "boolean" ||
    !Number.isInteger(next.maxPositions) ||
    next.minTradeBudget > next.tradeBudget
  ) {
    throw new Error("INVALID_CONFIG");
  }

  if (
    ![0, 1].includes(next.smartExitEnabled) ||
    ![0, 1].includes(next.earlyExitOnWeakness)
  ) {
    throw new Error(
      "INVALID_SMART_EXIT_SWITCH"
    );
  }

  return next;
}

// ==========================================
// STATE
// ==========================================

function createState() {
  const now = Date.now();

  return {
    version: VERSION,
    strategyMode: STRATEGY_MODE,

    simulation: true,
    realTrading: false,
    executionVerifiedOnChain: false,

    createdAt: now,
    updatedAt: now,

    testStartedAt: now,
    testEndsAt:
      now + config.testDurationHours * 3600000,

    initialBalance: config.initialBalance,
    cash: config.initialBalance,

    positions: [],
    closedTrades: [],
    tradeHistory: [],
    equityHistory: [],

    dailyPerformance: [],
    cooldowns: {},

    totalFees: 0,

    peakEquity: config.initialBalance,
    maxDrawdownPercent: 0,

    status: "starting",
    sourceStatus: "unknown",
    sourceUpdatedAt: null,

    lastError: null,

    rejectionReasons: {},
    recentRejections: [],

    diagnostics: {
      entryAttempts: 0,
      acceptedEntries: 0,
      rejectedEntries: 0,
      exitAttempts: 0,
      failedExitQuotes: 0,
      successfulExitQuotes: 0,
      unsellablePositions: 0,
      apiRequests: 0,
      apiErrors: 0,
      apiRateLimits: 0,
      heliusRpcRequests: 0,
    },

    metrics: {},
  };
}

function loadState() {
  if (!fs.existsSync(STATE_FILE)) {
    return createState();
  }

  const saved = readJson(STATE_FILE);

  if (
    !["1.8.8", "1.8.9", VERSION].includes(saved.version) ||
    saved.strategyMode !== STRATEGY_MODE ||
    saved.simulation !== true ||
    saved.realTrading !== false ||
    !positive(saved.initialBalance) ||
    !isNumber(saved.cash) ||
    saved.cash < 0 ||
    !positive(saved.testStartedAt) ||
    !positive(saved.testEndsAt) ||
    !Array.isArray(saved.positions) ||
    !Array.isArray(saved.closedTrades) ||
    !Array.isArray(saved.tradeHistory) ||
    !Array.isArray(saved.equityHistory) ||
    !Array.isArray(saved.recentRejections) ||
    !saved.cooldowns ||
    !saved.diagnostics ||
    !saved.rejectionReasons ||
    !positive(saved.peakEquity) ||
    !isNumber(saved.totalFees) ||
    !isNumber(saved.maxDrawdownPercent)
  ) {
    throw new Error(
      "INVALID_REALISTIC_STATE_FILE_PRESERVED"
    );
  }

  const seen = new Set();

  for (const p of saved.positions) {
    if (
      !validMint(p.mint) ||
      !validRawAmount(p.tokenAmountRaw) ||
      !positive(p.cost) ||
      !positive(p.openedAt) ||
      seen.has(p.mint)
    ) {
      throw new Error("INVALID_SAVED_POSITION");
    }

    seen.add(p.mint);
  }

  for (const trade of saved.closedTrades) {
    if (
      !isNumber(trade.pnl) ||
      !positive(trade.cost) ||
      !positive(trade.closedAt)
    ) {
      throw new Error("INVALID_CLOSED_TRADE");
    }
  }

  return saved;
}

// ==========================================
// SOURCE
// ==========================================

function loadOpportunities() {
  try {
    const source = readJson(OPPORTUNITY_FILE);

    if (
      !source ||
      !isFresh(
        source.updatedAt,
        config.maxDataAgeMs
      ) ||
      !source.tokenStats ||
      typeof source.tokenStats !== "object" ||
      Array.isArray(source.tokenStats)
    ) {
      return null;
    }

    return source;
  } catch {
    return null;
  }
}

function getFreshSignal(token, source) {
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
      config.maxDataAgeMs
    )
  ) {
    return null;
  }

  return signal;
}

// ==========================================
// REAL LIQUIDITY
// ==========================================

function hasRealLiquidity(token) {
  if (
    !token ||
    token.curveFresh !== true ||
    token.curveStatus !== "active" ||
    token.curveIsSolPair !== true
  ) {
    return false;
  }

  return (
    isNumber(token.realSolReserves) &&
    token.realSolReserves >=
      Math.max(
        SETTINGS.minRealSol,
        config.minRealSol
      )
  );
}

// ==========================================
// ENTRY RULES
// ==========================================

function entryBlockReason(token, source) {
  if (stopping) {
    return "ENGINE_STOPPING";
  }

  if (!config.enabled) {
    return "ENTRIES_PAUSED";
  }

  if (Date.now() >= state.testEndsAt) {
    return "TEST_PERIOD_ENDED";
  }

  if (
    !source ||
    !isFresh(
      source.updatedAt,
      config.maxDataAgeMs
    )
  ) {
    return "STALE_SOURCE";
  }

  if (
    source.sourceStatus
      ?.walletConfirmedConnected !== true
  ) {
    return "WALLET_DISCONNECTED";
  }

  if (!token || !validMint(token.mint)) {
    return "INVALID_TOKEN";
  }

  if (
    !isFresh(
      token.opportunityUpdatedAt,
      config.maxDataAgeMs
    )
  ) {
    return "STALE_OPPORTUNITY";
  }

  if (
    token.opportunityEligible !== true ||
    token.opportunityBlocked !== false ||
    token.requiresSecurityReview !== false
  ) {
    return "OPPORTUNITY_NOT_ELIGIBLE";
  }

  if (
    token.walletFresh !== true ||
    token.curveFresh !== true ||
    token.marketFresh !== true ||
    token.securityFresh !== true
  ) {
    return "STALE_ANALYSIS";
  }

  if (
    token.walletStats5m?.coverage
      ?.connectionGapDetected === true
  ) {
    return "WALLET_COVERAGE_GAP";
  }

  if (
    token.tradeSignal?.type === "SELL" ||
    token.tradeSignal?.type === "AVOID"
  ) {
    return "NEGATIVE_SIGNAL";
  }

  if (
    !isNumber(token.opportunityScore) ||
    token.opportunityScore <
      config.minOpportunityScore
  ) {
    return "LOW_OPPORTUNITY_SCORE";
  }

  if (
    !isNumber(token.dataQualityScore) ||
    token.dataQualityScore <
      config.minDataQualityScore
  ) {
    return "LOW_DATA_QUALITY";
  }

  const security = token.securityAnalysis;

  if (
    security?.checksKnown !== true ||
    security?.blocked !== false ||
    security?.riskLevel !== "low" ||
    security?.mintAuthorityActive !== false ||
    security?.freezeAuthorityActive !== false
  ) {
    return "SECURITY_NOT_ACCEPTED";
  }

  if (!positive(token.solFlow?.netSol)) {
    return "NEGATIVE_SOL_FLOW";
  }

  if (!hasRealLiquidity(token)) {
    return "REAL_RESERVE_NOT_VERIFIED";
  }

  if (
    state.positions.length >= config.maxPositions
  ) {
    return "MAX_POSITIONS";
  }

  if (
    state.cash <
    config.minTradeBudget +
      config.estimatedNetworkFeeUsdc
  ) {
    return "INSUFFICIENT_CASH";
  }

  if (
    state.positions.some(
      p => p.mint === token.mint
    )
  ) {
    return "ALREADY_OPEN";
  }

  const lastExit = state.cooldowns[token.mint];

  if (
    isNumber(lastExit) &&
    Date.now() - lastExit <
      config.cooldownMinutes * 60000
  ) {
    return "TRADE_COOLDOWN";
  }

  return null;
}

function recordRejection(token, reason, details = null) {
  state.diagnostics.rejectedEntries++;

  state.rejectionReasons[reason] =
    (state.rejectionReasons[reason] || 0) + 1;

  state.recentRejections.unshift({
    mint: token.mint,
    symbol: token.symbol || "UNKNOWN",
    reason,
    details,
    timestamp: Date.now(),
  });

  state.recentRejections =
    state.recentRejections.slice(0, 200);

  rejectedUntil.set(
    token.mint,
    Date.now() + config.rejectedRetryMs
  );

  console.log(
    `[RED] ${token.symbol || token.mint}: ${reason}`
  );
}

// ==========================================
// POSITION VALUATION
// ==========================================

function markUnknown(position, reason) {
  position.priceFresh = false;
  position.currentPrice = null;
  position.currentValue = null;
  position.unrealizedPnl = null;
  position.returnPercent = null;
  position.lastPriceAt = null;

  position.sellabilityVerified = false;
  position.sellStatus = "unverified";
  position.lastSellError = reason;
}

function applyExitQuote(position, result) {
  const fee = position.estimatedExitFeeUsdc;

  const gross = result.conservativeUsdc;

  const net = Math.max(0, gross - fee);

  const pnl = net - position.cost;

  position.currentValue = net;
  position.unrealizedPnl = pnl;
  position.returnPercent =
    pnl / position.cost * 100;

  position.currentPrice = null;

  position.priceFresh = true;
  position.priceSource = "jupiter_quote";

  position.lastPriceAt =
    result.quote.requestedAt;

  position.sellabilityVerified = false;
  position.sellQuoteAvailable = true;
  position.sellStatus = "quote_available";

  position.lastSellError = null;
  position.lastExitQuote = result.quote;

  position.expectedExitUsdc =
    result.expectedUsdc;

  position.conservativeExitUsdc = gross;

  position.exitImpactPct = result.impactPct;

  return {
    gross,
    net,
    fee,
    pnl,
    returnPercent: position.returnPercent,
  };
}

// ==========================================
// JUPITER PAPER BUY
// ==========================================

async function buy(token, source) {
  const blocked = entryBlockReason(token, source);

  if (blocked) return false;

  state.diagnostics.entryAttempts++;

  const fee = config.estimatedNetworkFeeUsdc;

  const availableBudget = Math.min(
    config.tradeBudget,
    state.cash - fee
  );

  let result;

  try {
    result = await checkDynamicEntry(
      token.mint,
      availableBudget,
      config.minTradeBudget
    );
  } catch (error) {
    recordRejection(
      token,
      error.message
    );

    return false;
  }

  if (result.accepted !== true) {
    const lastAttempt =
      result.attempts?.at(-1);

    recordRejection(
      token,
      lastAttempt?.reason ||
        "NO_ACCEPTABLE_BUDGET",
      result.attempts
    );

    return false;
  }

  // Teklifler beklenirken analiz degismis olabilir.

  const latestSource = loadOpportunities();

  const latestToken =
    latestSource?.tokenStats?.[token.mint];

  const latestBlock =
    entryBlockReason(
      latestToken,
      latestSource
    );

  if (latestBlock) {
    recordRejection(token, latestBlock);
    return false;
  }

  if (
    !quoteFresh(result.buy) ||
    !quoteFresh(result.sell)
  ) {
    recordRejection(
      token,
      "ENTRY_QUOTES_EXPIRED"
    );

    return false;
  }

  const budget = result.selectedBudget;

  if (
    !positive(budget) ||
    budget < config.minTradeBudget ||
    budget > availableBudget ||
    !validRawAmount(result.tokenAmountRaw)
  ) {
    recordRejection(
      token,
      "INVALID_ENTRY_RESULT"
    );

    return false;
  }

  const cost = budget + fee;

  if (cost > state.cash) {
    return false;
  }

  // Alim ve cikis icin tahmini ag maliyeti
  // dahil edilmis toplam geri donus kaybi.

  const conservativeReturn =
    Math.max(
      0,
      result.returnedUsdc - fee
    );

  const fullRoundTripLossPct =
    (cost - conservativeReturn) /
      cost * 100;

  if (
    fullRoundTripLossPct >
    SETTINGS.maxRoundTripLossPct
  ) {
    recordRejection(
      token,
      "TOTAL_COST_TOO_HIGH",
      { fullRoundTripLossPct }
    );

    return false;
  }

  const now = Date.now();

  const position = {
    id: crypto.randomUUID(),

    mint: token.mint,
    name: latestToken.name || "",
    symbol: latestToken.symbol || "UNKNOWN",

    tokenAmountRaw: result.tokenAmountRaw,

    budgetUsdc: budget,
    cost,

    entryFee: fee,
    estimatedExitFeeUsdc: fee,

    openedAt: now,

    entryOpportunityScore:
      latestToken.opportunityScore,

    entryDataQualityScore:
      latestToken.dataQualityScore,

    entryRealSolReserves:
      latestToken.realSolReserves,

    entryNetSol:
      latestToken.solFlow?.netSol ?? null,

    entrySignalType:
      latestToken.tradeSignal?.type ??
      "OPPORTUNITY",

    entryQuote: result.buy,
    initialSellQuote: result.sell,

    entryImpactPct:
      result.buy.impactPct,

    initialExitImpactPct:
      result.sell.impactPct,

    roundTripLossPct:
      fullRoundTripLossPct,

    currentValue: conservativeReturn,

    unrealizedPnl:
      conservativeReturn - cost,

    returnPercent:
      (conservativeReturn - cost) /
        cost * 100,

    currentPrice: null,

    priceFresh: true,
    priceSource: "jupiter_quote",

    lastPriceAt:
      result.sell.requestedAt,

    sellQuoteAvailable: true,
    sellabilityVerified: false,

    sellStatus: "quote_available",

    lastExitQuote: result.sell,

    exitRequestedReason: null,

    exitFailures: 0,

    simulation: true,
    executionVerifiedOnChain: false,

    entryConfig: {
      stopLossPercent:
        config.stopLossPercent,

      takeProfitPercent:
        config.takeProfitPercent,

      maxHoldingMinutes:
        config.maxHoldingMinutes,
    },
  };

  state.cash -= cost;

  state.totalFees += fee;

  state.positions.push(position);

  state.diagnostics.acceptedEntries++;

  state.tradeHistory.unshift({
    id: crypto.randomUUID(),
    positionId: position.id,

    side: "buy",

    mint: position.mint,
    symbol: position.symbol,

    tokenAmountRaw:
      position.tokenAmountRaw,

    amount: cost,
    fee,

    timestamp: now,

    reason: "jupiter_qualified_opportunity",

    quote: result.buy,

    simulation: true,
  });

  saveState();

  console.log("");
  console.log("==================================");
  console.log("REALISTIC PAPER BUY");
  console.log("==================================");
  console.log("Token:", position.symbol);
  console.log("Budget:", money(budget));
  console.log("Real SOL:", position.entryRealSolReserves);
  console.log("Buy impact:", position.entryImpactPct);
  console.log("Round trip loss:", fullRoundTripLossPct);
  console.log("Cash:", money(state.cash));

  return true;
}

// ==========================================
// JUPITER PAPER SELL
// ==========================================

function sell(position, result, reason) {
  if (
    !result ||
    !quoteFresh(result.quote) ||
    result.mint !== position.mint ||
    result.tokenAmountRaw !==
      position.tokenAmountRaw
  ) {
    return false;
  }

  const exit = applyExitQuote(
    position,
    result
  );

  const closedAt = Date.now();

  const closed = {
    id: position.id,

    mint: position.mint,
    name: position.name,
    symbol: position.symbol,

    tokenAmountRaw:
      position.tokenAmountRaw,

    cost: position.cost,
    proceeds: exit.net,

    entryFee: position.entryFee,
    exitFee: exit.fee,

    pnl: exit.pnl,
    returnPercent: exit.returnPercent,

    entryOpportunityScore:
      position.entryOpportunityScore,

    entryDataQualityScore:
      position.entryDataQualityScore,

    entryRealSolReserves:
      position.entryRealSolReserves,

    entryQuote: position.entryQuote,
    exitQuote: result.quote,

    openedAt: position.openedAt,
    closedAt,

    holdingMinutes:
      (closedAt - position.openedAt) /
      60000,

    reason,

    simulation: true,
    executionVerifiedOnChain: false,
  };

  state.cash += exit.net;

  state.totalFees += exit.fee;

  state.positions =
    state.positions.filter(
      p => p.id !== position.id
    );

  state.closedTrades.unshift(closed);

  state.cooldowns[position.mint] =
    closedAt;

  state.tradeHistory.unshift({
    id: crypto.randomUUID(),
    positionId: position.id,

    side: "sell",

    mint: position.mint,
    symbol: position.symbol,

    tokenAmountRaw:
      position.tokenAmountRaw,

    amount: exit.net,

    fee: exit.fee,
    pnl: exit.pnl,

    timestamp: closedAt,

    reason,

    quote: result.quote,

    simulation: true,
  });

  saveState();

  console.log("");
  console.log("==================================");
  console.log("REALISTIC PAPER SELL");
  console.log("==================================");
  console.log("Token:", position.symbol);
  console.log("Reason:", reason);
  console.log("Returned:", money(exit.net));
  console.log("PNL:", money(exit.pnl));
  console.log("Cash:", money(state.cash));

  return true;
}

// ==========================================
// EXIT DECISIONS
// ==========================================

function getRiskExitReason(position, source) {
  const token =
    source?.tokenStats?.[position.mint];

  const signal =
    getFreshSignal(token, source);

  if (signal?.type === "AVOID") {
    return "signal_avoid";
  }

  if (signal?.type === "SELL") {
    return "signal_sell";
  }

  if (token?.opportunityBlocked === true) {
    return "risk_exit";
  }

  if (
    token?.curveFresh === true &&
    token.curveStatus === "active" &&
    token.curveIsSolPair === true &&
    isNumber(token.realSolReserves) &&
    token.realSolReserves <
      config.minRealSol
  ) {
    return "reserve_drop";
  }

  const rules =
    position.entryConfig || config;

  const holdingMinutes =
    (Date.now() - position.openedAt) /
    60000;

  if (
    holdingMinutes >=
    rules.maxHoldingMinutes
  ) {
    return "time_exit";
  }

  if (Date.now() >= state.testEndsAt) {
    return "test_period_exit";
  }

  return null;
}

// ==========================================
// POSITION MANAGEMENT
// ==========================================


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

async function managePositions() {
  for (const position of [...state.positions]) {
    if (stopping) break;

    const source = loadOpportunities();

    const riskReason =
      getRiskExitReason(position, source);

    if (riskReason) {
      position.exitRequestedReason =
        position.exitRequestedReason ||
        riskReason;
    }

    state.diagnostics.exitAttempts++;

    let result;

    try {
      result = await checkExit(
        position.mint,
        position.tokenAmountRaw
      );

      if (
        !quoteFresh(result.quote) ||
        !positive(result.conservativeUsdc)
      ) {
        throw new Error(
          "INVALID_OR_STALE_EXIT_QUOTE"
        );
      }

      state.diagnostics.successfulExitQuotes++;

    } catch (error) {
      state.diagnostics.failedExitQuotes++;

      position.exitFailures =
        (position.exitFailures || 0) + 1;

      position.sellQuoteAvailable = false;

      markUnknown(
        position,
        error.message
      );

      console.log(
        `[EXIT UNVERIFIED] ${position.symbol}:`,
        error.message
      );

      continue;
    }

    const exit = applyExitQuote(
      position,
      result
    );

    const rules =
      position.entryConfig || config;

    let reason = null;

    if (
      exit.returnPercent <=
      -rules.stopLossPercent
    ) {
      reason = "stop_loss";
    }

    if (!reason) {
      reason =
        position.exitRequestedReason;
    }

    if (
      !reason &&
      exit.returnPercent >=
        rules.takeProfitPercent
    ) {
      reason = "take_profit";
    }

    const smartReason = getSmartExitReason(
      position,
      exit,
      source
    );

    if (!reason && smartReason) {
      reason = smartReason;
    }

    if (reason) {
      position.exitRequestedReason = reason;

      sell(
        position,
        result,
        reason
      );
    }
  }
}

// ==========================================
// DAILY PERFORMANCE
// ==========================================

function dayKey(timestamp) {
  const formatter =
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });

  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date(timestamp))
      .map(p => [p.type, p.value])
  );

  return (
    parts.year + "-" +
    parts.month + "-" +
    parts.day
  );
}

function calculateDailyPerformance() {
  const days = new Map();

  function getDay(timestamp) {
    const day = dayKey(timestamp);

    if (!days.has(day)) {
      days.set(day, {
        day,
        buys: 0,
        sells: 0,
        wins: 0,
        losses: 0,
        grossProfit: 0,
        grossLoss: 0,
        realizedPnl: 0,
        fees: 0,
      });
    }

    return days.get(day);
  }

  getDay(Date.now());

  for (const event of state.tradeHistory) {
    const day = getDay(event.timestamp);

    if (event.side === "buy") {
      day.buys++;
    }

    if (event.side === "sell") {
      day.sells++;
    }

    day.fees += event.fee || 0;
  }

  for (const trade of state.closedTrades) {
    const day = getDay(trade.closedAt);

    day.realizedPnl += trade.pnl;

    if (trade.pnl > 0) {
      day.wins++;
      day.grossProfit += trade.pnl;
    }

    if (trade.pnl < 0) {
      day.losses++;
      day.grossLoss += Math.abs(trade.pnl);
    }
  }

  return [...days.values()].sort(
    (a, b) => b.day.localeCompare(a.day)
  );
}

// ==========================================
// PERFORMANCE
// ==========================================

function calculateMetrics() {
  const trades = state.closedTrades;

  const winners =
    trades.filter(t => t.pnl > 0);

  const losers =
    trades.filter(t => t.pnl < 0);

  const realizedPnl =
    trades.reduce(
      (sum, t) => sum + t.pnl,
      0
    );

  const grossProfit =
    winners.reduce(
      (sum, t) => sum + t.pnl,
      0
    );

  const grossLoss =
    losers.reduce(
      (sum, t) => sum + Math.abs(t.pnl),
      0
    );

  // Eski teklifleri guncel portfoy
  // degeri olarak kabul etme.

  for (const p of state.positions) {
    if (
      !isFresh(
        p.lastPriceAt,
        SETTINGS.maxQuoteAgeMs
      )
    ) {
      markUnknown(
        p,
        p.lastSellError || "EXIT_QUOTE_STALE"
      );
    }
  }

  const unknownPositions =
    state.positions.filter(
      p =>
        p.priceFresh !== true ||
        !isNumber(p.currentValue)
    ).length;

  const knownPositionValue =
    state.positions.reduce(
      (sum, p) =>
        sum +
        (
          isNumber(p.currentValue)
            ? p.currentValue
            : 0
        ),
      0
    );

  const equity =
    unknownPositions > 0
      ? null
      : state.cash + knownPositionValue;

  const unrealizedPnl =
    unknownPositions > 0
      ? null
      : state.positions.reduce(
          (sum, p) =>
            sum + p.unrealizedPnl,
          0
        );

  const totalPnl =
    equity === null
      ? null
      : equity - state.initialBalance;

  let currentDrawdownPercent = null;

  if (equity !== null) {
    state.peakEquity = Math.max(
      state.peakEquity,
      equity
    );

    currentDrawdownPercent =
      (state.peakEquity - equity) /
      state.peakEquity * 100;

    state.maxDrawdownPercent =
      Math.max(
        state.maxDrawdownPercent,
        currentDrawdownPercent
      );
  }

  return {
    initialBalance:
      state.initialBalance,

    cash: state.cash,
    equity,

    knownPositionValue,

    realizedPnl,
    unrealizedPnl,
    totalPnl,

    totalReturnPercent:
      totalPnl === null
        ? null
        : totalPnl /
          state.initialBalance * 100,

    grossProfit,
    grossLoss,

    profitFactor:
      grossLoss > 0
        ? grossProfit / grossLoss
        : null,

    totalClosedTrades:
      trades.length,

    totalExecutions:
      state.tradeHistory.length,

    winningTrades:
      winners.length,

    losingTrades:
      losers.length,

    breakevenTrades:
      trades.length -
      winners.length -
      losers.length,

    winRate:
      trades.length > 0
        ? winners.length /
          trades.length * 100
        : null,

    openPositions:
      state.positions.length,

    unknownPositions,

    totalFees:
      state.totalFees,

    peakEquity:
      state.peakEquity,

    currentDrawdownPercent,

    maxDrawdownPercent:
      state.maxDrawdownPercent,

    valuationComplete:
      unknownPositions === 0,

    modelBacktested: false,
    executionVerifiedOnChain: false,

    // Tum acik pozisyonlarin sifir degerli
    // olmasi durumundaki muhafazakar alt sinir.

    cashOnlyPnl:
      state.cash - state.initialBalance,
  };
}

// ==========================================
// SAVE
// ==========================================

function saveState() {
  state.version = VERSION;

  state.strategyMode = STRATEGY_MODE;

  state.simulation = true;
  state.realTrading = false;

  state.updatedAt = Date.now();

  state.config = { ...config };

  state.metrics = calculateMetrics();

  state.dailyPerformance =
    calculateDailyPerformance();

  state.diagnostics.apiRequests =
    jupiterCounters.requests;

  state.diagnostics.apiErrors =
    jupiterCounters.failed;

  state.diagnostics.apiRateLimits =
    jupiterCounters.rateLimits;

  state.diagnostics.heliusRpcRequests = 0;

  state.diagnostics.unsellablePositions =
    state.positions.filter(
      p => p.sellQuoteAvailable === false
    ).length;

  state.test = {
    startedAt: state.testStartedAt,
    endsAt: state.testEndsAt,

    elapsedHours:
      (Date.now() - state.testStartedAt) /
      3600000,

    remainingHours:
      Math.max(
        0,
        (state.testEndsAt - Date.now()) /
          3600000
      ),

    entryPeriodEnded:
      Date.now() >= state.testEndsAt,

    complete:
      Date.now() >= state.testEndsAt &&
      state.positions.length === 0,
  };

  const last = state.equityHistory.at(-1);

  if (
    !last ||
    Date.now() - last.timestamp >= 60000
  ) {
    state.equityHistory.push({
      timestamp: Date.now(),

      equity: state.metrics.equity,
      cash: state.cash,

      realizedPnl:
        state.metrics.realizedPnl,

      totalPnl:
        state.metrics.totalPnl,

      openPositions:
        state.positions.length,
    });

    state.equityHistory =
      state.equityHistory.slice(-43200);
  }

  writeJson(STATE_FILE, state);
}

// ==========================================
// CLEANUP
// ==========================================

function cleanup() {
  const now = Date.now();

  for (const [mint, until] of rejectedUntil) {
    if (until <= now) {
      rejectedUntil.delete(mint);
    }
  }

  for (
    const [mint, timestamp]
    of Object.entries(state.cooldowns)
  ) {
    if (
      !isNumber(timestamp) ||
      now - timestamp >
        Math.max(
          86400000,
          config.cooldownMinutes * 60000
        )
    ) {
      delete state.cooldowns[mint];
    }
  }
}

// ==========================================
// TERMINAL
// ==========================================

function printSummary() {
  console.log("");
  console.log("==================================");
  console.log(`REALISTIC STRATEGY ROUND ${round}`);
  console.log("==================================");

  console.log("Status:", state.status);
  console.log("Source:", state.sourceStatus);

  console.log(
    "Candidates:",
    state.candidateCount
  );

  console.log(
    "Cash:",
    money(state.cash)
  );

  console.log(
    "Equity:",
    money(state.metrics.equity)
  );

  console.log(
    "Realized PNL:",
    money(state.metrics.realizedPnl)
  );

  console.log(
    "Open positions:",
    state.positions.length
  );

  console.log(
    "Closed trades:",
    state.closedTrades.length
  );

  console.log(
    "Unverified positions:",
    state.metrics.unknownPositions
  );

  console.log(
    "Estimated fees:",
    money(state.totalFees)
  );

  console.log(
    "Jupiter requests:",
    jupiterCounters.requests
  );

  console.log(
    "Jupiter errors:",
    jupiterCounters.failed
  );

  console.log(
    "Jupiter rate limits:",
    jupiterCounters.rateLimits
  );

  console.log("Helius RPC requests: 0");

  console.log(
    "Test remaining hours:",
    state.test.remainingHours.toFixed(2)
  );

  console.log("Real trading: DISABLED");
}

// ==========================================
// MAIN ROUND
// ==========================================

async function runRound() {
  round++;

  state.lastError = null;

  config = loadConfig();

  cleanup();

  // Acik pozisyonlar her zaman oncelikli.

  await managePositions();

  const source = loadOpportunities();

  state.sourceStatus =
    source ? "fresh" : "unavailable";

  state.sourceUpdatedAt =
    source?.updatedAt ?? null;

  state.candidateCount = 0;
  state.newTrades = 0;

  if (Date.now() >= state.testEndsAt) {
    state.status =
      state.positions.length > 0
        ? "test_closing_positions"
        : "test_complete";

  } else if (!config.enabled) {
    state.status = "entries_paused";

  } else if (!source) {
    state.status = "waiting_for_data";

  } else if (
    source.sourceStatus
      ?.walletConfirmedConnected !== true
  ) {
    state.status = "waiting_for_wallet";

  } else {
    state.status = "running";

    const candidates =
      Object.values(source.tokenStats)
        .filter(token => {
          if (
            rejectedUntil.has(token.mint)
          ) {
            return false;
          }

          return (
            entryBlockReason(
              token,
              source
            ) === null
          );
        })
        .sort(
          (a, b) =>
            b.opportunityScore -
            a.opportunityScore
        );

    state.candidateCount =
      candidates.length;

    // Her turda en fazla bir yeni aday.
    // API yukunu ve cikis gecikmesini azaltir.

    const candidate = candidates[0];

    if (
      candidate &&
      !stopping &&
      state.positions.length <
        config.maxPositions
    ) {
      if (await buy(candidate, source)) {
        state.newTrades++;
      }
    }
  }

  state.round = round;

  saveState();

  if (
    round === 1 ||
    round % 5 === 0 ||
    state.newTrades > 0
  ) {
    printSummary();
  }
}

// ==========================================
// SHUTDOWN
// ==========================================

function requestShutdown() {
  stopping = true;

  console.log(
    "Realistic strategy stopping..."
  );
}

process.on("SIGINT", requestShutdown);
process.on("SIGTERM", requestShutdown);

// ==========================================
// START
// ==========================================

async function main() {
  config = loadConfig();

  state = loadState();

  for (const position of state.positions) {
    markUnknown(
      position,
      "ENGINE_RESTART"
    );
  }

  console.log("");
  console.log("==================================");
  console.log("MEME RADAR PRO");
  console.log(`REALISTIC STRATEGY V${VERSION}`);
  console.log("==================================");

  console.log("Mode: JUPITER PAPER TRADING");
  console.log("Real trading: DISABLED");
  console.log("Wallet signing: DISABLED");
  console.log("Helius RPC requests: NONE");

  console.log(
    "Initial balance:",
    money(state.initialBalance)
  );

  console.log(
    "Cash:",
    money(state.cash)
  );

  console.log(
    "Minimum real SOL:",
    config.minRealSol
  );

  console.log(
    "Max entry impact:",
    SETTINGS.maxImpactPct + "%"
  );

  console.log(
    "Test duration:",
    config.testDurationHours + " hours"
  );

  saveState();

  while (!stopping) {
    await runRound();

    if (!stopping) {
      await sleep(
        config.refreshIntervalMs
      );
    }
  }

  state.status = "stopped";

  for (const position of state.positions) {
    markUnknown(
      position,
      "ENGINE_STOPPED"
    );
  }

  saveState();

  console.log(
    "Realistic strategy state saved."
  );
}

main().catch(error => {
  console.error(
    "REALISTIC STRATEGY ERROR:",
    error.message
  );

  process.exitCode = 1;
});