
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// ==========================================
// MEME RADAR PRO
// STRATEGY ENGINE V1.4.0
// ==========================================

const VERSION = "1.8.7";
const STRATEGY_MODE = "signal";

const DATA_DIR = path.join(process.cwd(), "data");

const OPPORTUNITY_FILE = path.join(
  DATA_DIR,
  "opportunities.json"
);

const STATE_FILE = path.join(
  DATA_DIR,
  "strategy-signal.json"
);

const CONFIG_FILE = path.join(
  DATA_DIR,
  "strategy-signal-config.json"
);

const DEFAULT_CONFIG = {
  enabled: true,
  initialBalance: 5000,
  tradeBudget: 150,
  maxPositions: 5,
  minOpportunityScore: 60,
  minDataQualityScore: 60,
  stopLossPercent: 15,
  takeProfitPercent: 100,
  feePercent: 1,
  slippagePercent: 1,
  maxHoldingMinutes: 120,
  cooldownMinutes: 30,
  refreshIntervalMs: 2000,
  maxDataAgeMs: 5000,
};

let stopping = false;
let round = 0;
let state;
let config;

fs.mkdirSync(DATA_DIR, {
  recursive: true,
});

// ==========================================
// HELPERS
// ==========================================

function sleep(ms) {
  return new Promise((resolve) =>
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
  if (!isNumber(value)) return "UNKNOWN";

  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

function percent(value) {
  if (!isNumber(value)) return "UNKNOWN";

  return `${value.toFixed(2)}%`;
}

function validMint(value) {
  return (
    typeof value === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
  );
}

function isFresh(timestamp, maxAge) {
  const now = Date.now();

  return (
    positive(timestamp) &&
    timestamp <= now + 1000 &&
    now - timestamp <= maxAge
  );
}

function readJson(file) {
  return JSON.parse(
    fs.readFileSync(file, "utf8")
  );
}

function writeJson(file, data) {
  const tempFile = `${file}.tmp`;

  fs.writeFileSync(
    tempFile,
    JSON.stringify(data, null, 2),
    "utf8"
  );

  fs.renameSync(tempFile, file);
}

// ==========================================
// CONFIGURATION
// ==========================================

function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) {
    writeJson(
      CONFIG_FILE,
      DEFAULT_CONFIG
    );
  }

  const saved = readJson(CONFIG_FILE);

  if (
    !saved ||
    typeof saved !== "object" ||
    Array.isArray(saved)
  ) {
    throw new Error("Invalid strategy configuration.");
  }

  const next = {
    ...DEFAULT_CONFIG,
    ...saved,
  };

  const limits = {
    initialBalance: [1, 100000000],
    tradeBudget: [1, 1000000],
    maxPositions: [1, 100],
    minOpportunityScore: [0, 100],
    minDataQualityScore: [0, 70],
    stopLossPercent: [1, 99],
    takeProfitPercent: [1, 10000],
    feePercent: [0, 10],
    slippagePercent: [0, 25],
    maxHoldingMinutes: [1, 10080],
    cooldownMinutes: [0, 10080],
    refreshIntervalMs: [1000, 60000],
    maxDataAgeMs: [5000, 60000],
  };

  for (const [key, range] of Object.entries(limits)) {
    const value = next[key];

    if (
      !isNumber(value) ||
      value < range[0] ||
      value > range[1]
    ) {
      throw new Error(
        `Invalid configuration: ${key}`
      );
    }
  }

  if (
    typeof next.enabled !== "boolean" ||
    !Number.isInteger(next.maxPositions)
  ) {
    throw new Error("Invalid strategy settings.");
  }

  return next;
}

// ==========================================
// PORTFOLIO STATE
// ==========================================

function createState() {
  return {
    version: VERSION,
    simulation: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),

    initialBalance: config.initialBalance,
    cash: config.initialBalance,

    positions: [],
    closedTrades: [],
    tradeHistory: [],
    equityHistory: [],

    cooldowns: {},

    peakEquity: config.initialBalance,
    maxDrawdownPercent: 0,

    totalFees: 0,

    status: "starting",
    sourceStatus: "unknown",
    sourceUpdatedAt: null,
    lastError: null,

    metrics: {},
  };
}

function loadState() {
  if (!fs.existsSync(STATE_FILE)) {
    return createState();
  }

  const saved = readJson(STATE_FILE);

  if (
    saved?.simulation !== true ||
    !positive(saved.initialBalance) ||
    !isNumber(saved.cash) ||
    saved.cash < 0 ||
    !Array.isArray(saved.positions) ||
    !Array.isArray(saved.closedTrades) ||
    !Array.isArray(saved.tradeHistory) ||
    !Array.isArray(saved.equityHistory) ||
    !saved.cooldowns ||
    typeof saved.cooldowns !== "object" ||
    !positive(saved.peakEquity) ||
    !isNumber(saved.maxDrawdownPercent) ||
    !isNumber(saved.totalFees)
  ) {
    throw new Error(
      "Strategy state invalid. Existing file preserved."
    );
  }

  const seen = new Set();

  for (const position of saved.positions) {
    if (
      !validMint(position.mint) ||
      !positive(position.quantity) ||
      !positive(position.cost) ||
      !positive(position.entryPrice) ||
      !positive(position.openedAt) ||
      !isNumber(position.entryFee) ||
      seen.has(position.mint)
    ) {
      throw new Error(
        "Invalid position in strategy state."
      );
    }

    seen.add(position.mint);
  }

  for (const trade of saved.closedTrades) {
    if (
      !isNumber(trade.pnl) ||
      !positive(trade.cost) ||
      !isNumber(trade.returnPercent) ||
      !positive(trade.closedAt)
    ) {
      throw new Error(
        "Invalid closed trade in strategy state."
      );
    }
  }

  return saved;
}


function calculateDailyPerformance() {
  const days = new Map();

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  function dayKey(timestamp) {
    const parts = formatter.formatToParts(
      new Date(timestamp)
    );

    const values = Object.fromEntries(
      parts.map(p => [p.type, p.value])
    );

    return values.year + "-" +
      values.month + "-" + values.day;
  }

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
    if (!positive(event.timestamp)) continue;

    const day = getDay(event.timestamp);

    if (event.side === "buy") day.buys++;
    if (event.side === "sell") day.sells++;

    if (isNumber(event.fee)) {
      day.fees += event.fee;
    }
  }

  for (const trade of state.closedTrades) {
    if (!positive(trade.closedAt)) continue;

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

  return Array.from(days.values())
    .sort((a, b) => b.day.localeCompare(a.day));
}

function saveState() {
  state.version = VERSION;
  state.strategyMode = STRATEGY_MODE;
  state.dailyPerformance = calculateDailyPerformance();
  state.updatedAt = Date.now();
  state.config = { ...config };

  writeJson(STATE_FILE, state);
}

// ==========================================
// OPPORTUNITY DATA
// ==========================================

function loadOpportunities() {
  const data = readJson(OPPORTUNITY_FILE);

  if (
    !data ||
    !isFresh(
      data.updatedAt,
      config.maxDataAgeMs
    ) ||
    !data.tokenStats ||
    typeof data.tokenStats !== "object" ||
    Array.isArray(data.tokenStats)
  ) {
    throw new Error(
      "Opportunity data missing or stale."
    );
  }

  return data;
}

let marketSnapshot = {};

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
}

// ==========================================
// ENTRY RULES
// ==========================================

console.log("PAPER STRATEGY:", STRATEGY_MODE);
console.log("ENTRY MODE:", STRATEGY_MODE);
console.log("EXIT: SELL / AVOID / RISK RULES");
console.log("REAL TRADING: DISABLED");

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

  if (!config.enabled) return false;

  if (
    source.sourceStatus
      ?.walletConfirmedConnected !== true
  ) {
    return false;
  }

  if (
    !token ||
    !validMint(token.mint)
  ) {
    return false;
  }

  if (
    token.opportunityEligible !== true ||
    token.opportunityBlocked !== false ||
    token.requiresSecurityReview !== false
  ) {
    return false;
  }

  if (
    token.walletFresh !== true ||
    token.curveFresh !== true ||
    token.marketFresh !== true ||
    token.securityFresh !== true
  ) {
    return false;
  }

  if (
    !isNumber(token.opportunityScore) ||
    token.opportunityScore <
      config.minOpportunityScore
  ) {
    return false;
  }

  if (
    !isNumber(token.dataQualityScore) ||
    token.dataQualityScore <
      config.minDataQualityScore
  ) {
    return false;
  }

  if (
    token.securityAnalysis?.checksKnown !== true ||
    token.securityAnalysis?.blocked === true
  ) {
    return false;
  }

  if (
    token.securityAnalysis?.mintAuthorityActive !== false ||
    token.securityAnalysis?.freezeAuthorityActive !== false
  ) {
    return false;
  }

  if (
    !positive(token.solFlow?.netSol)
  ) {
    return false;
  }

  if (getPrice(token, source) === null) {
    return false;
  }

  if (
    state.positions.length >=
    config.maxPositions
  ) {
    return false;
  }

  if (state.cash < config.tradeBudget) {
    return false;
  }

  if (
    state.positions.some(
      (position) =>
        position.mint === token.mint
    )
  ) {
    return false;
  }

  const lastExit =
    state.cooldowns[token.mint];

  if (
    isNumber(lastExit) &&
    Date.now() - lastExit <
      config.cooldownMinutes * 60000
  ) {
    return false;
  }

  return true;
}

// ==========================================
// SIMULATED BUY
// ==========================================

function buy(token, source) {
  if (!canBuy(token, source)) {
    return false;
  }

  const referencePrice =
    getPrice(token, source);

  if (referencePrice === null) {
    return false;
  }

  const budget = config.tradeBudget;

  const feeRate =
    config.feePercent / 100;

  const slippageRate =
    config.slippagePercent / 100;

  const entryPrice =
    referencePrice * (1 + slippageRate);

  const notional =
    budget / (1 + feeRate);

  const fee =
    budget - notional;

  const quantity =
    notional / entryPrice;

  if (
    !positive(quantity) ||
    !positive(entryPrice) ||
    !isNumber(fee)
  ) {
    return false;
  }

  const position = {
    id: crypto.randomUUID(),

    mint: token.mint,
    name: token.name || "",
    symbol: token.symbol || "UNKNOWN",

    quantity,
    cost: budget,
    entryPrice,
    entryReferencePrice: referencePrice,
    entryFee: fee,

    entrySignalType:
      token.tradeSignal.type,

    entrySignalSince:
      token.tradeSignal.since,

    entrySignalReasons:
      token.tradeSignal.reasons ?? [],

    entryOpportunityScore:
      token.opportunityScore,

    entryDataQualityScore:
      token.dataQualityScore,

    entryNetSol:
      token.solFlow?.netSol ?? null,

    entrySourceUpdatedAt:
      source.updatedAt,

    openedAt: Date.now(),

    currentPrice: referencePrice,
    currentValue: null,
    unrealizedPnl: null,
    returnPercent: null,

    priceFresh: true,

    entryConfig: {
      stopLossPercent:
        config.stopLossPercent,

      takeProfitPercent:
        config.takeProfitPercent,

      maxHoldingMinutes:
        config.maxHoldingMinutes,
    },
  };

  state.cash -= budget;
  state.totalFees += fee;

  state.positions.push(position);

  state.tradeHistory.unshift({
    id: crypto.randomUUID(),
    positionId: position.id,

    side: "buy",

    mint: position.mint,
    symbol: position.symbol,

    quantity,
    price: entryPrice,
    amount: budget,
    fee,

    timestamp: position.openedAt,
    reason:
      token.tradeSignal.type === "STRONG_BUY"
        ? "signal_strong_buy"
        : "signal_buy",

    signalType: token.tradeSignal.type,

    signalReasons:
      token.tradeSignal.reasons ?? [],
  });

  saveState();

  console.log("");
  console.log("==========================================");
  console.log("SANAL ALIM");
  console.log("==========================================");
  console.log(`Token: ${position.symbol}`);
  console.log(`Mint: ${position.mint}`);
  console.log(`Butce: ${money(budget)}`);
  console.log(`Firsat: ${token.opportunityScore}`);
  console.log(`Kalite: ${token.dataQualityScore}`);
  console.log(`Komisyon: ${money(fee)}`);
  console.log(`Kalan bakiye: ${money(state.cash)}`);

  return true;
}

// ==========================================
// EXIT VALUE ESTIMATION
// ==========================================

function estimateExit(position, price) {
  if (!positive(price)) {
    return null;
  }

  const executionPrice =
    price *
    (1 - config.slippagePercent / 100);

  const gross =
    position.quantity * executionPrice;

  const fee =
    gross * config.feePercent / 100;

  const net =
    gross - fee;

  const pnl =
    net - position.cost;

  const returnPercent =
    pnl / position.cost * 100;

  if (
    !positive(executionPrice) ||
    !positive(net) ||
    !isNumber(pnl) ||
    !isNumber(returnPercent)
  ) {
    return null;
  }

  return {
    executionPrice,
    gross,
    fee,
    net,
    pnl,
    returnPercent,
  };
}

// ==========================================
// SIMULATED SELL
// ==========================================

function sell(position, price, reason) {
  const exit = estimateExit(
    position,
    price
  );

  if (!exit) return false;

  const closedAt = Date.now();

  const closed = {
    id: position.id,

    mint: position.mint,
    name: position.name,
    symbol: position.symbol,

    quantity: position.quantity,

    cost: position.cost,
    proceeds: exit.net,

    entryPrice: position.entryPrice,
    exitPrice: exit.executionPrice,

    entryFee: position.entryFee,
    exitFee: exit.fee,

    pnl: exit.pnl,
    returnPercent: exit.returnPercent,

    openedAt: position.openedAt,
    closedAt,

    holdingMinutes:
      (closedAt - position.openedAt) /
      60000,

    entrySignalType:
      position.entrySignalType ?? null,

    entrySignalSince:
      position.entrySignalSince ?? null,

    entrySignalReasons:
      position.entrySignalReasons ?? [],

    entryOpportunityScore:
      position.entryOpportunityScore,

    entryDataQualityScore:
      position.entryDataQualityScore,

    reason,
  };

  state.cash += exit.net;
  state.totalFees += exit.fee;

  state.positions =
    state.positions.filter(
      (item) => item.id !== position.id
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

    quantity: position.quantity,
    price: exit.executionPrice,
    amount: exit.net,
    fee: exit.fee,

    pnl: exit.pnl,

    timestamp: closedAt,
    reason,
  });

  saveState();

  console.log("");
  console.log("==========================================");
  console.log("SANAL SATIS");
  console.log("==========================================");
  console.log(`Token: ${position.symbol}`);
  console.log(`Sebep: ${reason}`);
  console.log(`Kar/Zarar: ${money(exit.pnl)}`);
  console.log(`Getiri: ${percent(exit.returnPercent)}`);
  console.log(`Bakiye: ${money(state.cash)}`);

  return true;
}

// ==========================================
// POSITION MANAGEMENT
// ==========================================

function markUnknown(position) {
  position.lastPriceAt = null;
  position.priceSource = null;
  position.priceFresh = false;
  position.currentPrice = null;
  position.currentValue = null;
  position.unrealizedPnl = null;
  position.returnPercent = null;
}

function managePositions(source) {
  for (const position of [...state.positions]) {
    const token =
      source?.tokenStats[position.mint];

    const price =
      getPositionPrice(position.mint);

    if (price === null) {
      markUnknown(position);
      continue;
    }

    const exit =
      estimateExit(position, price);

    if (!exit) {
      markUnknown(position);
      continue;
    }

    position.priceFresh = true;
    position.currentPrice = price;
    position.currentValue = exit.net;
    position.unrealizedPnl = exit.pnl;
    position.returnPercent = exit.returnPercent;
    position.lastPriceAt =
      getMarketRecord(position.mint)
        ?.marketUpdatedAt ?? null;

    position.priceSource = "dexscreener";

    const rules =
      position.entryConfig || config;

    const holdingMinutes =
      (Date.now() - position.openedAt) /
      60000;

    if (
      exit.returnPercent <=
      -rules.stopLossPercent
    ) {
      sell(position, price, "stop_loss");
      continue;
    }

    const signal = getFreshSignal(token, source);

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
    }

    if (
      exit.returnPercent >=
      rules.takeProfitPercent
    ) {
      sell(position, price, "take_profit");
      continue;
    }

    if (
      holdingMinutes >=
      rules.maxHoldingMinutes
    ) {
      sell(position, price, "time_exit");
    }
  }
}

// ==========================================
// PERFORMANCE METRICS
// ==========================================

function calculateMetrics() {
  const trades = state.closedTrades;

  const winners = trades.filter(
    (trade) => trade.pnl > 0
  );

  const losers = trades.filter(
    (trade) => trade.pnl < 0
  );

  const breakeven = trades.filter(
    (trade) => trade.pnl === 0
  );

  const realizedPnl = trades.reduce(
    (sum, trade) => sum + trade.pnl,
    0
  );

  const grossProfit = winners.reduce(
    (sum, trade) => sum + trade.pnl,
    0
  );

  const grossLoss = Math.abs(
    losers.reduce(
      (sum, trade) => sum + trade.pnl,
      0
    )
  );

  const unknownPositions =
    state.positions.filter(
      (position) =>
        position.priceFresh !== true ||
        !isNumber(position.currentValue)
    ).length;

  const knownPositionValue =
    state.positions.reduce(
      (sum, position) =>
        sum +
        (isNumber(position.currentValue)
          ? position.currentValue
          : 0),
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
          (sum, position) =>
            sum + position.unrealizedPnl,
          0
        );

  const totalPnl =
    equity === null
      ? null
      : equity - state.initialBalance;

  const totalReturnPercent =
    totalPnl === null
      ? null
      : totalPnl /
        state.initialBalance * 100;

  let currentDrawdownPercent = null;

  if (equity !== null) {
    state.peakEquity = Math.max(
      state.peakEquity,
      equity
    );

    currentDrawdownPercent =
      (
        (state.peakEquity - equity) /
        state.peakEquity
      ) * 100;

    state.maxDrawdownPercent =
      Math.max(
        state.maxDrawdownPercent,
        currentDrawdownPercent
      );
  }

  const bestTrade =
    trades.length > 0
      ? trades.reduce(
          (best, trade) =>
            trade.returnPercent >
            best.returnPercent
              ? trade
              : best
        )
      : null;

  const worstTrade =
    trades.length > 0
      ? trades.reduce(
          (worst, trade) =>
            trade.returnPercent <
            worst.returnPercent
              ? trade
              : worst
        )
      : null;

  const exitReasons = {};

  for (const trade of trades) {
    const reason =
      trade.reason || "unknown";

    exitReasons[reason] =
      (exitReasons[reason] || 0) + 1;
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
    totalReturnPercent,

    totalClosedTrades:
      trades.length,

    totalExecutions:
      state.tradeHistory.length,

    openPositions:
      state.positions.length,

    unknownPositions,

    winningTrades:
      winners.length,

    losingTrades:
      losers.length,

    breakevenTrades:
      breakeven.length,

    winRate:
      trades.length > 0
        ? winners.length /
          trades.length * 100
        : null,

    grossProfit,
    grossLoss,

    profitFactor:
      grossLoss > 0
        ? grossProfit / grossLoss
        : null,

    averageTradePnl:
      trades.length > 0
        ? realizedPnl / trades.length
        : null,

    averageReturnPercent:
      trades.length > 0
        ? trades.reduce(
            (sum, trade) =>
              sum + trade.returnPercent,
            0
          ) / trades.length
        : null,

    totalFees:
      state.totalFees,

    peakEquity:
      state.peakEquity,

    currentDrawdownPercent,

    maxDrawdownPercent:
      state.maxDrawdownPercent,

    bestTrade,
    worstTrade,

    exitReasons,

    valuationComplete:
      unknownPositions === 0,

    modelBacktested: false,
    executionVerifiedOnChain: false,
  };
}

// ==========================================
// EQUITY HISTORY
// ==========================================

function updateEquityHistory() {
  const now = Date.now();

  const last =
    state.equityHistory[
      state.equityHistory.length - 1
    ];

  if (
    last &&
    now - last.timestamp < 60000
  ) {
    return;
  }

  state.equityHistory.push({
    timestamp: now,

    equity: state.metrics.equity,

    cash: state.cash,

    realizedPnl:
      state.metrics.realizedPnl,

    totalPnl:
      state.metrics.totalPnl,

    drawdownPercent:
      state.metrics.currentDrawdownPercent,

    openPositions:
      state.positions.length,

    valuationComplete:
      state.metrics.valuationComplete,
  });

  // Son 30 günlük dakikalık kayıt kapasitesi.

  if (
    state.equityHistory.length > 43200
  ) {
    state.equityHistory =
      state.equityHistory.slice(-43200);
  }
}

function cleanupCooldowns() {
  const now = Date.now();

  const retention = Math.max(
    config.cooldownMinutes * 60000,
    86400000
  );

  for (
    const [mint, timestamp]
    of Object.entries(state.cooldowns)
  ) {
    if (
      !isNumber(timestamp) ||
      now - timestamp > retention
    ) {
      delete state.cooldowns[mint];
    }
  }
}

// ==========================================
// TERMINAL SUMMARY
// ==========================================

function printSummary(
  candidateCount,
  newTrades
) {
  const metrics = state.metrics;

  console.log("");
  console.log("==========================================");
  console.log(`STRATEGY ROUND ${round}`);
  console.log("==========================================");

  console.log(
    `Status: ${state.status}`
  );

  console.log(
    `Source: ${state.sourceStatus}`
  );

  console.log(
    `New entries enabled: ${config.enabled}`
  );

  console.log(
    `Candidates: ${candidateCount}`
  );

  console.log(
    `New buys: ${newTrades}`
  );

  console.log(
    `Cash: ${money(metrics.cash)}`
  );

  console.log(
    `Equity: ${money(metrics.equity)}`
  );

  console.log(
    `Realized PNL: ${money(metrics.realizedPnl)}`
  );

  console.log(
    `Unrealized PNL: ${money(metrics.unrealizedPnl)}`
  );

  console.log(
    `Total return: ${percent(metrics.totalReturnPercent)}`
  );

  console.log(
    `Open positions: ${metrics.openPositions}`
  );

  console.log(
    `Closed trades: ${metrics.totalClosedTrades}`
  );

  console.log(
    `Win rate: ${percent(metrics.winRate)}`
  );

  console.log(
    `Max drawdown: ${percent(metrics.maxDrawdownPercent)}`
  );

  console.log(
    `Unknown prices: ${metrics.unknownPositions}`
  );

  console.log(
    `Total fees: ${money(metrics.totalFees)}`
  );

  if (state.lastError) {
    console.log(
      `Warning: ${state.lastError}`
    );
  }
}

// ==========================================
// MAIN STRATEGY CYCLE
// ==========================================

async function runRound() {
  round++;

  let source = null;
  let candidateCount = 0;
  let newTrades = 0;

  state.lastError = null;

  try {
    config = loadConfig();
  } catch (error) {
    state.status = "config_error";
    state.lastError = error.message;

    for (const position of state.positions) {
      markUnknown(position);
    }

    state.metrics = calculateMetrics();

    saveState();

    printSummary(0, 0);

    return;
  }

  try {
    source = loadOpportunities();

    state.sourceStatus = "fresh";

    state.sourceUpdatedAt =
      source.updatedAt;
  } catch (error) {
    state.sourceStatus = "unavailable";
    state.sourceUpdatedAt = null;
    state.lastError = error.message;
  }

  // Acik pozisyonlar once degerlendirilir.
  // Fiyat yoksa sahte satis yapilmaz.

  loadMarketSnapshot();

  managePositions(source);

  if (!source) {
    state.status = "waiting_for_data";
  } else if (!config.enabled) {
    state.status = "entries_paused";
  } else if (
    source.sourceStatus
      ?.walletConfirmedConnected !== true
  ) {
    state.status = "waiting_for_wallet";
  } else {
    state.status = "running";

    const candidates =
      Object.values(source.tokenStats)
        .filter(
          (token) => canBuy(token, source)
        )
        .sort(
          (a, b) =>
            b.opportunityScore -
            a.opportunityScore
        );

    candidateCount = candidates.length;

    for (const token of candidates) {
      if (
        state.positions.length >=
        config.maxPositions
      ) {
        break;
      }

      if (buy(token, source)) {
        newTrades++;
      }
    }
  }

  // Yeni pozisyonlar dahil son degerleme.

  for (const position of state.positions) {
    const price =
      getPositionPrice(position.mint);

    const exit =
      price === null
        ? null
        : estimateExit(position, price);

    if (!exit) {
      markUnknown(position);
      continue;
    }

    position.priceFresh = true;
    position.currentPrice = price;
    position.currentValue = exit.net;
    position.unrealizedPnl = exit.pnl;
    position.returnPercent = exit.returnPercent;

    position.lastPriceAt =
      getMarketRecord(position.mint)
        ?.marketUpdatedAt ?? null;

    position.priceSource = "dexscreener";
  }

  cleanupCooldowns();

  state.metrics = calculateMetrics();

  state.round = round;

  state.candidateCount =
    candidateCount;

  state.newTrades =
    newTrades;

  updateEquityHistory();

  saveState();

  if (
    round === 1 ||
    round % 6 === 0 ||
    newTrades > 0
  ) {
    printSummary(
      candidateCount,
      newTrades
    );
  }
}

// ==========================================
// GRACEFUL SHUTDOWN
// ==========================================

function requestShutdown() {
  stopping = true;

  console.log("");
  console.log("Strategy engine stopping...");
}

process.on(
  "SIGINT",
  requestShutdown
);

process.on(
  "SIGTERM",
  requestShutdown
);

// ==========================================
// START
// ==========================================

async function main() {
  config = loadConfig();

  state = loadState();

  console.log("");
  console.log("==========================================");
  console.log("MEME RADAR PRO");
  console.log(`STRATEGY ENGINE V${VERSION}`);
  console.log("==========================================");

  console.log("Mode: PAPER TRADING");
  console.log("Real transactions: DISABLED");
  console.log("External RPC requests: NONE");

  console.log(
    `Initial balance: ${money(state.initialBalance)}`
  );

  console.log(
    `Cash: ${money(state.cash)}`
  );

  console.log(
    `Trade budget: ${money(config.tradeBudget)}`
  );

  console.log(
    `Max positions: ${config.maxPositions}`
  );

  console.log(
    `Minimum opportunity: ${config.minOpportunityScore}`
  );

  console.log(
    `Minimum quality: ${config.minDataQualityScore}`
  );

  console.log(
    `Stop loss: ${config.stopLossPercent}%`
  );

  console.log(
    `Take profit: ${config.takeProfitPercent}%`
  );

  console.log(
    `Existing positions: ${state.positions.length}`
  );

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
    markUnknown(position);
  }

  state.metrics = calculateMetrics();

  saveState();

  console.log(
    "Strategy state saved. Engine stopped."
  );
}

main().catch((error) => {
  console.error(
    "STRATEGY ENGINE ERROR:",
    error.message
  );

  process.exitCode = 1;
});
