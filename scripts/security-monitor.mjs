import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

// ==================================================
// MEME RADAR PRO
// DYNAMIC SECURITY ENGINE V1.0.2
// ==================================================

const VERSION = "1.7.2";

const RPC_URL =
  process.env.HELIUS_RPC_URL ||
  process.env.SOLANA_RPC_URL ||
  process.env.RPC_URL ||
  (process.env.HELIUS_API_KEY
    ? `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`
    : null);

if (!RPC_URL) {
  console.error("RPC adresi bulunamadi.");
  process.exit(1);
}

// ==================================================
// SETTINGS
// ==================================================

const DATA_DIR = path.join(process.cwd(), "data");

const TOKEN_FILE = path.join(DATA_DIR, "tokens.json");
const CURVE_FILE = path.join(DATA_DIR, "curves.json");
const MARKET_FILE = path.join(DATA_DIR, "market.json");
const SECURITY_FILE = path.join(DATA_DIR, "security.json");

const OPPORTUNITY_FILE = path.join(
  DATA_DIR,
  "opportunities.json"
);

const STATUS_FILE = path.join(
  DATA_DIR,
  "security-status.json"
);

const REFRESH_INTERVAL = 2000;

const MAX_TOKENS_PER_ROUND = 5;

const MAX_PRIORITY_PER_ROUND = 4;

const REQUEST_DELAY = 300;

const CACHE_DURATION = 300000;

const PRIORITY_CACHE_DURATION = 120000;

const ERROR_RETRY_DURATION = 300000;

const OPPORTUNITY_STALE_MS = 30000;

const CURVE_STALE_MS = 120000;

const SECURITY_STALE_MS = 600000;

const RPC_TIMEOUT = 20000;

const MAX_RPC_RETRIES = 3;

const SPL_TOKEN_PROGRAM =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

const TOKEN_2022_PROGRAM =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

// ==================================================
// STATE
// ==================================================

let stopping = false;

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


let round = 0;

let rpcId = 0;

let security = {};

let lastRpcStartedAt = 0;

let lastSuccessfulRpcAt = null;

let currentToken = null;

let currentPriority = null;

const startedAt = Date.now();

const counters = {
  rpcRequests: 0,
  rpcSuccessful: 0,
  rpcFailed: 0,
  rpcRetries: 0,
  rateLimits: 0,
  analyzed: 0,
  priorityAnalyzed: 0,
  normalAnalyzed: 0,
  analysisErrors: 0,
  saveErrors: 0,
  rounds: 0,
};

const rpcMethods = {};

fs.mkdirSync(DATA_DIR, {
  recursive: true,
});

// ==================================================
// HELPERS
// ==================================================

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function isNumber(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  );
}

function safeObject(value) {
  return value &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? value
    : {};
}

function isFresh(timestamp, maxAge, now = Date.now()) {
  return (
    isNumber(timestamp) &&
    timestamp > 0 &&
    timestamp <= now + 1000 &&
    now - timestamp <= maxAge
  );
}

function validAddress(value) {
  return (
    typeof value === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
  );
}

function safeError(error) {
  let message = error?.message || String(error);

  message = message.replaceAll(
    RPC_URL,
    "[RPC_URL]"
  );

  message = message.replace(
    /([?&]api-key=)[^&\s"'<>]+/gi,
    "$1***"
  );

  if (process.env.HELIUS_API_KEY) {
    message = message.replaceAll(
      process.env.HELIUS_API_KEY,
      "***"
    );
  }

  return message;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(
      fs.readFileSync(file, "utf8")
    );
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  const tempFile = file + ".tmp";

  fs.writeFileSync(
    tempFile,
    JSON.stringify(data),
    "utf8"
  );

  fs.renameSync(tempFile, file);
}

function saveSecurity() {
  try {
    writeJson(SECURITY_FILE, security);
  } catch (error) {
    counters.saveErrors++;

    console.error(
      "SECURITY SAVE ERROR:",
      safeError(error)
    );
  }
}

function percentage(amount, supply) {
  try {
    const a = BigInt(amount);
    const s = BigInt(supply);

    if (s <= 0n || a < 0n) {
      return null;
    }

    return Number(
      (a * 1000000n) / s
    ) / 10000;
  } catch {
    return null;
  }
}

function formatPercent(value) {
  return isNumber(value)
    ? `${value.toFixed(2)}%`
    : "Bilinmiyor";
}

function formatAuthority(value) {
  return value === true
    ? "AKTIF"
    : value === false
      ? "Kapali"
      : "Bilinmiyor";
}

function rawAmount(value) {
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value)
  ) {
    throw new Error(
      "Gecersiz raw token miktari."
    );
  }

  return BigInt(value);
}

// ==================================================
// ENGINE STATUS
// ==================================================

function saveStatus(status = "running") {
  const now = Date.now();

  const records = Object.values(security);

  const analyzed = records.filter(
    (item) =>
      item.securityStatus === "analyzed"
  );

  const fresh = analyzed.filter(
    (item) =>
      isFresh(
        item.securityUpdatedAt,
        SECURITY_STALE_MS,
        now
      )
  );

  const output = {
    version: VERSION,


    status:
      Date.now() < rpcCooldownUntil
        ? "cooldown"
        : status,

    rpcCooldownUntil:
      rpcCooldownUntil || null,

    startedAt,

    updatedAt: now,

    uptimeSeconds:
      Math.floor((now - startedAt) / 1000),

    round,

    currentToken,

    currentPriority,

    lastSuccessfulRpcAt,

    totalRecords: records.length,

    analyzedCount: analyzed.length,

    freshCount: fresh.length,

    errorCount: records.filter(
      (item) =>
        item.securityStatus === "error"
    ).length,

    counters: {
      ...counters,
    },

    rpcMethods: {
      ...rpcMethods,
    },

    settings: {
      refreshInterval: REFRESH_INTERVAL,
      requestDelay: REQUEST_DELAY,
      maxTokensPerRound: MAX_TOKENS_PER_ROUND,
      maxPriorityPerRound: MAX_PRIORITY_PER_ROUND,
      cacheDuration: CACHE_DURATION,
      priorityCacheDuration: PRIORITY_CACHE_DURATION,
      errorRetryDuration: ERROR_RETRY_DURATION,
    },

    holderAnalysisPartial: true,

    riskScoreProvisional: true,
  };

  try {
    writeJson(STATUS_FILE, output);
  } catch (error) {
    counters.saveErrors++;

    console.error(
      "STATUS SAVE ERROR:",
      safeError(error)
    );
  }
}

// ==================================================
// RPC RATE CONTROL
// ==================================================

async function waitForRpcSlot() {
      await waitForCooldown();

      if (stopping) {
        throw new Error("ENGINE_STOPPING");
      }

  const elapsed =
    Date.now() - lastRpcStartedAt;

  const remaining =
    REQUEST_DELAY - elapsed;

  if (remaining > 0) {
    await sleep(remaining);
  }

  if (stopping) {
    throw new Error("ENGINE_STOPPING");
  }

  lastRpcStartedAt = Date.now();
}

// ==================================================
// JSON RPC CLIENT
// ==================================================

async function rpc(method, params = []) {
  for (
    let attempt = 1;
    attempt <= MAX_RPC_RETRIES;
    attempt++
  ) {
    await waitForRpcSlot();

    counters.rpcRequests++;

    rpcMethods[method] =
      (rpcMethods[method] ?? 0) + 1;

    try {
      const response = await fetch(RPC_URL, {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
        },

        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++rpcId,
          method,
          params,
        }),

        signal: AbortSignal.timeout(
          RPC_TIMEOUT
        ),
      });

      if (response.status === 429) {
        throw new Error("RPC_RATE_LIMIT");
      }

      if (!response.ok) {
        throw new Error(
          `HTTP ${response.status}`
        );
      }

      const data = await response.json();

      if (data.error) {
        if (data.error.code === 429) {
          throw new Error("RPC_RATE_LIMIT");
        }

        throw new Error(
          `${method}: ${data.error.message}`
        );
      }

      if (!Object.hasOwn(data, "result")) {
        throw new Error(
          "RPC result alani bulunamadi."
        );
      }

      counters.rpcSuccessful++;

      lastSuccessfulRpcAt = Date.now();

      return data.result;
    } catch (error) {
      counters.rpcFailed++;

      const message = safeError(error);

      const rateLimited =
        message.includes("RATE_LIMIT") ||
        message.includes("429");

      if (rateLimited) {
        counters.rateLimits++;
        activateCooldown();
        throw error;
      }

      if (
        attempt === MAX_RPC_RETRIES ||
        stopping
      ) {
        throw error;
      }

      counters.rpcRetries++;

      const delay = rateLimited
        ? 30000
        : attempt * 2000;

      console.log(
        `RPC RETRY | ${method} | ${delay} ms`
      );

      await sleep(delay);
    }
  }

  throw new Error("RPC istegi tamamlanamadi.");
}

// ==================================================
// MINT INFORMATION
// ==================================================

async function getMintInfo(mint) {
  const result = await rpc(
    "getAccountInfo",
    [
      mint,
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
      },
    ]
  );

  const account = result?.value;

  if (!account) {
    throw new Error(
      "Mint hesabi bulunamadi."
    );
  }

  const owner = account.owner;

  let tokenProgram = "Unknown";

  if (owner === SPL_TOKEN_PROGRAM) {
    tokenProgram = "SPL Token";
  }

  if (owner === TOKEN_2022_PROGRAM) {
    tokenProgram = "Token-2022";
  }

  if (tokenProgram === "Unknown") {
    throw new Error(
      "Desteklenmeyen token programi."
    );
  }

  const parsed = account.data?.parsed;

  if (parsed?.type !== "mint") {
    throw new Error(
      "Hesap mint tipinde degil."
    );
  }

  const info = parsed.info;

  if (!info) {
    throw new Error(
      "Mint bilgisi cozumlenemedi."
    );
  }

  const supplyRaw = info.supply;

  rawAmount(supplyRaw);

  if (
    !Number.isInteger(info.decimals) ||
    info.decimals < 0 ||
    info.decimals > 255
  ) {
    throw new Error(
      "Token decimals gecersiz."
    );
  }

  const extensions = Array.isArray(
    info.extensions
  )
    ? info.extensions
    : [];

  const extensionsKnown =
    tokenProgram === "SPL Token" ||
    (
      Array.isArray(info.extensions) &&
      extensions.every(
        (item) =>
          item &&
          typeof item.extension === "string"
      )
    );

  const mintAuthorityKnown =
    Object.hasOwn(info, "mintAuthority") &&
    (
      info.mintAuthority === null ||
      validAddress(info.mintAuthority)
    );

  const freezeAuthorityKnown =
    Object.hasOwn(info, "freezeAuthority") &&
    (
      info.freezeAuthority === null ||
      validAddress(info.freezeAuthority)
    );

  return {
    tokenProgram,

    tokenProgramAddress: owner,

    mintAuthority:
      info.mintAuthority ?? null,

    freezeAuthority:
      info.freezeAuthority ?? null,

    mintAuthorityKnown,

    freezeAuthorityKnown,

    decimals: info.decimals,

    supplyRaw,

    isInitialized:
      info.isInitialized ?? null,

    extensions,

    extensionsKnown,

    slot: result.context?.slot ?? null,

    observedAt: Date.now(),
  };
}

// ==================================================
// LARGEST TOKEN ACCOUNTS
// ==================================================

async function getLargestAccounts(mint) {
  const result = await rpc(
    "getTokenLargestAccounts",
    [
      mint,
      {
        commitment: "confirmed",
      },
    ]
  );

  if (!Array.isArray(result?.value)) {
    throw new Error(
      "Holder hesaplari okunamadi."
    );
  }

  const accounts = result.value;

  for (const account of accounts) {
    if (!validAddress(account.address)) {
      throw new Error(
        "Holder hesap adresi gecersiz."
      );
    }

    rawAmount(account.amount);
  }

  return {
    accounts,

    slot: result.context?.slot ?? null,

    observedAt: Date.now(),
  };
}

// ==================================================
// TOKEN ACCOUNT OWNERS
// ==================================================

async function getAccountOwners(addresses) {
  if (addresses.length === 0) {
    return {
      owners: [],
      slot: null,
    };
  }

  const result = await rpc(
    "getMultipleAccounts",
    [
      addresses,
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
      },
    ]
  );

  if (
    !Array.isArray(result?.value) ||
    result.value.length !== addresses.length
  ) {
    throw new Error(
      "Token hesap sahipleri okunamadi."
    );
  }

  const owners = result.value.map(
    (account, index) => {
      const supportedProgram =
        account?.owner === SPL_TOKEN_PROGRAM ||
        account?.owner === TOKEN_2022_PROGRAM;

      const parsed = account?.data?.parsed;

      const info =
        supportedProgram &&
        parsed?.type === "account"
          ? parsed.info
          : null;

      return {
        address: addresses[index],

        owner: info?.owner ?? null,

        mint: info?.mint ?? null,
      };
    }
  );

  return {
    owners,

    slot: result.context?.slot ?? null,
  };
}

// ==================================================
// CREATOR TOKEN BALANCE
// ==================================================

function unknownCreatorBalance() {
  return {
    creatorBalanceRaw: null,
    creatorPercent: null,
    creatorBalanceKnown: false,
    creatorBalanceSlot: null,
    creatorBalanceUpdatedAt: null,
  };
}

async function getCreatorBalance(
  creator,
  mint,
  supplyRaw
) {
  if (!validAddress(creator)) {
    return unknownCreatorBalance();
  }

  const result = await rpc(
    "getTokenAccountsByOwner",
    [
      creator,
      {
        mint,
      },
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
      },
    ]
  );

  if (!Array.isArray(result?.value)) {
    throw new Error(
      "Creator bakiyesi okunamadi."
    );
  }

  let total = 0n;

  const seenAccounts = new Set();

  for (const item of result.value) {
    const parsed =
      item.account?.data?.parsed;

    const info = parsed?.info;

    if (
      parsed?.type !== "account" ||
      info?.mint !== mint ||
      info?.owner !== creator
    ) {
      throw new Error(
        "Creator token hesabi dogrulanamadi."
      );
    }

    if (
      !validAddress(item.pubkey) ||
      seenAccounts.has(item.pubkey)
    ) {
      throw new Error(
        "Creator hesap listesi gecersiz."
      );
    }

    seenAccounts.add(item.pubkey);

    total += rawAmount(
      info.tokenAmount?.amount
    );
  }

  const creatorPercent = percentage(
    total,
    supplyRaw
  );

  const validPercentage =
    creatorPercent !== null &&
    creatorPercent <= 100;

  return {
    creatorBalanceRaw: total.toString(),

    creatorPercent: validPercentage
      ? creatorPercent
      : null,

    creatorBalanceKnown:
      validPercentage,

    creatorBalanceSlot:
      result.context?.slot ?? null,

    creatorBalanceUpdatedAt:
      Date.now(),
  };
}

// ==================================================
// HOLDER DISTRIBUTION
// ==================================================

function analyzeHolders({
  mint,
  largestAccounts,
  owners,
  supplyRaw,
  curveAddress,
}) {
  const ownerMap = new Map(
    owners.map((item) => [
      item.address,
      item,
    ])
  );

  const grouped = new Map();

  const seenAccounts = new Set();

  let excludedCurveRaw = 0n;

  let unresolvedRaw = 0n;

  let sampledRaw = 0n;

  for (const account of largestAccounts) {
    if (seenAccounts.has(account.address)) {
      continue;
    }

    seenAccounts.add(account.address);

    const amount = rawAmount(
      account.amount
    );

    sampledRaw += amount;

    const details =
      ownerMap.get(account.address);

    const owner = details?.owner;

    if (
      !validAddress(owner) ||
      details.mint !== mint
    ) {
      unresolvedRaw += amount;

      continue;
    }

    if (
      validAddress(curveAddress) &&
      owner === curveAddress
    ) {
      excludedCurveRaw += amount;

      continue;
    }

    if (amount === 0n) {
      continue;
    }

    grouped.set(
      owner,
      (grouped.get(owner) ?? 0n) + amount
    );
  }

  const holders = [...grouped.entries()]
    .map(([owner, amount]) => ({
      owner,

      amountRaw: amount.toString(),

      percentage: percentage(
        amount,
        supplyRaw
      ),
    }))
    .sort((a, b) => {
      const av = BigInt(a.amountRaw);

      const bv = BigInt(b.amountRaw);

      return av === bv
        ? 0
        : av > bv
          ? -1
          : 1;
    });

  function topPercent(count) {
    if (holders.length === 0) {
      return null;
    }

    const total = holders
      .slice(0, count)
      .reduce(
        (sum, item) =>
          sum + BigInt(item.amountRaw),
        0n
      );

    const value = percentage(
      total,
      supplyRaw
    );

    return value !== null && value <= 100
      ? value
      : null;
  }

  const sampledSupplyPercent =
    percentage(sampledRaw, supplyRaw);

  return {
    holders,

    top1HolderPercent:
      topPercent(1),

    top5HolderPercent:
      topPercent(5),

    top10HolderPercent:
      topPercent(10),

    observedOwnerCount:
      holders.length,

    sampledAccountCount:
      seenAccounts.size,

    sampledSupplyPercent,

    excludedCurvePercent:
      percentage(
        excludedCurveRaw,
        supplyRaw
      ),

    unresolvedHolderPercent:
      percentage(
        unresolvedRaw,
        supplyRaw
      ),

    curveExclusionKnown:
      validAddress(curveAddress),

    holderAnalysisPartial: true,

    poolExclusionComplete: false,

    holderSnapshotConsistent:
      sampledSupplyPercent !== null &&
      sampledSupplyPercent <= 100,
  };
}

// ==================================================
// SECURITY RISK MODEL
// ==================================================

function calculateRisk(data) {
  let score = 0;

  const warnings = [];

  const checks = [];

  const unknowns = [];

  function addRisk(code, label, points) {
    score += points;

    warnings.push({
      code,
      label,
      points,
    });
  }

  // MINT AUTHORITY

  if (!data.mintAuthorityKnown) {
    unknowns.push(
      "Mint Authority dogrulanamadi."
    );
  } else if (data.mintAuthority) {
    addRisk(
      "MINT_AUTHORITY",
      "Yeni token basma yetkisi aktif.",
      25
    );
  } else {
    checks.push(
      "Mint Authority kapali."
    );
  }

  // FREEZE AUTHORITY

  if (!data.freezeAuthorityKnown) {
    unknowns.push(
      "Freeze Authority dogrulanamadi."
    );
  } else if (data.freezeAuthority) {
    addRisk(
      "FREEZE_AUTHORITY",
      "Token dondurma yetkisi aktif.",
      25
    );
  } else {
    checks.push(
      "Freeze Authority kapali."
    );
  }

  // INITIALIZATION

  if (data.isInitialized === false) {
    addRisk(
      "MINT_NOT_INITIALIZED",
      "Mint initialize edilmemis.",
      40
    );
  } else if (data.isInitialized !== true) {
    unknowns.push(
      "Mint initialization durumu belirsiz."
    );
  }

  // CREATOR BALANCE

  if (data.creatorPercent == null) {
    unknowns.push(
      "Creator bakiyesi bilinmiyor."
    );
  } else if (data.creatorPercent >= 20) {
    addRisk(
      "CREATOR_HIGH",
      "Creator bakiyesi arzin %20 veya uzerinde.",
      25
    );
  } else if (data.creatorPercent >= 10) {
    addRisk(
      "CREATOR_MEDIUM",
      "Creator bakiyesi arzin %10 veya uzerinde.",
      15
    );
  } else if (data.creatorPercent >= 5) {
    addRisk(
      "CREATOR_LOW",
      "Creator bakiyesi arzin %5 veya uzerinde.",
      5
    );
  }

  // HOLDER CONCENTRATION

  if (
    data.top10HolderPercent != null &&
    data.top10HolderPercent >= 40
  ) {
    warnings.push({
      code: "HOLDER_CONCENTRATION",

      label:
        "Orneklenen hesaplarda yuksek yogunluk. Havuzlar incelenmeli.",

      points: 0,
    });
  }

  if (!data.holderSnapshotConsistent) {
    unknowns.push(
      "Holder ve arz snapshot uyumu dogrulanamadi."
    );
  }

  if (!data.curveExclusionKnown) {
    unknowns.push(
      "Bonding Curve hesabi ayristirilamadi."
    );
  }

  if (
    data.unresolvedHolderPercent === null ||
    data.unresolvedHolderPercent > 0
  ) {
    unknowns.push(
      "Bazi holder hesap sahipleri belirsiz."
    );
  }

  // TOKEN EXTENSIONS

  const extensionNames = [
    ...new Set(
      data.extensions
        .map(
          (item) =>
            item?.extension
        )
        .filter(
          (name) =>
            typeof name === "string"
        )
    ),
  ];

  if (!data.extensionsKnown) {
    unknowns.push(
      "Token-2022 eklentileri tam dogrulanamadi."
    );
  }

  const riskyExtensions = [
    {
      name: "permanentDelegate",
      points: 20,
      label: "Permanent Delegate mevcut.",
    },
    {
      name: "transferHook",
      points: 15,
      label: "Transfer Hook mevcut.",
    },
    {
      name: "nonTransferable",
      points: 35,
      label: "Token transfer edilemez olabilir.",
    },
    {
      name: "transferFeeConfig",
      points: 5,
      label: "Transfer ucreti eklentisi mevcut.",
    },
    {
      name: "pausableConfig",
      points: 15,
      label: "Transfer duraklatma eklentisi mevcut.",
    },
  ];

  for (const extension of riskyExtensions) {
    if (
      extensionNames.includes(
        extension.name
      )
    ) {
      addRisk(
        extension.name,
        extension.label,
        extension.points
      );
    }
  }

  const defaultState =
    data.extensions.find(
      (item) =>
        item?.extension ===
        "defaultAccountState"
    );

  if (
    defaultState?.state?.state === "frozen" ||
    defaultState?.state === "frozen"
  ) {
    addRisk(
      "DEFAULT_FROZEN",
      "Yeni token hesaplari varsayilan olarak donuk.",
      25
    );
  }

  // SECURITY LIMITATIONS

  unknowns.push(
    "Holder dagilimi sinirli ornekleme dayaniyor."
  );

  unknowns.push(
    "Tum likidite havuzlari ve baglantili cuzdanlar ayristirilmadi."
  );

  unknowns.push(
    "Transfer davranisi ve satis yapilabilirligi tam test edilmedi."
  );

  score = Math.max(
    0,
    Math.min(100, score)
  );

  let riskLevel = "low";

  if (score >= 70) {
    riskLevel = "critical";
  } else if (score >= 40) {
    riskLevel = "high";
  } else if (score >= 20) {
    riskLevel = "medium";
  }

  const coreChecksKnown =
    data.mintAuthorityKnown &&
    data.freezeAuthorityKnown &&
    data.extensionsKnown &&
    data.creatorBalanceKnown &&
    data.isInitialized === true;

  return {
    riskScore: score,

    riskLevel,

    riskScoreProvisional: true,

    riskWarnings: warnings,

    securityChecks: checks,

    securityUnknowns: unknowns,

    extensionNames,

    securityCoreChecksKnown:
      coreChecksKnown,

    securityFullyVerified: false,

    sellabilityVerified: false,
  };
}

// ==================================================
// SINGLE TOKEN ANALYSIS
// ==================================================

async function analyzeToken(
  token,
  curve,
  market,
  selection
) {
  const mint = token.mint;

  const analysisStartedAt = Date.now();

  const rpcBefore =
    counters.rpcRequests;

  // 1. MINT INFORMATION

  const mintInfo =
    await getMintInfo(mint);

  // 2. LARGEST TOKEN ACCOUNTS

  const largest =
    await getLargestAccounts(mint);

  // 3. ACCOUNT OWNERS

  const ownerResult =
    await getAccountOwners(
      largest.accounts.map(
        (account) => account.address
      )
    );

  // 4. HOLDER DISTRIBUTION

  const curveAddress =
    validAddress(curve?.curveAddress)
      ? curve.curveAddress
      : null;

  const holderData =
    analyzeHolders({
      mint,

      largestAccounts:
        largest.accounts,

      owners:
        ownerResult.owners,

      supplyRaw:
        mintInfo.supplyRaw,

      curveAddress,
    });

  // 5. CREATOR BALANCE

  const curveFresh =
    isFresh(
      curve?.curveUpdatedAt,
      CURVE_STALE_MS
    ) &&
    (
      curve?.curveStatus === "active" ||
      curve?.curveStatus === "completed"
    );

  const creator =
    curveFresh &&
    validAddress(curve?.curveCreator)
      ? curve.curveCreator
      : null;

  let creatorData =
    unknownCreatorBalance();

  let creatorError = null;

  if (creator) {
    try {
      creatorData =
        await getCreatorBalance(
          creator,
          mint,
          mintInfo.supplyRaw
        );
    } catch (error) {
      if (isRateLimit(error)) {
        throw error;
      }

      creatorError = safeError(error);

      console.log(
        "CREATOR ERROR:",
        creatorError
      );
    }
  }

  // 6. RISK ANALYSIS

  const risk = calculateRisk({
    ...mintInfo,
    ...holderData,
    ...creatorData,
  });

  const completedAt = Date.now();

  // 7. RESULT

  return {
    securityStatus: "analyzed",

    securityVersion: VERSION,

    tokenProgram:
      mintInfo.tokenProgram,

    tokenProgramAddress:
      mintInfo.tokenProgramAddress,

    mintAuthority:
      mintInfo.mintAuthority,

    freezeAuthority:
      mintInfo.freezeAuthority,

    mintAuthorityActive:
      mintInfo.mintAuthorityKnown
        ? Boolean(mintInfo.mintAuthority)
        : null,

    freezeAuthorityActive:
      mintInfo.freezeAuthorityKnown
        ? Boolean(mintInfo.freezeAuthority)
        : null,

    mintAuthorityKnown:
      mintInfo.mintAuthorityKnown,

    freezeAuthorityKnown:
      mintInfo.freezeAuthorityKnown,

    tokenDecimals:
      mintInfo.decimals,

    tokenSupplyRaw:
      mintInfo.supplyRaw,

    tokenInitialized:
      mintInfo.isInitialized,

    tokenExtensions:
      mintInfo.extensions,

    tokenExtensionsKnown:
      mintInfo.extensionsKnown,

    securityCreator:
      creator,

    securityCreatorSource:
      creator
        ? "curve_account"
        : null,

    creatorBalanceError:
      creatorError,

    ...holderData,

    ...creatorData,

    ...risk,

    securityMarketPair:
      market?.pairAddress ?? null,

    securityMintSlot:
      mintInfo.slot,

    securityHolderSlot:
      largest.slot,

    securityOwnerSlot:
      ownerResult.slot,

    securityMintObservedAt:
      mintInfo.observedAt,

    securityHolderObservedAt:
      largest.observedAt,

    securityStartedAt:
      analysisStartedAt,

    securityAttemptAt:
      analysisStartedAt,

    securityUpdatedAt:
      completedAt,

    securityDurationMs:
      completedAt - analysisStartedAt,

    securityRpcRequests:
      counters.rpcRequests - rpcBefore,

    securityPriorityType:
      selection.type,

    securityPriorityScore:
      selection.score,

    securitySelectionReason:
      selection.reason,

    securityOpportunityUpdatedAt:
      selection.opportunityUpdatedAt,

    securitySnapshotAtomic: false,

    securityError: null,
  };
}

// ==================================================
// DYNAMIC OPPORTUNITY PRIORITY
// ==================================================

function getPriorityMap() {
  const opportunity = safeObject(
    readJson(OPPORTUNITY_FILE, {})
  );

  const priorityMap = new Map();

  if (
    !isFresh(
      opportunity.updatedAt,
      OPPORTUNITY_STALE_MS
    )
  ) {
    return priorityMap;
  }

  const candidates = Array.isArray(
    opportunity.securityPriorityCandidates
  )
    ? opportunity.securityPriorityCandidates
    : [];

  for (const candidate of candidates) {
    if (
      !candidate ||
      !validAddress(candidate.mint) ||
      candidate.opportunityBlocked === true ||
      candidate.requiresSecurityReview !== true
    ) {
      continue;
    }

    const score = isNumber(
      candidate.securityPriorityScore
    )
      ? Math.max(
          0,
          Math.min(
            100,
            candidate.securityPriorityScore
          )
        )
      : 0;

    const previous =
      priorityMap.get(candidate.mint);

    if (
      previous &&
      previous.score >= score
    ) {
      continue;
    }

    priorityMap.set(
      candidate.mint,
      {
        score,

        symbol:
          candidate.symbol ?? null,

        momentumScore:
          candidate.momentumScore ?? null,

        netSol:
          candidate.solFlow?.netSol ?? null,

        updatedAt:
          opportunity.updatedAt,
      }
    );
  }

  return priorityMap;
}

// ==================================================
// CACHE AND RETRY CONTROL
// ==================================================

function needsAnalysis(
  token,
  curve,
  priority,
  now
) {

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


  if (!previous) {
    return true;
  }

  const lastAttempt =
    previous.securityAttemptAt ??
    previous.securityUpdatedAt ??
    0;

  if (
    previous.securityStatus === "error"
  ) {
    return (
      now - lastAttempt >=
      ERROR_RETRY_DURATION
    );
  }

  const currentCreator =
    isFresh(
      curve?.curveUpdatedAt,
      CURVE_STALE_MS,
      now
    ) &&
    (
      curve?.curveStatus === "active" ||
      curve?.curveStatus === "completed"
    ) &&
    validAddress(curve?.curveCreator)
      ? curve.curveCreator
      : null;

  if (
    currentCreator &&
    currentCreator !==
      previous.securityCreator
  ) {
    return (
      now - lastAttempt >=
      ERROR_RETRY_DURATION
    );
  }

  const cacheDuration = priority
    ? PRIORITY_CACHE_DURATION
    : age <= 300000
      ? CACHE_DURATION
      : 900000;

  return (
    now -
      (previous.securityUpdatedAt ?? 0) >=
    cacheDuration
  );
}

// ==================================================
// SELECT NEXT TOKEN
// ==================================================

function selectNextToken({
  tokens,
  curves,
  priorityMap,
  processedMints,
  priorityCount,
}) {
  const now = Date.now();

  const unique = new Map();

  for (const token of tokens) {
    if (
      token &&
      validAddress(token.mint) &&
      !unique.has(token.mint)
    ) {
      unique.set(
        token.mint,
        token
      );
    }
  }

  const candidates = [];
  const requested = safeObject(readJson(path.join(DATA_DIR, "real-security-request.json"), {}));
  const requestedMint = validAddress(requested.mint) &&
    isFresh(requested.requestedAt, 60000, now) ? requested.mint : null;

  for (const token of unique.values()) {
    if (
      processedMints.has(token.mint)
    ) {
      continue;
    }

    const prior = security[token.mint];
    const requestedRefresh = token.mint === requestedMint &&
      now - (prior?.securityAttemptAt ?? 0) >= 10000 &&
      (prior?.securityStatus !== "analyzed" || !isFresh(prior?.securityUpdatedAt, 120000, now));
    const priority = requestedRefresh
      ? { score: 101, updatedAt: requested.requestedAt }
      : priorityMap.get(token.mint);

    if (
      !requestedRefresh && !needsAnalysis(
        token,
        curves[token.mint],
        priority,
        now
      )
    ) {
      continue;
    }

    const previous =
      security[token.mint];

    candidates.push({
      token,

      priority,

      previous,

      lastAnalyzedAt:
        previous?.securityUpdatedAt ?? 0,

      lastAttemptAt:
        previous?.securityAttemptAt ??
        previous?.securityUpdatedAt ??
        0,
    });
  }

  const priorityCandidates = candidates
    .filter(
      (item) => Boolean(item.priority)
    )
    .sort(
      (a, b) =>
        b.priority.score -
          a.priority.score ||
        a.lastAttemptAt -
          b.lastAttemptAt
    );

  const normalCandidates = candidates
    .filter(
      (item) => !item.priority
    )
    .sort((a, b) => {
      if (
        a.lastAttemptAt !== b.lastAttemptAt
      ) {
        return (
          a.lastAttemptAt -
          b.lastAttemptAt
        );
      }

      return (
        (b.token.detectedAt ?? 0) -
        (a.token.detectedAt ?? 0)
      );
    });

  const manual = priorityCandidates.find(
    item =>
      item.token.mint === requestedMint &&
      item.priority.score === 101
  );

  if (manual) {
    return {
      token: manual.token,
      type: "priority",
      score: 101,
      reason: "manual_security_priority",
      opportunityUpdatedAt: manual.priority.updatedAt
    };
  }

  // PRIORITY QUOTA

  if (
    priorityCount < MAX_PRIORITY_PER_ROUND &&
    priorityCandidates.length > 0
  ) {
    const selected =
      priorityCandidates[0];

    return {
      token: selected.token,

      type: "priority",

      score:
        selected.priority.score,

      reason:
        "opportunity_security_priority",

      opportunityUpdatedAt:
        selected.priority.updatedAt,
    };
  }

  // NORMAL QUEUE

  if (normalCandidates.length > 0) {
    const selected =
      normalCandidates[0];

    return {
      token: selected.token,

      type: "normal",

      score: null,

      reason: selected.previous
        ? "scheduled_refresh"
        : "new_token",

      opportunityUpdatedAt: null,
    };
  }

  return null;
}

// ==================================================
// CLEANUP OLD TOKENS
// ==================================================

function cleanup(tokens) {
  const activeMints = new Set(
    tokens
      .filter(
        (token) =>
          token &&
          validAddress(token.mint)
      )
      .map(
        (token) => token.mint
      )
  );

  for (const mint of Object.keys(security)) {
    if (!activeMints.has(mint)) {
      delete security[mint];
    }
  }
}

// ==================================================
// TERMINAL OUTPUT
// ==================================================

function printTokenResult(
  token,
  result,
  selection
) {
  console.log("");

  console.log(
    "=================================================="
  );

  console.log(
    selection.type === "priority"
      ? "ONCELIKLI GUVENLIK ANALIZI"
      : "NORMAL GUVENLIK ANALIZI"
  );

  console.log(
    "=================================================="
  );

  console.log(
    "Token:",
    token.symbol || token.mint
  );

  console.log(
    "Mint:",
    token.mint
  );

  console.log(
    "Oncelik puani:",
    selection.score ?? "-"
  );

  console.log(
    "Program:",
    result.tokenProgram
  );

  console.log(
    "Mint Authority:",
    formatAuthority(
      result.mintAuthorityActive
    )
  );

  console.log(
    "Freeze Authority:",
    formatAuthority(
      result.freezeAuthorityActive
    )
  );

  console.log(
    "Top 1 (ornek):",
    formatPercent(
      result.top1HolderPercent
    )
  );

  console.log(
    "Top 5 (ornek):",
    formatPercent(
      result.top5HolderPercent
    )
  );

  console.log(
    "Top 10 (ornek):",
    formatPercent(
      result.top10HolderPercent
    )
  );

  console.log(
    "Creator:",
    formatPercent(
      result.creatorPercent
    )
  );

  console.log(
    "Risk puani (gecici):",
    `${result.riskScore}/100`
  );

  console.log(
    "Risk seviyesi:",
    result.riskLevel.toUpperCase()
  );

  console.log(
    "Temel kontroller:",
    result.securityCoreChecksKnown
      ? "BILINIYOR"
      : "EKSIK"
  );

  console.log(
    "RPC istekleri:",
    result.securityRpcRequests
  );

  console.log(
    "Analiz suresi:",
    `${result.securityDurationMs} ms`
  );

  for (const warning of result.riskWarnings) {
    console.log(
      "UYARI:",
      warning.label
    );
  }

  console.log(
    "Holder analizi: KISMI"
  );

  console.log(
    "=================================================="
  );
}

// ==================================================
// ROUND SUMMARY
// ==================================================

function printRoundSummary({
  successful,
  failed,
  priorityCount,
  normalCount,
  durationMs,
  totalTokens,
}) {
  const records =
    Object.values(security);

  const analyzed = records.filter(
    (item) =>
      item.securityStatus === "analyzed"
  );

  const fresh = analyzed.filter(
    (item) =>
      isFresh(
        item.securityUpdatedAt,
        SECURITY_STALE_MS
      )
  );

  const priorityMap =
    getPriorityMap();

  console.log("");

  console.log(
    "=================================================="
  );

  console.log(
    `DYNAMIC SECURITY ENGINE V${VERSION} | ROUND ${round}`
  );

  console.log(
    "=================================================="
  );

  console.log(
    `Toplam token        : ${totalTokens}`
  );

  console.log(
    `Basarili analiz     : ${successful}`
  );

  console.log(
    `Basarisiz analiz    : ${failed}`
  );

  console.log(
    `Oncelikli secim     : ${priorityCount}`
  );

  console.log(
    `Normal secim        : ${normalCount}`
  );

  console.log(
    `Oncelik listesi     : ${priorityMap.size}`
  );

  console.log(
    `Kayitli analiz      : ${analyzed.length}`
  );

  console.log(
    `Guncel analiz       : ${fresh.length}`
  );

  console.log(
    `Toplam RPC istegi   : ${counters.rpcRequests}`
  );

  console.log(
    `RPC basarili        : ${counters.rpcSuccessful}`
  );

  console.log(
    `RPC basarisiz       : ${counters.rpcFailed}`
  );

  console.log(
    `RPC tekrar          : ${counters.rpcRetries}`
  );

  console.log(
    `Rate limit          : ${counters.rateLimits}`
  );

  console.log(
    `Kayit hatasi        : ${counters.saveErrors}`
  );

  console.log(
    `Tur suresi          : ${durationMs} ms`
  );

  console.log(
    "=================================================="
  );
}

// ==================================================
// MAIN SECURITY ROUND
// ==================================================

async function updateSecurity() {
  round++;

  counters.rounds++;

  const roundStartedAt =
    Date.now();

  let successful = 0;

  let failed = 0;

  let priorityCount = 0;

  let normalCount = 0;

  let totalTokens = 0;

  const processedMints = new Set();

  for (
    let index = 0;
    index < MAX_TOKENS_PER_ROUND;
    index++
  ) {
    if (
      stopping ||
      Date.now() < rpcCooldownUntil
    ) {
      break;
    }

    // Refresh all source files before
    // selecting the next token.

    const tokens = readJson(
      TOKEN_FILE,
      null
    );

    if (
      !Array.isArray(tokens) ||
      tokens.length === 0
    ) {
      console.log(
        "Token verisi bekleniyor."
      );

      break;
    }

    totalTokens = tokens.length;

    const curves = safeObject(
      readJson(CURVE_FILE, {})
    );

    const market = safeObject(
      readJson(MARKET_FILE, {})
    );

    const priorityMap =
      getPriorityMap();

    cleanup(tokens);

    const selection =
      selectNextToken({
        tokens,

        curves,

        priorityMap,

        processedMints,

        priorityCount,
      });

    if (!selection) {
      break;
    }

    const token =
      selection.token;

    processedMints.add(
      token.mint
    );

    currentToken = {
      mint: token.mint,

      symbol:
        token.symbol ?? null,
    };

    currentPriority = {
      type: selection.type,

      score: selection.score,
    };

    if (selection.type === "priority") {
      priorityCount++;
    } else {
      normalCount++;
    }

    saveStatus();

    try {
      const result =
        await analyzeToken(
          token,
          curves[token.mint],
          market[token.mint],
          selection
        );

      security[token.mint] =
        result;

      successful++;

      counters.analyzed++;

      if (selection.type === "priority") {
        counters.priorityAnalyzed++;
      } else {
        counters.normalAnalyzed++;
      }

      printTokenResult(
        token,
        result,
        selection
      );
    } catch (error) {
      if (stopping) {
        break;
      }

      failed++;

      counters.analysisErrors++;

      const previous =
        security[token.mint];

      security[token.mint] = {
        ...(previous ?? {}),

        securityStatus: "error",

        securityVersion: VERSION,

        securityAttemptAt:
          Date.now(),

        securityError:
          safeError(error),

        securityPriorityType:
          selection.type,

        securityPriorityScore:
          selection.score,
      };

      console.error(
        "SECURITY ERROR:",
        token.symbol || token.mint,
        safeError(error)
      );
    }

    currentToken = null;

    currentPriority = null;

    saveSecurity();

    saveStatus();
  }

  currentToken = null;

  currentPriority = null;

  saveSecurity();

  saveStatus(
    stopping
      ? "stopping"
      : "running"
  );

  printRoundSummary({
    successful,

    failed,

    priorityCount,

    normalCount,

    totalTokens,

    durationMs:
      Date.now() - roundStartedAt,
  });
}

// ==================================================
// GRACEFUL SHUTDOWN
// ==================================================

function stopEngine() {
  if (stopping) {
    return;
  }

  stopping = true;

  console.log("");

  console.log(
    "Security Engine durduruluyor..."
  );
}

process.on(
  "SIGINT",
  stopEngine
);

process.on(
  "SIGTERM",
  stopEngine
);

// ==================================================
// ENGINE START
// ==================================================

async function start() {
  security = safeObject(
    readJson(
      SECURITY_FILE,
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
    `DYNAMIC SECURITY ENGINE V${VERSION}`
  );

  console.log(
    "=================================================="
  );

  console.log(
    "Dynamic Opportunity Priority: ACTIVE"
  );

  console.log(
    "SPL Token Support: ACTIVE"
  );

  console.log(
    "Token-2022 Support: ACTIVE"
  );

  console.log(
    "Holder Analysis: PARTIAL"
  );

  console.log(
    "Risk Score: PROVISIONAL"
  );

  console.log(
    "RPC Rate Control: ACTIVE"
  );

  console.log(
    `RPC Minimum Interval: ${REQUEST_DELAY} ms`
  );

  console.log(
    `Refresh Interval: ${REFRESH_INTERVAL} ms`
  );

  console.log(
    `Priority Quota: ${MAX_PRIORITY_PER_ROUND}/${MAX_TOKENS_PER_ROUND}`
  );

  console.log(
    `Previous Records: ${Object.keys(security).length}`
  );


  console.log(
    "RPC baglantisi ilk analizde kontrol edilecek."
  );

  saveStatus();

  while (!stopping) {
    try {

      await waitForCooldown();

      if (stopping) break;

      await updateSecurity();
    } catch (error) {
      console.error(
        "ENGINE ERROR:",
        safeError(error)
      );
    }

    if (!stopping) {
      const deadline = Date.now() + REFRESH_INTERVAL;

      while (!stopping && Date.now() < deadline) {
        const req = safeObject(
          readJson(
            path.join(
              DATA_DIR,
              "real-security-request.json"
            ),
            {}
          )
        );

        const prior = security[req.mint];

        if (
          validAddress(req.mint) &&
          isFresh(req.requestedAt, 60000) &&
          Date.now() - (prior?.securityAttemptAt ?? 0) >= 10000 &&
          (
            prior?.securityStatus !== "analyzed" ||
            !isFresh(prior?.securityUpdatedAt, 120000)
          )
        ) {
          break;
        }

        await sleep(250);
      }
    }
  }

  currentToken = null;

  currentPriority = null;

  saveSecurity();

  saveStatus("stopped");

  console.log(
    "Security Engine stopped."
  );
}

start().catch((error) => {
  console.error(
    "FATAL ERROR:",
    safeError(error)
  );

  saveStatus("error");

  process.exitCode = 1;
});