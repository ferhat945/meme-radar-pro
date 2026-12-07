import fs from "node:fs/promises";
import path from "node:path";

// ==================================================
// MEME RADAR PRO
// EARLY OPPORTUNITY ENGINE V1.0.1
// ==================================================

const VERSION = "1.8.6";

const DATA_DIR = path.join(process.cwd(), "data");

const OUTPUT_FILE = path.join(
  DATA_DIR,
  "opportunities.json"
);

const HISTORY_FILE = path.join(
  DATA_DIR,
  "opportunity-history.json"
);

// ==================================================
// SETTINGS
// ==================================================

const REFRESH_INTERVAL = 1000;
const LIVE_PRICE_MAX_AGE_MS = 5000;

const HISTORY_RETENTION_MS = 30 * 60 * 1000;

const MAX_HISTORY_POINTS = 400;

const WALLET_STALE_MS = 5000;

const CURVE_STALE_MS = 120000;

const MARKET_STALE_MS = 120000;

const SECURITY_STALE_MS = 600000;

const MIN_OBSERVED_TRADES = 20;

const MIN_UNIQUE_BUYERS = 10;

// ==================================================
// EARLY OPPORTUNITY SETTINGS
// ==================================================

const EARLY_MIN_TRADES = 5;

const EARLY_MIN_BUYERS = 3;

const EARLY_MIN_NET_SOL = 0.5;

const EARLY_MIN_KNOWN_SOL_RATIO = 80;

const EARLY_MIN_BUY_RATIO = 55;

const MAX_TOP_CANDIDATES = 30;

const MAX_SECURITY_PRIORITY = 50;

const DATA_QUALITY_MAXIMUM = 70;

// ==================================================
// SCORE WEIGHTS
// ==================================================

const WEIGHTS = {
  solFlow: 25,
  curveMomentum: 20,
  buyerGrowth: 15,
  tradingPressure: 15,
  security: 15,
  whaleActivity: 10,
};

// ==================================================
// STATE
// ==================================================

let history = {};

let running = true;

let round = 0;

// ==================================================
// GENERAL HELPERS
// ==================================================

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

function numberOrNull(value) {
  return isNumber(value) ? value : null;
}

function nonNegativeNumber(value) {
  return isNumber(value) && value >= 0
    ? value
    : null;
}

function clamp(value, min = 0, max = 100) {
  return Math.min(max, Math.max(min, value));
}

function roundNumber(value, digits = 2) {
  if (!isNumber(value)) {
    return null;
  }

  const factor = 10 ** digits;

  return Math.round(value * factor) / factor;
}

function isFresh(timestamp, maxAge, now) {
  return (
    isNumber(timestamp) &&
    timestamp > 0 &&
    timestamp <= now + 1000 &&
    now - timestamp <= maxAge
  );
}

function safeObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  )
    ? value
    : {};
}

function normalize(value, target) {
  if (
    !isNumber(value) ||
    !isNumber(target) ||
    target <= 0
  ) {
    return 0;
  }

  return clamp(value / target, 0, 1);
}

function formatSol(value) {
  return isNumber(value)
    ? `${value.toFixed(4)} SOL`
    : "BELIRSIZ";
}

function safeText(value, fallback) {
  return typeof value === "string" &&
    value.trim().length > 0
    ? value.trim()
    : fallback;
}

function validMint(mint) {
  return (
    typeof mint === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)
  );
}

function validPercent(value) {
  return (
    isNumber(value) &&
    value >= 0 &&
    value <= 100
  );
}

function safeError(error) {
  return error instanceof Error
    ? error.message
    : String(error);
}

// ==================================================
// FILE SYSTEM
// ==================================================

async function readJson(filename, fallback) {
  try {
    const content = await fs.readFile(
      path.join(DATA_DIR, filename),
      "utf8"
    );

    return JSON.parse(content);
  } catch {
    return fallback;
  }
}

async function writeJson(filename, data) {
  const tempFile = `${filename}.tmp`;

  await fs.writeFile(
    tempFile,
    JSON.stringify(data),
    "utf8"
  );

  try {
    await fs.rename(tempFile, filename);
  } catch (error) {
    if (
      error.code !== "EPERM" &&
      error.code !== "EBUSY" &&
      error.code !== "EACCES"
    ) {
      throw error;
    }

    await sleep(200);

    await fs.rename(tempFile, filename);
  }
}

// ==================================================
// HISTORY MANAGEMENT
// ==================================================

function cleanupHistory(activeMints, now) {
  for (const mint of Object.keys(history)) {
    if (!activeMints.has(mint)) {
      delete history[mint];
      continue;
    }

    history[mint] = (
      Array.isArray(history[mint])
        ? history[mint]
        : []
    )
      .filter(
        (point) =>
          point &&
          isNumber(point.timestamp) &&
          point.timestamp <= now + 1000 &&
          point.timestamp >=
            now - HISTORY_RETENTION_MS
      )
      .slice(-MAX_HISTORY_POINTS);
  }
}

function addHistoryPoint(mint, point) {
  if (!Array.isArray(history[mint])) {
    history[mint] = [];
  }

  const points = history[mint];

  const last = points.at(-1);

  if (
    last &&
    last.walletUpdatedAt ===
      point.walletUpdatedAt &&
    last.curveUpdatedAt ===
      point.curveUpdatedAt &&
    last.marketUpdatedAt ===
      point.marketUpdatedAt
  ) {
    return;
  }

  points.push(point);

  if (points.length > MAX_HISTORY_POINTS) {
    points.splice(
      0,
      points.length - MAX_HISTORY_POINTS
    );
  }
}

function findHistoricalPoint(
  mint,
  field,
  sourceTimestampField,
  targetTimestamp,
  toleranceMs,
  currentTimestamp
) {
  if (
    !isNumber(targetTimestamp) ||
    !isNumber(currentTimestamp)
  ) {
    return null;
  }

  const points = history[mint] ?? [];

  let best = null;

  let bestDistance = Infinity;

  for (const point of points) {
    if (
      !isNumber(point[field]) ||
      !isNumber(point[sourceTimestampField])
    ) {
      continue;
    }

    const sourceTimestamp =
      point[sourceTimestampField];

    if (sourceTimestamp >= currentTimestamp) {
      continue;
    }

    const distance = Math.abs(
      sourceTimestamp - targetTimestamp
    );

    if (
      distance <= toleranceMs &&
      distance < bestDistance
    ) {
      best = point;

      bestDistance = distance;
    }
  }

  return best;
}

// ==================================================
// SOL FLOW ANALYSIS
// MAX 25 POINTS
// ==================================================

function analyzeSolFlow(stats) {
  const result = {
    available: false,
    score: 0,
    netSol: null,
    buySol: null,
    sellSol: null,
    flowRatio: null,
    knownSolRatio: null,
    observedTrades: null,
    knownSolTrades: null,
    unknownQuoteTrades: null,
    nonSolTrades: null,
    partial: true,
  };

  if (!stats) {
    return result;
  }

  const buySol = nonNegativeNumber(
    stats.buySol
  );

  const sellSol = nonNegativeNumber(
    stats.sellSol
  );

  const observedTrades = nonNegativeNumber(
    stats.observedTrades
  );

  const knownSolTrades = nonNegativeNumber(
    stats.knownSolTrades
  );

  if (
    buySol === null ||
    sellSol === null ||
    observedTrades === null ||
    knownSolTrades === null ||
    observedTrades <= 0 ||
    knownSolTrades <= 0 ||
    knownSolTrades > observedTrades
  ) {
    return result;
  }

  const totalFlow = buySol + sellSol;

  const netSol = buySol - sellSol;

  const knownSolRatio = clamp(
    knownSolTrades / observedTrades,
    0,
    1
  );

  const flowRatio =
    totalFlow > 0
      ? netSol / totalFlow
      : 0;

  const volumeScore =
    normalize(netSol, 30) * 15;

  const balanceScore =
    normalize(flowRatio, 0.6) * 10;

  const sampleFactor = normalize(
    observedTrades,
    MIN_OBSERVED_TRADES
  );

  const score =
    (volumeScore + balanceScore) *
    knownSolRatio *
    sampleFactor;

  return {
    available: true,

    score: roundNumber(
      clamp(score, 0, WEIGHTS.solFlow)
    ),

    netSol: roundNumber(netSol, 6),

    buySol,

    sellSol,

    flowRatio: roundNumber(
      flowRatio * 100
    ),

    knownSolRatio: roundNumber(
      knownSolRatio * 100
    ),

    observedTrades,

    knownSolTrades,

    unknownQuoteTrades: nonNegativeNumber(
      stats.unknownQuoteTrades
    ),

    nonSolTrades: nonNegativeNumber(
      stats.nonSolTrades
    ),

    partial: true,
  };
}

// ==================================================
// BONDING CURVE MOMENTUM
// MAX 20 POINTS
// ==================================================

function analyzeCurveMomentum(
  mint,
  curve,
  now
) {
  const result = {
    available: false,
    score: 0,
    progress: null,
    progressChange1m: null,
    progressChange5m: null,
    velocityPerMinute: null,
    acceleration: null,
    observationSeconds: null,
  };

  if (
    curve.curveStatus !== "active" ||
    curve.curveIsSolPair !== true ||
    !isFresh(
      curve.curveUpdatedAt,
      CURVE_STALE_MS,
      now
    ) ||
    !validPercent(curve.curveProgress)
  ) {
    return result;
  }

  const progress = curve.curveProgress;

  const currentTimestamp =
    curve.curveUpdatedAt;

  result.progress = progress;

  const previous1m = findHistoricalPoint(
    mint,
    "curveProgress",
    "curveUpdatedAt",
    currentTimestamp - 60000,
    30000,
    currentTimestamp
  );

  const previous5m = findHistoricalPoint(
    mint,
    "curveProgress",
    "curveUpdatedAt",
    currentTimestamp - 300000,
    60000,
    currentTimestamp
  );

  if (!previous1m) {
    return result;
  }

  const elapsed1m =
    (
      currentTimestamp -
      previous1m.curveUpdatedAt
    ) / 60000;

  if (elapsed1m < 0.5) {
    return result;
  }

  const change1m =
    progress - previous1m.curveProgress;

  const velocity1m =
    change1m / elapsed1m;

  let change5m = null;

  let acceleration = null;

  let accelerationScore = 0;

  if (previous5m) {
    const elapsed5m =
      (
        currentTimestamp -
        previous5m.curveUpdatedAt
      ) / 60000;

    if (elapsed5m >= 4) {
      change5m =
        progress - previous5m.curveProgress;

      const velocity5m =
        change5m / elapsed5m;

      acceleration =
        velocity1m - velocity5m;

      accelerationScore =
        normalize(acceleration, 3) * 5;
    }
  }

  const velocityScore =
    normalize(velocity1m, 8) * 15;

  return {
    available: true,

    score: roundNumber(
      clamp(
        velocityScore + accelerationScore,
        0,
        WEIGHTS.curveMomentum
      )
    ),

    progress,

    progressChange1m:
      roundNumber(change1m),

    progressChange5m:
      roundNumber(change5m),

    velocityPerMinute:
      roundNumber(velocity1m),

    acceleration:
      roundNumber(acceleration),

    observationSeconds:
      roundNumber(elapsed1m * 60),
  };
}

// ==================================================
// BUYER GROWTH
// MAX 15 POINTS
// ==================================================

function analyzeBuyerGrowth(
  mint,
  stats1m,
  stats5m,
  walletUpdatedAt
) {
  const result = {
    available: false,
    score: 0,
    uniqueBuyers1m: null,
    uniqueBuyers5m: null,
    previousBuyers1m: null,
    buyerGrowthPercent: null,
    buyerIncrease: null,
  };

  if (
    !stats1m ||
    !stats5m ||
    !isNumber(walletUpdatedAt)
  ) {
    return result;
  }

  const buyers1m = nonNegativeNumber(
    stats1m.uniqueBuyers
  );

  const buyers5m = nonNegativeNumber(
    stats5m.uniqueBuyers
  );

  if (
    buyers1m === null ||
    buyers5m === null ||
    buyers1m > buyers5m
  ) {
    return result;
  }

  const previous = findHistoricalPoint(
    mint,
    "uniqueBuyers1m",
    "walletUpdatedAt",
    walletUpdatedAt - 60000,
    15000,
    walletUpdatedAt
  );

  const activityScore =
    normalize(buyers1m, 30) * 7;

  const participationScore =
    normalize(buyers5m, 100) * 3;

  let growthPercent = null;

  let growthScore = 0;

  let buyerIncrease = null;

  if (previous) {
    const oldBuyers =
      previous.uniqueBuyers1m;

    buyerIncrease =
      buyers1m - oldBuyers;

    if (oldBuyers > 0) {
      growthPercent =
        (buyerIncrease / oldBuyers) * 100;
    }

    growthScore =
      normalize(buyerIncrease, 20) * 5;
  }

  const sampleFactor = normalize(
    buyers5m,
    MIN_UNIQUE_BUYERS
  );

  return {
    available: true,

    score: roundNumber(
      clamp(
        (
          activityScore +
          participationScore +
          growthScore
        ) * sampleFactor,
        0,
        WEIGHTS.buyerGrowth
      )
    ),

    uniqueBuyers1m: buyers1m,

    uniqueBuyers5m: buyers5m,

    previousBuyers1m:
      previous?.uniqueBuyers1m ?? null,

    buyerGrowthPercent:
      roundNumber(growthPercent),

    buyerIncrease,
  };
}

// ==================================================
// TRADING PRESSURE
// MAX 15 POINTS
// ==================================================

function analyzeTradingPressure(
  stats1m,
  stats5m
) {
  const result = {
    available: false,
    score: 0,
    buyRatio1m: null,
    buyRatio5m: null,
    trades1m: null,
    trades5m: null,
    tradeAcceleration: null,
  };

  if (!stats1m || !stats5m) {
    return result;
  }

  const buys1m = nonNegativeNumber(
    stats1m.buys
  );

  const sells1m = nonNegativeNumber(
    stats1m.sells
  );

  const buys5m = nonNegativeNumber(
    stats5m.buys
  );

  const sells5m = nonNegativeNumber(
    stats5m.sells
  );

  if (
    buys1m === null ||
    sells1m === null ||
    buys5m === null ||
    sells5m === null
  ) {
    return result;
  }

  const trades1m = buys1m + sells1m;

  const trades5m = buys5m + sells5m;

  if (
    trades5m <= 0 ||
    trades1m > trades5m
  ) {
    return result;
  }

  const buyRatio1m =
    trades1m > 0
      ? buys1m / trades1m
      : null;

  const buyRatio5m =
    buys5m / trades5m;

  const previousFourMinutes =
    Math.max(0, trades5m - trades1m);

  const previousRate =
    previousFourMinutes / 4;

  const acceleration =
    previousRate > 0
      ? trades1m / previousRate
      : null;

  const pressureScore =
    normalize(
      buyRatio5m - 0.5,
      0.3
    ) * 8;

  const activityScore =
    normalize(trades1m, 40) * 4;

  const accelerationScore =
    acceleration !== null
      ? normalize(
          acceleration - 1,
          2
        ) * 3
      : 0;

  const sampleFactor = normalize(
    trades5m,
    MIN_OBSERVED_TRADES
  );

  return {
    available: true,

    score: roundNumber(
      clamp(
        (
          pressureScore +
          activityScore +
          accelerationScore
        ) * sampleFactor,
        0,
        WEIGHTS.tradingPressure
      )
    ),

    buyRatio1m:
      buyRatio1m === null
        ? null
        : roundNumber(buyRatio1m * 100),

    buyRatio5m:
      roundNumber(buyRatio5m * 100),

    trades1m,

    trades5m,

    tradeAcceleration:
      roundNumber(acceleration),
  };
}

// ==================================================
// SECURITY ANALYSIS
// MAX 15 POINTS
// ==================================================

function analyzeSecurity(
  security,
  now
) {
  const result = {
    available: false,
    score: 0,
    riskScore: null,
    riskLevel: "unknown",
    blocked: false,
    blockReasons: [],
    warnings: [],
    checksKnown: false,
    creatorPercent: null,
    mintAuthorityActive: null,
    freezeAuthorityActive: null,
    holderAnalysisPartial: true,
  };

  const fresh =
    security.securityStatus === "analyzed" &&
    isFresh(
      security.securityUpdatedAt,
      SECURITY_STALE_MS,
      now
    );

  // Preserve previously observed authority risks
  // even if the security snapshot is stale.

  if (security.mintAuthorityActive === true) {
    result.blockReasons.push(
      "Mint Authority acik olarak gozlemlendi."
    );
  }

  if (security.freezeAuthorityActive === true) {
    result.blockReasons.push(
      "Freeze Authority acik olarak gozlemlendi."
    );
  }

  const extensionNames = Array.isArray(
    security.extensionNames
  )
    ? security.extensionNames
    : [];

  const dangerousExtensions = [
    "permanentDelegate",
    "nonTransferable",
    "transferHook",
    "pausableConfig",
  ];

  for (const extension of dangerousExtensions) {
    if (extensionNames.includes(extension)) {
      result.blockReasons.push(
        `Riskli token extension: ${extension}`
      );
    }
  }

  result.blocked =
    result.blockReasons.length > 0;

  if (!fresh) {
    result.warnings.push(
      "Guncel guvenlik analizi yok."
    );

    return result;
  }

  result.available = true;

  result.riskScore = validPercent(
    security.riskScore
  )
    ? security.riskScore
    : null;

  result.riskLevel = safeText(
    security.riskLevel,
    "unknown"
  );

  result.creatorPercent = validPercent(
    security.creatorPercent
  )
    ? security.creatorPercent
    : null;

  result.mintAuthorityActive =
    typeof security.mintAuthorityActive ===
      "boolean"
      ? security.mintAuthorityActive
      : null;

  result.freezeAuthorityActive =
    typeof security.freezeAuthorityActive ===
      "boolean"
      ? security.freezeAuthorityActive
      : null;

  let score = 0;

  // MINT AUTHORITY

  if (
    result.mintAuthorityActive === false
  ) {
    score += 4;
  }

  // FREEZE AUTHORITY

  if (
    result.freezeAuthorityActive === false
  ) {
    score += 4;
  }

  // CREATOR HOLDINGS

  if (result.creatorPercent !== null) {
    const creatorPercent =
      result.creatorPercent;

    if (creatorPercent >= 20) {
      result.blockReasons.push(
        "Creator payi %20 veya uzeri."
      );
    } else if (creatorPercent >= 10) {
      result.warnings.push(
        "Creator payi yuksek."
      );
    } else if (creatorPercent < 5) {
      score += 3;
    } else {
      score += 1;
    }
  } else {
    result.warnings.push(
      "Creator bakiyesi belirsiz."
    );
  }

  // RISK LEVEL

  if (
    result.riskLevel === "high" ||
    result.riskLevel === "critical"
  ) {
    result.blockReasons.push(
      "Guvenlik risk seviyesi yuksek."
    );
  }

  if (result.riskScore !== null) {
    score +=
      clamp(
        1 - result.riskScore / 100,
        0,
        1
      ) * 2;
  }

  // TOKEN EXTENSIONS

  if (
    security.tokenExtensionsKnown === true &&
    !extensionNames.some((extension) =>
      dangerousExtensions.includes(extension)
    )
  ) {
    score += 2;
  }

  // HOLDER CONCENTRATION

  if (
    validPercent(
      security.top1HolderPercent
    ) &&
    security.top1HolderPercent >= 40
  ) {
    result.warnings.push(
      "Orneklenen en buyuk holder payi yuksek."
    );
  }

  if (
    validPercent(
      security.top10HolderPercent
    ) &&
    security.top10HolderPercent >= 60
  ) {
    result.warnings.push(
      "Orneklenen holder yogunlasmasi yuksek."
    );
  }

  result.warnings.push(
    "Holder analizi kismi olabilir."
  );

  result.checksKnown =
    result.mintAuthorityActive === false &&
    result.freezeAuthorityActive === false &&
    security.tokenExtensionsKnown === true &&
    result.creatorPercent !== null &&
    result.riskScore !== null &&
    [
      "low",
      "medium",
      "high",
      "critical",
    ].includes(result.riskLevel);

  result.blocked =
    result.blockReasons.length > 0;

  result.score = result.blocked
    ? 0
    : roundNumber(
        clamp(
          score,
          0,
          WEIGHTS.security
        )
      );

  return result;
}

// ==================================================
// WHALE ACTIVITY
// MAX 10 POINTS
// ==================================================

function analyzeWhaleActivity(stats) {
  const result = {
    available: false,
    score: 0,
    whaleBuys: null,
    whaleSells: null,
    creatorBuys: null,
    creatorSells: null,
    creatorUnknownTrades: null,
    creatorSellPenalty: 0,
  };

  if (!stats) {
    return result;
  }

  const whaleBuys = nonNegativeNumber(
    stats.whaleBuys
  );

  const whaleSells = nonNegativeNumber(
    stats.whaleSells
  );

  if (
    whaleBuys === null ||
    whaleSells === null
  ) {
    return result;
  }

  const netWhaleTrades =
    whaleBuys - whaleSells;

  const knownRatio =
    isNumber(stats.knownSolTrades) &&
    isNumber(stats.observedTrades) &&
    stats.observedTrades > 0
      ? clamp(
          stats.knownSolTrades /
            stats.observedTrades,
          0,
          1
        )
      : 0;

  const whaleScore =
    normalize(netWhaleTrades, 4) * 10;

  const creatorSells = nonNegativeNumber(
    stats.creatorSells
  );

  const creatorSellPenalty =
    creatorSells === null
      ? 0
      : Math.min(
          15,
          creatorSells * 3
        );

  return {
    available: true,

    score: roundNumber(
      clamp(
        whaleScore * knownRatio,
        0,
        WEIGHTS.whaleActivity
      )
    ),

    whaleBuys,

    whaleSells,

    creatorBuys: nonNegativeNumber(
      stats.creatorBuys
    ),

    creatorSells,

    creatorUnknownTrades: nonNegativeNumber(
      stats.creatorUnknownTrades
    ),

    creatorSellPenalty,
  };
}

// ==================================================
// DATA QUALITY
// ==================================================

function calculateDataQuality({
  walletFresh,
  curveFresh,
  marketFresh,
  securityFresh,
  flow,
  curveMomentum,
  buyers,
  securityAnalysis,
  coverage,
}) {
  let score = 0;

  if (walletFresh) {
    score += 20;
  }

  if (curveFresh) {
    score += 15;
  }

  if (marketFresh) {
    score += 10;
  }

  if (securityFresh) {
    score += 10;
  }

  if (securityAnalysis.checksKnown) {
    score += 10;
  }

  if (isNumber(flow.knownSolRatio)) {
    score +=
      (flow.knownSolRatio / 100) * 15;
  }

  if (curveMomentum.available) {
    score += 10;
  }

  if (buyers.previousBuyers1m !== null) {
    score += 10;
  }

  if (coverage?.connectionGapDetected === true) {
    score -= 10;
  }

  return roundNumber(
    clamp(
      score,
      0,
      DATA_QUALITY_MAXIMUM
    )
  );
}

// ==================================================
// OPPORTUNITY LEVEL
// ==================================================

function getOpportunityLevel(
  score,
  quality,
  blocked,
  eligible,
  earlyEligible
) {
  if (blocked) {
    return "blocked";
  }

  if (!eligible) {
    return earlyEligible
      ? "early"
      : "insufficient_data";
  }

  if (quality < 40) {
    return "insufficient_data";
  }

  if (score >= 75) {
    return "very_high";
  }

  if (score >= 60) {
    return "high";
  }

  if (score >= 45) {
    return "medium";
  }

  if (score >= 25) {
    return "low";
  }

  return "very_low";
}

// ==================================================
// TOKEN ANALYSIS
// ==================================================

function analyzeToken({
  token,
  market,
  curve,
  security,
  wallet,
  walletEngine,
  now,
}) {
  const mint = token.mint;

  // ==================================================
  // SOURCE FRESHNESS
  // ==================================================

  const walletFresh =
    walletEngine.confirmedConnected === true &&
    isFresh(
      walletEngine.updatedAt,
      WALLET_STALE_MS,
      now
    ) &&
    wallet.walletStatus === "observed" &&
    isFresh(
      wallet.walletUpdatedAt,
      WALLET_STALE_MS,
      now
    );

  const rawLivePrice = wallet.livePrice;

  const liveSnapshotAgeMs =
    isNumber(walletEngine.updatedAt)
      ? Math.max(0, now - walletEngine.updatedAt)
      : Infinity;

  const livePriceAgeMs =
    isNumber(rawLivePrice?.ageMs) &&
    rawLivePrice.ageMs >= 0
      ? rawLivePrice.ageMs + liveSnapshotAgeMs
      : Infinity;

  const livePriceCoverageGap =
    wallet.walletStats5m?.coverage
      ?.connectionGapDetected === true ||
    walletEngine.coverage
      ?.connectionGapDetected === true;

  const livePriceFresh =
    walletFresh &&
    walletEngine.confirmedConnected === true &&
    rawLivePrice?.commitment === "confirmed" &&
    isNumber(rawLivePrice?.priceSol) &&
    rawLivePrice.priceSol > 0 &&
    isNumber(rawLivePrice?.eventTimestamp) &&
    now >= rawLivePrice.eventTimestamp &&
    now - rawLivePrice.eventTimestamp <= LIVE_PRICE_MAX_AGE_MS &&
    livePriceAgeMs <= LIVE_PRICE_MAX_AGE_MS;

  const livePrice = livePriceFresh
    ? {
        ...rawLivePrice,
        priceSol: rawLivePrice.priceSol,
        ageMs: livePriceAgeMs,
        fresh: true,
        source: "wallet_reserve",
        coverageGapDetected: livePriceCoverageGap,
        independentlyVerified: false,
        executablePriceVerified: false
      }
    : null;

  const curveFresh =
    (
      curve.curveStatus === "active" ||
      curve.curveStatus === "completed"
    ) &&
    isFresh(
      curve.curveUpdatedAt,
      CURVE_STALE_MS,
      now
    );

  const marketFresh =
    market.marketStatus === "indexed" &&
    isFresh(
      market.marketUpdatedAt,
      MARKET_STALE_MS,
      now
    );

  const securityFresh =
    security.securityStatus === "analyzed" &&
    isFresh(
      security.securityUpdatedAt,
      SECURITY_STALE_MS,
      now
    );

  const stats1m = walletFresh
    ? wallet.walletStats1m ?? null
    : null;

  const stats5m = walletFresh
    ? wallet.walletStats5m ?? null
    : null;

  const stats15m = walletFresh
    ? wallet.walletStats15m ?? null
    : null;

  // ==================================================
  // HISTORICAL SNAPSHOT
  // ==================================================

  if (
    walletFresh ||
    curveFresh ||
    marketFresh
  ) {
    addHistoryPoint(mint, {
      timestamp: now,

      walletUpdatedAt: walletFresh
        ? wallet.walletUpdatedAt
        : null,

      curveUpdatedAt: curveFresh
        ? curve.curveUpdatedAt
        : null,

      marketUpdatedAt: marketFresh
        ? market.marketUpdatedAt
        : null,

      curveProgress:
        curveFresh &&
        curve.curveStatus === "active" &&
        curve.curveIsSolPair === true &&
        validPercent(curve.curveProgress)
          ? curve.curveProgress
          : null,

      uniqueBuyers1m: nonNegativeNumber(
        stats1m?.uniqueBuyers
      ),

      netSol1m: numberOrNull(
        stats1m?.netSol
      ),

      netSol5m: numberOrNull(
        stats5m?.netSol
      ),

      price: marketFresh
        ? nonNegativeNumber(market.price)
        : null,

      marketCap: marketFresh
        ? nonNegativeNumber(market.marketCap)
        : null,
    });
  }

  // ==================================================
  // INDIVIDUAL ANALYSES
  // ==================================================

  const flow = analyzeSolFlow(stats5m);

  const curveMomentum = analyzeCurveMomentum(
    mint,
    curve,
    now
  );

  const buyers = analyzeBuyerGrowth(
    mint,
    stats1m,
    stats5m,
    wallet.walletUpdatedAt
  );

  const pressure = analyzeTradingPressure(
    stats1m,
    stats5m
  );

  const securityAnalysis = analyzeSecurity(
    security,
    now
  );

  const whales = analyzeWhaleActivity(
    stats5m
  );

  // ==================================================
  // SCORE BREAKDOWN
  // ==================================================

  const scoreBreakdown = {
    solFlow: flow.score,

    curveMomentum:
      curveMomentum.score,

    buyerGrowth:
      buyers.score,

    tradingPressure:
      pressure.score,

    security:
      securityAnalysis.score,

    whaleActivity:
      whales.score,
  };

  const rawScore = Object.values(
    scoreBreakdown
  ).reduce(
    (total, value) => total + value,
    0
  );

  // ==================================================
  // PENALTIES
  // ==================================================

  const penalties = [];

  let totalPenalty = 0;

  if (whales.creatorSellPenalty > 0) {
    totalPenalty +=
      whales.creatorSellPenalty;

    penalties.push({
      reason: "Observed creator sells",

      points:
        whales.creatorSellPenalty,
    });
  }

  const opportunityScore = roundNumber(
    clamp(
      rawScore - totalPenalty,
      0,
      100
    )
  );

  // ==================================================
  // INDEPENDENT MOMENTUM SCORE
  // ==================================================

  const rawMomentumScore =
    flow.score +
    curveMomentum.score +
    buyers.score +
    pressure.score +
    whales.score;

  const momentumScore = roundNumber(
    clamp(
      (
        Math.max(
          0,
          rawMomentumScore - totalPenalty
        ) / 85
      ) * 100,
      0,
      100
    )
  );

  // ==================================================
  // DATA QUALITY
  // ==================================================

  const coverage =
    stats5m?.coverage ??
    walletEngine.coverage ??
    null;

  const dataQualityScore =
    calculateDataQuality({
      walletFresh,
      curveFresh,
      marketFresh,
      securityFresh,
      flow,
      curveMomentum,
      buyers,
      securityAnalysis,
      coverage,
    });

  // ==================================================
  // QUALIFIED CANDIDATE CHECKS
  // ==================================================

  const enoughTrades =
    isNumber(stats5m?.observedTrades) &&
    stats5m.observedTrades >=
      MIN_OBSERVED_TRADES;

  const enoughBuyers =
    isNumber(stats5m?.uniqueBuyers) &&
    stats5m.uniqueBuyers >=
      MIN_UNIQUE_BUYERS;

  const enoughKnownSol =
    isNumber(flow.knownSolRatio) &&
    flow.knownSolRatio >= 80;

  const securityChecksKnown =
    securityAnalysis.checksKnown;

  const activeSolCurve =
    curveFresh &&
    curve.curveStatus === "active" &&
    curve.curveIsSolPair === true;

  const eligible =
    walletFresh &&
    activeSolCurve &&
    securityFresh &&
    securityChecksKnown &&
    enoughTrades &&
    enoughBuyers &&
    enoughKnownSol &&
    flow.available &&
    flow.netSol > 0 &&
    dataQualityScore >= 40 &&
    !securityAnalysis.blocked;

  // ==================================================
  // EARLY OPPORTUNITY DETECTION
  // ==================================================

  const earlyEnoughTrades =
    isNumber(stats5m?.observedTrades) &&
    stats5m.observedTrades >=
      EARLY_MIN_TRADES;

  const earlyEnoughBuyers =
    isNumber(stats5m?.uniqueBuyers) &&
    stats5m.uniqueBuyers >=
      EARLY_MIN_BUYERS;

  const earlyEnoughNetSol =
    isNumber(flow.netSol) &&
    flow.netSol >= EARLY_MIN_NET_SOL;

  const earlyEnoughKnownSol =
    isNumber(flow.knownSolRatio) &&
    flow.knownSolRatio >=
      EARLY_MIN_KNOWN_SOL_RATIO;

  const earlyEnoughBuyRatio =
    isNumber(pressure.buyRatio5m) &&
    pressure.buyRatio5m >=
      EARLY_MIN_BUY_RATIO;

  const earlyCurveEvidence =
    activeSolCurve ||
    (
      livePriceFresh &&
      !livePriceCoverageGap &&
      curve.curveStatus === "active" &&
      curve.curveIsSolPair === true
    );

  const earlyEligible =
    !eligible &&
    !securityAnalysis.blocked &&
    walletFresh &&
    earlyCurveEvidence &&
    earlyEnoughTrades &&
    earlyEnoughBuyers &&
    earlyEnoughNetSol &&
    earlyEnoughKnownSol &&
    earlyEnoughBuyRatio;

  // ==================================================
  // CATEGORY
  // ==================================================

  const opportunityCategory =
    securityAnalysis.blocked
      ? "blocked"
      : eligible
        ? "qualified"
        : earlyEligible
          ? "early"
          : "watching";

  const opportunityLevel =
    getOpportunityLevel(
      opportunityScore,
      dataQualityScore,
      securityAnalysis.blocked,
      eligible,
      earlyEligible
    );

  // ==================================================
  // DYNAMIC SECURITY PRIORITY
  // ==================================================

  const requiresSecurityReview =
    !securityAnalysis.blocked &&
    earlyEligible &&
    (
      !securityFresh ||
      !securityChecksKnown
    );

  const securityPriorityScore =
    securityAnalysis.blocked
      ? 0
      : roundNumber(
          clamp(
            momentumScore * 0.6 +
            normalize(flow.netSol, 20) * 25 +
            normalize(
              stats5m?.uniqueBuyers,
              50
            ) * 15,
            0,
            100
          )
        );

  // ==================================================
  // POSITIVE SIGNALS
  // ==================================================

  const positiveSignals = [];

  if (
    isNumber(flow.netSol) &&
    flow.netSol >= 10
  ) {
    positiveSignals.push(
      "Pozitif net SOL akisi."
    );
  }

  if (
    isNumber(pressure.buyRatio5m) &&
    pressure.buyRatio5m >= 65
  ) {
    positiveSignals.push(
      "Yuksek gozlemlenen alim orani."
    );
  }

  if (
    isNumber(
      curveMomentum.velocityPerMinute
    ) &&
    curveMomentum.velocityPerMinute >= 3
  ) {
    positiveSignals.push(
      "Bonding Curve hizli ilerliyor."
    );
  }

  if (
    isNumber(buyers.uniqueBuyers5m) &&
    buyers.uniqueBuyers5m >= 50
  ) {
    positiveSignals.push(
      "Yuksek benzersiz alici sayisi."
    );
  }

  if (
    isNumber(buyers.buyerGrowthPercent) &&
    buyers.buyerGrowthPercent >= 50
  ) {
    positiveSignals.push(
      "Alici sayisi hizli artiyor."
    );
  }

  if (
    isNumber(whales.whaleBuys) &&
    isNumber(whales.whaleSells) &&
    whales.whaleBuys > whales.whaleSells
  ) {
    positiveSignals.push(
      "Buyuk alim sayisi daha fazla."
    );
  }

  if (earlyEligible) {
    positiveSignals.push(
      "Erken arastirma kriterleri saglandi."
    );
  }

  // ==================================================
  // WARNINGS
  // ==================================================

  const warnings = [
    ...securityAnalysis.warnings,
  ];

  if (!walletFresh) {
    warnings.push(
      "Cuzdan verisi eksik veya eski."
    );
  }

  if (!curveFresh) {
    warnings.push(
      "Curve verisi eksik veya eski."
    );
  }

  if (!marketFresh) {
    warnings.push(
      "Market verisi eksik veya eski."
    );
  }

  if (!securityFresh) {
    warnings.push(
      "Guvenlik analizi eksik veya eski."
    );
  }

  if (!enoughTrades) {
    warnings.push(
      "Islem orneklemi yetersiz."
    );
  }

  if (!enoughBuyers) {
    warnings.push(
      "Alici orneklemi yetersiz."
    );
  }

  if (!enoughKnownSol) {
    warnings.push(
      "SOL siniflandirma kapsami yetersiz."
    );
  }

  if (!curveMomentum.available) {
    warnings.push(
      "Curve gecmis verisi yetersiz."
    );
  }

  if (!securityChecksKnown) {
    warnings.push(
      "Bazi guvenlik kontrolleri belirsiz."
    );
  }

  if (
    isNumber(whales.creatorSells) &&
    whales.creatorSells > 0
  ) {
    warnings.push(
      "Creator satisi gozlemlendi."
    );
  }

  if (
    isNumber(whales.creatorUnknownTrades) &&
    whales.creatorUnknownTrades > 0
  ) {
    warnings.push(
      "Bazi islemlerde creator kimligi belirsiz."
    );
  }

  if (
    curve.curveStatus === "completed"
  ) {
    warnings.push(
      "Curve tamamlanmis. Model aktif curve icindir."
    );
  }

  if (
    curveFresh &&
    curve.curveIsSolPair !== true
  ) {
    warnings.push(
      "Curve SOL cifti degil veya quote belirsiz."
    );
  }

  if (
    coverage?.connectionGapDetected === true
  ) {
    warnings.push(
      "Islem gozleminde baglanti kesintisi var."
    );
  }

  if (earlyEligible) {
    warnings.push(
      "Erken aday, tam guvenlik onayi anlamina gelmez."
    );
  }

  if (earlyEligible && !activeSolCurve) {
    warnings.push(
      "Canli rezerv fiyati var; curve durumu yeniden dogrulanmali."
    );
  }

  if (requiresSecurityReview) {
    warnings.push(
      "Oncelikli guvenlik incelemesi gerekiyor."
    );
  }

  warnings.push(
    "Islem kapsami kismi, event decoder dogrulanmadi."
  );

  // ==================================================
  // ELIGIBILITY DIAGNOSTICS
  // ==================================================

  const eligibilityChecks = {
    walletFresh,
    curveFresh,
    marketFresh,
    securityFresh,
    activeSolCurve,
    enoughTrades,
    enoughBuyers,
    enoughKnownSol,
    securityChecksKnown,

    positiveNetSol:
      isNumber(flow.netSol) &&
      flow.netSol > 0,

    securityBlocked:
      securityAnalysis.blocked,

    earlyEnoughTrades,
    earlyEnoughBuyers,
    earlyEnoughNetSol,
    earlyEnoughKnownSol,
    earlyEnoughBuyRatio,
  };

  // ==================================================
  // TOKEN RESULT
  // ==================================================

  return {
    mint,

    name: safeText(
      token.name,
      "Unknown"
    ),

    symbol: safeText(
      token.symbol,
      "UNKNOWN"
    ),

    opportunityVersion: VERSION,

    livePrice,
    livePriceFresh,
    livePriceCoverageGap,

    livePriceSol:
      livePrice?.priceSol ?? null,

    livePriceAgeMs:
      livePrice?.ageMs ?? null,

    livePriceSource:
      livePrice?.source ?? null,

    opportunityCategory,

    opportunityScore,

    opportunityRawScore:
      roundNumber(rawScore),

    opportunityLevel,

    opportunityEligible:
      eligible,

    earlyEligible,

    momentumScore,

    momentumRawScore:
      roundNumber(rawMomentumScore),

    securityPriorityScore,

    securityScore:
      securityAnalysis.score,

    securityScoreMaximum: 15,

    requiresSecurityReview,

    earlyOpportunityProvisional: true,

    opportunityBlocked:
      securityAnalysis.blocked,

    opportunityBlockReasons:
      securityAnalysis.blockReasons,

    opportunityScoreProvisional: true,

    dataQualityScore,

    dataQualityMaximum:
      DATA_QUALITY_MAXIMUM,

    scoreBreakdown,

    penalties,

    totalPenalty,

    positiveSignals,

    warnings: [...new Set(warnings)],

    eligibilityChecks,

    ageSeconds:
      isNumber(token.createdAt) &&
      token.createdAt > 0 &&
      token.createdAt <= now + 1000
        ? Math.max(
            0,
            Math.floor(
              (now - token.createdAt) / 1000
            )
          )
        : null,

    detectedAt:
      token.detectedAt ?? null,

    price: marketFresh
      ? nonNegativeNumber(market.price)
      : null,

    marketCap: marketFresh
      ? nonNegativeNumber(market.marketCap)
      : null,

    liquidity: marketFresh
      ? nonNegativeNumber(market.liquidity)
      : null,

    volume5m: marketFresh
      ? nonNegativeNumber(market.volume5m)
      : null,

    priceChange5m: marketFresh
      ? numberOrNull(market.priceChange5m)
      : null,

    priceChange1h: marketFresh
      ? numberOrNull(market.priceChange1h)
      : null,

    curveStatus:
      curve.curveStatus ?? "unknown",

    curveProgress:
      curveFresh &&
      validPercent(curve.curveProgress)
        ? curve.curveProgress
        : null,

    curveIsSolPair:
      curveFresh &&
      typeof curve.curveIsSolPair === "boolean"
        ? curve.curveIsSolPair
        : null,

    realSolReserves: curveFresh
      ? nonNegativeNumber(
          curve.realSolReserves
        )
      : null,

    solFlow: flow,

    curveMomentum,

    buyerGrowth: buyers,

    tradingPressure: pressure,

    securityAnalysis,

    whaleActivity: whales,

    walletStats1m: stats1m,

    walletStats5m: stats5m,

    walletStats15m: stats15m,

    walletFresh,

    curveFresh,

    marketFresh,

    securityFresh,

    decoderIndependentlyVerified: false,

    fullChainCoverage: false,

    modelBacktested: false,

    pumpUrl:
      `https://pump.fun/coin/${mint}`,

    dexScreenerUrl:
      `https://dexscreener.com/solana/${mint}`,

    solscanUrl:
      `https://solscan.io/token/${mint}`,

    jupiterUrl:
      `https://jup.ag/swap/SOL-${mint}`,

    opportunityUpdatedAt: now,
  };
}

// ==================================================
// DIAGNOSTIC SUMMARY
// ==================================================


const SIGNAL_FILE = path.join(
  DATA_DIR,
  "signal-history.json"
);

const SIGNAL_SETTINGS = {
  buyScore: 60,
  strongBuyScore: 75,
  minQuality: 65,
  minLiquidity: 5000,
  minNetSol: 5,
  minBuyRatio: 60,
  minBuyers: 10,
  minMomentum: 45,
  maxPriceAgeMs: 20000,
  retentionMs: 7 * 86400000,
  maxRecords: 5000,
  horizons: [5, 15, 30, 60]
};

let signalHistory = null;

function evaluateSignal(item, marketRecord, now) {
  const make = (type, reasons) => ({
    type,
    reasons,
    evaluatedAt: now,
    provisional: true
  });

  if (item.opportunityBlocked === true) {
    return make("AVOID", [
      ...item.opportunityBlockReasons
    ]);
  }

  const flow = item.solFlow;
  const buyers = item.buyerGrowth;
  const pressure = item.tradingPressure;
  const curve = item.curveMomentum;
  const security = item.securityAnalysis;
  const whales = item.whaleActivity;

  const gap =
    item.walletStats5m?.coverage?.connectionGapDetected
      === true;

  if (
    !item.walletFresh ||
    !item.marketFresh ||
    !isFresh(
      marketRecord?.marketUpdatedAt,
      SIGNAL_SETTINGS.maxPriceAgeMs,
      now
    ) ||
    !isNumber(item.price) ||
    item.price <= 0 ||
    gap
  ) {
    return make("INSUFFICIENT", [
      "Guncel fiyat veya islem verisi yetersiz."
    ]);
  }

  const sellReasons = [];

  if (
    isNumber(flow.netSol) &&
    flow.netSol < 0 &&
    flow.observedTrades >= 20 &&
    flow.knownSolRatio >= 80 &&
    isNumber(pressure.buyRatio5m) &&
    pressure.buyRatio5m <= 40
  ) {
    sellReasons.push(
      "Negatif SOL akisi ve guclu satis baskisi."
    );
  }

  if (
    isNumber(whales.creatorSells) &&
    whales.creatorSells >= 2
  ) {
    sellReasons.push(
      "Tekrarlanan kurucu satislari gozlemlendi."
    );
  }

  if (sellReasons.length > 0) {
    return make("SELL", sellReasons);
  }

  const missing = [];

  if (!item.curveFresh) {
    missing.push("Curve verisi eski veya eksik.");
  }

  if (!item.securityFresh || !security.checksKnown) {
    missing.push("Guvenlik kontrolleri tamamlanmadi.");
  }

  if (!curve.available) {
    missing.push("Curve momentum gecmisi yetersiz.");
  }

  if (
    !isNumber(whales.creatorUnknownTrades) ||
    whales.creatorUnknownTrades !== 0 ||
    !isNumber(whales.creatorSells)
  ) {
    missing.push("Kurucu hareketleri tam siniflandirilmadi.");
  }

  if (
    !isNumber(item.dataQualityScore) ||
    item.dataQualityScore < SIGNAL_SETTINGS.minQuality
  ) {
    missing.push("Veri kalitesi yetersiz.");
  }

  if (missing.length > 0) {
    return make("INSUFFICIENT", missing);
  }

  const failed = [];

  if (!item.opportunityEligible) {
    failed.push("Aday uygunluk kriterleri saglanmadi.");
  }

  if (
    !isNumber(item.opportunityScore) ||
    item.opportunityScore < SIGNAL_SETTINGS.buyScore
  ) {
    failed.push("Firsat puani alim esiginin altinda.");
  }

  if (
    !isNumber(item.momentumScore) ||
    item.momentumScore < SIGNAL_SETTINGS.minMomentum
  ) {
    failed.push("Momentum yetersiz.");
  }

  if (
    !isNumber(flow.netSol) ||
    flow.netSol < SIGNAL_SETTINGS.minNetSol
  ) {
    failed.push("Net SOL girisi yetersiz.");
  }

  if (
    !isNumber(pressure.buyRatio5m) ||
    pressure.buyRatio5m < SIGNAL_SETTINGS.minBuyRatio
  ) {
    failed.push("Alim baskisi yetersiz.");
  }

  if (
    !isNumber(buyers.uniqueBuyers5m) ||
    buyers.uniqueBuyers5m < SIGNAL_SETTINGS.minBuyers
  ) {
    failed.push("Benzersiz alici sayisi yetersiz.");
  }

  if (
    !isNumber(item.liquidity) ||
    item.liquidity < SIGNAL_SETTINGS.minLiquidity
  ) {
    failed.push("Likidite yetersiz veya belirsiz.");
  }

  if (
    !isNumber(curve.velocityPerMinute) ||
    curve.velocityPerMinute <= 0
  ) {
    failed.push("Curve pozitif ilerlemiyor.");
  }

  if (whales.creatorSells !== 0) {
    failed.push("Kurucu satisi gozlemlendi.");
  }

  if (security.riskLevel !== "low") {
    failed.push("Risk seviyesi dusuk degil.");
  }

  if (
    item.warnings.some(
      (warning) =>
        warning.includes("holder payi yuksek") ||
        warning.includes("holder yogunlasmasi yuksek")
    )
  ) {
    failed.push("Holder yogunlasma uyarisi var.");
  }

  if (failed.length > 0) {
    return make("WAIT", failed);
  }

  const strong =
    item.opportunityScore >=
      SIGNAL_SETTINGS.strongBuyScore &&
    item.momentumScore >= 65 &&
    flow.netSol >= 10 &&
    pressure.buyRatio5m >= 70 &&
    isNumber(buyers.buyerIncrease) &&
    buyers.buyerIncrease > 0 &&
    curve.velocityPerMinute >= 3;

  return make(
    strong ? "STRONG_BUY" : "BUY",
    [
      "Pozitif net SOL akisi.",
      "Alim baskisi yeterli.",
      "Curve pozitif ilerliyor.",
      "Temel guvenlik kontrolleri olumlu.",
      "Deneysel alim kriterleri saglandi."
    ]
  );
}

async function updateSignals(results, market, now) {
  if (signalHistory === null) {
    signalHistory = safeObject(
      await readJson("signal-history.json", {})
    );
  }

  const records = Array.isArray(signalHistory.records)
    ? signalHistory.records
    : [];

  const previous = safeObject(signalHistory.latest);
  const latest = {};

  const freshPrice = (mint) => {
    const m = market[mint];

    if (
      !m ||
      m.marketStatus !== "indexed" ||
      !isNumber(m.price) ||
      m.price <= 0 ||
      !isFresh(
        m.marketUpdatedAt,
        SIGNAL_SETTINGS.maxPriceAgeMs,
        now
      )
    ) {
      return null;
    }

    return m;
  };

  // Update historical signals even if a token
  // has left the current opportunity list.

  for (const record of records) {
    if (
      !record ||
      !["BUY", "STRONG_BUY"].includes(record.type) ||
      !isNumber(record.entryPrice) ||
      record.entryPrice <= 0 ||
      now - record.timestamp > 3900000
    ) {
      continue;
    }

    const quote = freshPrice(record.mint);

    record.performance ??= {};
    record.targets ??= {};

    if (
      quote &&
      quote.marketUpdatedAt > record.timestamp &&
      quote.marketUpdatedAt <= record.timestamp + 3600000
    ) {
      const multiple = quote.price / record.entryPrice;

      record.maxMultiple = Math.max(
        record.maxMultiple ?? 1,
        multiple
      );

      record.minMultiple = Math.min(
        record.minMultiple ?? 1,
        multiple
      );

      for (const target of [2, 3, 5]) {
        if (
          multiple >= target &&
          !record.targets[target]
        ) {
          record.targets[target] = quote.marketUpdatedAt;
        }
      }
    }

    for (const minutes of SIGNAL_SETTINGS.horizons) {
      if (record.performance[minutes] !== undefined) {
        continue;
      }

      const due = record.timestamp + minutes * 60000;

      if (now < due) continue;

      if (
        quote &&
        quote.marketUpdatedAt >= due &&
        quote.marketUpdatedAt <= due + 60000
      ) {
        record.performance[minutes] = {
          price: quote.price,
          observedAt: quote.marketUpdatedAt,
          returnPercent: roundNumber(
            (quote.price / record.entryPrice - 1) * 100
          )
        };
      } else if (now > due + 60000) {
        record.performance[minutes] = null;
      }
    }
  }

  for (const item of results) {
    const signal = evaluateSignal(
      item,
      market[item.mint],
      now
    );

    const old = previous[item.mint];

    const changed =
      !old || old.type !== signal.type;

    const quote = freshPrice(item.mint);

    signal.since = changed
      ? now
      : old.since;

    signal.referencePrice = changed
      ? quote?.price ?? null
      : old.referencePrice ?? null;

    item.tradeSignal = signal;

    latest[item.mint] = signal;

    if (
      changed &&
      (
        ["BUY", "STRONG_BUY", "SELL", "AVOID"]
          .includes(signal.type) ||
        ["BUY", "STRONG_BUY"].includes(old?.type)
      )
    ) {
      records.push({
        mint: item.mint,
        symbol: item.symbol,
        type: signal.type,
        previousType: old?.type ?? null,
        timestamp: now,
        entryPrice: signal.referencePrice,
        score: item.opportunityScore,
        reasons: signal.reasons,
        performance: {},
        targets: {},
        maxMultiple: 1,
        minMultiple: 1
      });
    }
  }

  const retained = records
    .filter(
      (record) =>
        record &&
        isNumber(record.timestamp) &&
        now - record.timestamp <=
          SIGNAL_SETTINGS.retentionMs
    )
    .slice(-SIGNAL_SETTINGS.maxRecords);

  const entries = retained.filter(
    (record) =>
      ["BUY", "STRONG_BUY"].includes(record.type)
  );

  const measured = entries.filter(
    (record) =>
      isNumber(record.performance?.[60]?.returnPercent)
  );

  const counts = {};

  for (const item of results) {
    const type = item.tradeSignal.type;
    counts[type] = (counts[type] ?? 0) + 1;
  }

  signalHistory = {
    version: VERSION,
    updatedAt: now,
    provisional: true,
    settings: SIGNAL_SETTINGS,
    latest,
    records: retained,
    summary: {
      counts,
      totalEntrySignals: entries.length,
      measured60m: measured.length,
      positive60m: measured.filter(
        (r) => r.performance[60].returnPercent > 0
      ).length,
      negative60m: measured.filter(
        (r) => r.performance[60].returnPercent < 0
      ).length,
      reached2x: entries.filter(
        (r) => r.targets?.[2]
      ).length,
      reached3x: entries.filter(
        (r) => r.targets?.[3]
      ).length,
      reached5x: entries.filter(
        (r) => r.targets?.[5]
      ).length
    }
  };

  await writeJson(SIGNAL_FILE, signalHistory);

  console.log(
    "SIGNALS:",
    JSON.stringify(counts)
  );

  return signalHistory.summary;
}


function buildDiagnostics(results) {
  const diagnostics = {
    walletFreshCount: 0,
    curveFreshCount: 0,
    marketFreshCount: 0,
    securityFreshCount: 0,
    securityChecksKnownCount: 0,
    activeSolCurveCount: 0,
    enoughTradesCount: 0,
    enoughBuyersCount: 0,
    enoughKnownSolCount: 0,
    positiveNetSolCount: 0,
    earlyEnoughTradesCount: 0,
    earlyEnoughBuyersCount: 0,
    earlyEnoughNetSolCount: 0,
    earlyEnoughKnownSolCount: 0,
    earlyEnoughBuyRatioCount: 0,
    curveHistoryAvailableCount: 0,
    buyerHistoryAvailableCount: 0,
    connectionGapCount: 0,
  };

  const warningCounts = {};

  const blockReasonCounts = {};

  for (const item of results) {
    const checks =
      item.eligibilityChecks;

    if (item.walletFresh) {
      diagnostics.walletFreshCount++;
    }

    if (item.curveFresh) {
      diagnostics.curveFreshCount++;
    }

    if (item.marketFresh) {
      diagnostics.marketFreshCount++;
    }

    if (item.securityFresh) {
      diagnostics.securityFreshCount++;
    }

    if (checks.securityChecksKnown) {
      diagnostics.securityChecksKnownCount++;
    }

    if (checks.activeSolCurve) {
      diagnostics.activeSolCurveCount++;
    }

    if (checks.enoughTrades) {
      diagnostics.enoughTradesCount++;
    }

    if (checks.enoughBuyers) {
      diagnostics.enoughBuyersCount++;
    }

    if (checks.enoughKnownSol) {
      diagnostics.enoughKnownSolCount++;
    }

    if (checks.positiveNetSol) {
      diagnostics.positiveNetSolCount++;
    }

    if (checks.earlyEnoughTrades) {
      diagnostics.earlyEnoughTradesCount++;
    }

    if (checks.earlyEnoughBuyers) {
      diagnostics.earlyEnoughBuyersCount++;
    }

    if (checks.earlyEnoughNetSol) {
      diagnostics.earlyEnoughNetSolCount++;
    }

    if (checks.earlyEnoughKnownSol) {
      diagnostics.earlyEnoughKnownSolCount++;
    }

    if (checks.earlyEnoughBuyRatio) {
      diagnostics.earlyEnoughBuyRatioCount++;
    }

    if (item.curveMomentum.available) {
      diagnostics.curveHistoryAvailableCount++;
    }

    if (
      item.buyerGrowth.previousBuyers1m !== null
    ) {
      diagnostics.buyerHistoryAvailableCount++;
    }

    if (
      item.walletStats5m?.coverage
        ?.connectionGapDetected === true
    ) {
      diagnostics.connectionGapCount++;
    }

    for (const warning of item.warnings) {
      warningCounts[warning] =
        (warningCounts[warning] ?? 0) + 1;
    }

    for (
      const reason of
      item.opportunityBlockReasons
    ) {
      blockReasonCounts[reason] =
        (blockReasonCounts[reason] ?? 0) + 1;
    }
  }

  return {
    ...diagnostics,

    warningCounts,

    blockReasonCounts,
  };
}

// ==================================================
// CATEGORY SORTING
// ==================================================

const CATEGORY_ORDER = {
  qualified: 0,
  early: 1,
  watching: 2,
  blocked: 3,
};

function sortOpportunities(a, b) {
  const categoryDifference =
    (
      CATEGORY_ORDER[
        a.opportunityCategory
      ] ?? 99
    ) -
    (
      CATEGORY_ORDER[
        b.opportunityCategory
      ] ?? 99
    );

  if (categoryDifference !== 0) {
    return categoryDifference;
  }

  if (
    a.opportunityCategory === "early" &&
    b.opportunityCategory === "early"
  ) {
    return (
      b.momentumScore - a.momentumScore ||
      b.dataQualityScore - a.dataQualityScore
    );
  }

  return (
    b.opportunityScore -
      a.opportunityScore ||
    b.dataQualityScore -
      a.dataQualityScore
  );
}

// ==================================================
// TERMINAL OUTPUT
// ==================================================

function printCandidate(item) {
  const symbol = item.symbol
    .slice(0, 16)
    .padEnd(16);

  console.log(
    `${symbol} | ` +
    `Momentum: ${item.momentumScore}/100 | ` +
    `Firsat: ${item.opportunityScore}/100 | ` +
    `Veri: ${item.dataQualityScore}/100 | ` +
    `Net: ${formatSol(item.solFlow.netSol)} | ` +
    `Alici: ${item.buyerGrowth.uniqueBuyers5m ?? "?"} | ` +
    `Curve: ${item.curveProgress ?? "?"}%`
  );
}

function printRound({
  output,
  topCandidates,
  topEarlyCandidates,
  securityPriorityCandidates,
}) {
  console.log("");

  console.log(
    "=================================================="
  );

  console.log(
    `OPPORTUNITY ENGINE V${VERSION} | ROUND ${round}`
  );

  console.log(
    "=================================================="
  );

  console.log(
    `Analiz edilen       : ${output.analyzedCount}`
  );

  console.log(
    `Uygun aday          : ${output.eligibleCount}`
  );

  console.log(
    `Erken aday          : ${output.earlyCount}`
  );

  console.log(
    `Izlenen token       : ${output.watchingCount}`
  );

  console.log(
    `Engellenen          : ${output.blockedCount}`
  );

  console.log(
    `Guvenlik onceligi   : ${output.securityPriorityCount}`
  );

  console.log(
    `Yuksek puan         : ${output.highOpportunityCount}`
  );

  console.log(
    `Hata                : ${output.errorCount}`
  );

  console.log(
    `Analiz suresi       : ${output.durationMs} ms`
  );

  console.log("");

  console.log(
    "VERI KALITESI"
  );

  console.log(
    "--------------------------------------------------"
  );

  console.log(
    `Cuzdan guncel       : ${output.diagnostics.walletFreshCount}`
  );

  console.log(
    `Curve guncel        : ${output.diagnostics.curveFreshCount}`
  );

  console.log(
    `Market guncel       : ${output.diagnostics.marketFreshCount}`
  );

  console.log(
    `Guvenlik guncel     : ${output.diagnostics.securityFreshCount}`
  );

  console.log(
    `Guvenlik biliniyor  : ${output.diagnostics.securityChecksKnownCount}`
  );

  console.log(
    `Curve gecmisi       : ${output.diagnostics.curveHistoryAvailableCount}`
  );

  console.log(
    `Aktif SOL Curve     : ${output.diagnostics.activeSolCurveCount}`
  );

  console.log("");

  console.log(
    "TOP 10 UYGUN ARASTIRMA ADAYI"
  );

  console.log(
    "--------------------------------------------------"
  );

  if (topCandidates.length === 0) {
    console.log(
      "Henuz uygun aday bulunamadi."
    );
  }

  for (const item of topCandidates.slice(0, 10)) {
    printCandidate(item);
  }

  console.log("");

  console.log(
    "TOP 10 ERKEN FIRSAT ADAYI"
  );

  console.log(
    "--------------------------------------------------"
  );

  if (topEarlyCandidates.length === 0) {
    console.log(
      "Erken aday kriterlerini saglayan token yok."
    );
  }

  for (
    const item of topEarlyCandidates.slice(0, 10)
  ) {
    printCandidate(item);
  }

  console.log("");

  console.log(
    "TOP 5 GUVENLIK INCELEME ONCELIGI"
  );

  console.log(
    "--------------------------------------------------"
  );

  if (securityPriorityCandidates.length === 0) {
    console.log(
      "Oncelikli guvenlik incelemesi bekleyen aday yok."
    );
  }

  for (
    const item of
    securityPriorityCandidates.slice(0, 5)
  ) {
    console.log(
      `${item.symbol.slice(0, 16).padEnd(16)} | ` +
      `Oncelik: ${item.securityPriorityScore}/100 | ` +
      `Net: ${formatSol(item.solFlow.netSol)} | ` +
      `Mint: ${item.mint}`
    );
  }

  console.log(
    "=================================================="
  );
}

// ==================================================
// MAIN ANALYSIS ROUND
// ==================================================

async function runRound() {
  round++;

  const startedAt = Date.now();

  // ==================================================
  // READ ALL DATA SOURCES
  // ==================================================

  const [
    rawTokens,
    rawMarket,
    rawCurves,
    rawSecurity,
    rawWallets,
  ] = await Promise.all([
    readJson("tokens.json", null),

    readJson("market.json", null),

    readJson("curves.json", null),

    readJson("security.json", null),

    readJson("wallets-live.json", null),
  ]);

  if (!Array.isArray(rawTokens)) {
    throw new Error(
      "tokens.json okunamadi."
    );
  }

  const market = safeObject(rawMarket);

  const curves = safeObject(rawCurves);

  const security = safeObject(rawSecurity);

  const walletEngine = safeObject(
    rawWallets?.snapshotType === "compact_live" &&
    rawWallets?.version === "1.8.6"
      ? rawWallets
      : null
  );

  const walletTokens = safeObject(
    walletEngine.tokenStats
  );

  // ==================================================
  // DEDUPLICATE TOKENS
  // ==================================================

  const uniqueTokens = new Map();

  for (const token of rawTokens) {
    if (
      token &&
      validMint(token.mint)
    ) {
      uniqueTokens.set(
        token.mint,
        token
      );
    }
  }

  const tokens = [
    ...uniqueTokens.values(),
  ];

  const now = Date.now();

  cleanupHistory(
    new Set(uniqueTokens.keys()),
    now
  );

  // ==================================================
  // ANALYZE TOKENS
  // ==================================================

  const results = [];

  let errorCount = 0;

  for (const token of tokens) {
    try {
      const result = analyzeToken({
        token,

        market: safeObject(
          market[token.mint]
        ),

        curve: safeObject(
          curves[token.mint]
        ),

        security: safeObject(
          security[token.mint]
        ),

        wallet: safeObject(
          walletTokens[token.mint]
        ),

        walletEngine,

        now,
      });

      results.push(result);
    } catch (error) {
      errorCount++;

      console.error(
        "Token analiz hatasi:",
        token.mint,
        safeError(error)
      );
    }
  }

  // ==================================================
  // RANK ALL TOKENS
  // ==================================================

  results.sort(sortOpportunities);

  const eligible = results
    .filter(
      (item) =>
        item.opportunityCategory ===
        "qualified"
    )
    .sort(
      (a, b) =>
        b.opportunityScore -
          a.opportunityScore ||
        b.dataQualityScore -
          a.dataQualityScore
    );

  const earlyCandidates = results
    .filter(
      (item) =>
        item.opportunityCategory ===
        "early"
    )
    .sort(
      (a, b) =>
        b.momentumScore -
          a.momentumScore ||
        b.dataQualityScore -
          a.dataQualityScore
    );

  const watching = results.filter(
    (item) =>
      item.opportunityCategory ===
      "watching"
  );

  const blocked = results.filter(
    (item) =>
      item.opportunityCategory ===
      "blocked"
  );

  // ==================================================
  // TOP CANDIDATES
  // ==================================================

  const topCandidates = eligible.slice(
    0,
    MAX_TOP_CANDIDATES
  );

  const topEarlyCandidates =
    earlyCandidates
      .sort(
        (a, b) =>
          Number(b.livePriceFresh && !b.livePriceCoverageGap) -
          Number(a.livePriceFresh && !a.livePriceCoverageGap) ||
          b.momentumScore - a.momentumScore ||
          b.dataQualityScore - a.dataQualityScore
      )
      .slice(
      0,
      MAX_TOP_CANDIDATES
    );

  const topWatchingCandidates = watching
    .filter(
      (item) =>
        item.walletFresh &&
        item.solFlow.available
    )
    .sort(
      (a, b) =>
        b.momentumScore -
          a.momentumScore ||
        b.dataQualityScore -
          a.dataQualityScore
    )
    .slice(
      0,
      MAX_TOP_CANDIDATES
    );

  // ==================================================
  // SECURITY PRIORITY QUEUE
  // ==================================================

  const securityPriorityCandidates =
    results
      .filter(
        (item) =>
          item.requiresSecurityReview === true &&
          item.opportunityBlocked !== true
      )
      .sort(
        (a, b) =>
          b.securityPriorityScore -
            a.securityPriorityScore ||
          b.momentumScore -
            a.momentumScore
      )
      .slice(
        0,
        MAX_SECURITY_PRIORITY
      );

  // ==================================================
  // TOKEN MAP
  // ==================================================

  const signalSummary = await updateSignals(
    results,
    safeObject(rawMarket),
    now
  );

  const tokenStats = {};

  for (const result of results) {
    tokenStats[result.mint] = result;
  }

  // ==================================================
  // STATISTICS
  // ==================================================

  const highCount = eligible.filter(
    (item) =>
      item.opportunityLevel === "high" ||
      item.opportunityLevel === "very_high"
  ).length;

  const diagnostics =
    buildDiagnostics(results);

  const durationMs =
    Date.now() - startedAt;

  // ==================================================
  // OUTPUT
  // ==================================================

  const output = {
    version: VERSION,

    updatedAt: now,

    status: "running",

    round,

    durationMs,

    totalTokens: tokens.length,

    analyzedCount: results.length,

    eligibleCount: eligible.length,

    qualifiedCount: eligible.length,

    earlyCount: earlyCandidates.length,

    watchingCount: watching.length,

    blockedCount: blocked.length,

    insufficientCount:
      earlyCandidates.length +
      watching.length,

    securityPriorityCount:
      securityPriorityCandidates.length,

    highOpportunityCount:
      highCount,

    errorCount,

    weights: WEIGHTS,

    signalSummary,

    signalSettings: SIGNAL_SETTINGS,

    settings: {
      refreshInterval:
        REFRESH_INTERVAL,

      minObservedTrades:
        MIN_OBSERVED_TRADES,

      minUniqueBuyers:
        MIN_UNIQUE_BUYERS,

      earlyMinTrades:
        EARLY_MIN_TRADES,

      earlyMinBuyers:
        EARLY_MIN_BUYERS,

      earlyMinNetSol:
        EARLY_MIN_NET_SOL,

      earlyMinKnownSolRatio:
        EARLY_MIN_KNOWN_SOL_RATIO,

      earlyMinBuyRatio:
        EARLY_MIN_BUY_RATIO,

      walletStaleMs:
        WALLET_STALE_MS,

      curveStaleMs:
        CURVE_STALE_MS,

      securityStaleMs:
        SECURITY_STALE_MS,

      marketStaleMs:
        MARKET_STALE_MS,
    },

    dataQualityMaximum:
      DATA_QUALITY_MAXIMUM,

    modelBacktested: false,

    decoderIndependentlyVerified: false,

    fullChainCoverage: false,

    sourceStatus: {
      tokens:
        Array.isArray(rawTokens),

      market:
        rawMarket !== null,

      curves:
        rawCurves !== null,

      security:
        rawSecurity !== null,

      wallets:
        rawWallets !== null,

      walletConfirmedConnected:
        walletEngine.confirmedConnected === true,

      walletProcessedConnected:
        walletEngine.processedConnected === true,

      walletUpdatedAt:
        walletEngine.updatedAt ?? null,
    },

    diagnostics: {
      ...diagnostics,

      livePriceFreshCount: results.filter(
        (item) => item.livePriceFresh
      ).length,

      livePriceEarlyCount: earlyCandidates.filter(
        (item) => item.livePriceFresh
      ).length,

      livePriceMaxAgeMs: LIVE_PRICE_MAX_AGE_MS
    },

    topCandidates,

    topEarlyCandidates,

    topWatchingCandidates,

    securityPriorityCandidates,

    tokenStats,
  };

  // ==================================================
  // SAVE JSON FILES
  // ==================================================

  await writeJson(
    OUTPUT_FILE,
    output
  );

  await writeJson(
    HISTORY_FILE,
    history
  );

  // ==================================================
  // PRINT TERMINAL
  // ==================================================

  printRound({
    output,

    topCandidates,

    topEarlyCandidates,

    securityPriorityCandidates,
  });
}

// ==================================================
// GRACEFUL SHUTDOWN
// ==================================================

function requestShutdown() {
  if (!running) {
    return;
  }

  running = false;

  console.log("");

  console.log(
    "Opportunity Engine durduruluyor..."
  );
}

process.on(
  "SIGINT",
  requestShutdown
);

process.on(
  "SIGTERM",
  requestShutdown
);

// ==================================================
// MAIN
// ==================================================

async function main() {
  await fs.mkdir(
    DATA_DIR,
    {
      recursive: true,
    }
  );

  history = safeObject(
    await readJson(
      "opportunity-history.json",
      {}
    )
  );

  console.log(
    "=================================================="
  );

  console.log(
    "MEME RADAR PRO"
  );

  console.log(
    `EARLY OPPORTUNITY ENGINE V${VERSION}`
  );

  console.log(
    "=================================================="
  );

  console.log(
    "Mode: Research / Paper Trading Preparation"
  );

  console.log(
    "RPC Requests: 0"
  );

  console.log(
    "Live Reserve Price Integration: ACTIVE"
  );

  console.log(
    `Refresh Interval: ${REFRESH_INTERVAL} ms`
  );

  console.log(
    "Score Range: 0 - 100"
  );

  console.log(
    "Early Opportunity Detection: ACTIVE"
  );

  console.log(
    "Dynamic Security Priority Queue: ACTIVE"
  );

  console.log(
    "Security Motor Integration: PENDING"
  );

  console.log(
    "Historical Momentum Analysis: ACTIVE"
  );

  console.log(
    "Model Backtested: NO"
  );

  console.log(
    "Decoder Verified: NO"
  );

  console.log(
    "=================================================="
  );

  while (running) {
    try {
      await runRound();
    } catch (error) {
      console.error(
        "Opportunity Engine Error:",
        safeError(error)
      );
    }

    if (running) {
      await sleep(
        REFRESH_INTERVAL
      );
    }
  }

  console.log(
    "Opportunity Engine stopped."
  );
}

main().catch((error) => {
  console.error(
    "Fatal Error:",
    safeError(error)
  );

  process.exitCode = 1;
});