
import fs from "node:fs/promises";
import path from "node:path";

// ============================================
// MEME RADAR PRO
// METADATA ENGINE V1.7.5
// ============================================

const VERSION = "1.7.5";

const DATA_DIR = path.join(process.cwd(), "data");

const TOKEN_FILE = path.join(DATA_DIR, "tokens.json");
const MARKET_FILE = path.join(DATA_DIR, "market.json");
const METADATA_FILE = path.join(DATA_DIR, "metadata.json");
const STATUS_FILE = path.join(DATA_DIR, "metadata-status.json");

const INTERVAL = 30000;
const MAX_PER_ROUND = 5;
const MAX_AGE = 60 * 60 * 1000;

const REQUEST_DELAY = 3000;
const RETRY_INTERVAL = 15 * 60 * 1000;
const GATEWAY_COOLDOWN = 15 * 60 * 1000;
const ERROR_COOLDOWN = 2 * 60 * 1000;

const REQUEST_TIMEOUT = 10000;
const MAX_BYTES = 256 * 1024;

const GATEWAYS = [
  "https://ipfs.io/ipfs/",
  "https://dweb.link/ipfs/",
  "https://gateway.pinata.cloud/ipfs/"
];

let stopping = false;
let metadata = {};
let round = 0;
let lastRequestAt = 0;

const startedAt = Date.now();

const gatewayStates = new Map(
  GATEWAYS.map((gateway) => [
    gateway,
    {
      blockedUntil: 0,
      requests: 0,
      successful: 0,
      failed: 0,
      rateLimits: 0
    }
  ])
);

const counters = {
  rounds: 0,
  requests: 0,
  successfulRequests: 0,
  failedRequests: 0,
  rateLimits: 0,
  dexResolved: 0,
  ipfsResolved: 0,
  cacheHits: 0,
  unsupported: 0,
  deferred: 0,
  saveErrors: 0
};

// ============================================
// HELPERS
// ============================================

async function sleep(ms) {
  const end = Date.now() + ms;

  while (!stopping && Date.now() < end) {
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.min(250, Math.max(0, end - Date.now()))
      )
    );
  }
}

function validMint(value) {
  return (
    typeof value === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
  );
}

function safeObject(value) {
  return value &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? value
    : {};
}

async function readJson(file, fallback) {
  try {
    const content = await fs.readFile(file, "utf8");

    return JSON.parse(
      content.replace(/^\uFEFF/, "")
    );
  } catch {
    return fallback;
  }
}

async function writeJson(file, data) {
  const temp = file + ".tmp";

  await fs.writeFile(
    temp,
    JSON.stringify(data, null, 2),
    "utf8"
  );

  await fs.rename(temp, file);
}

// ============================================
// IPFS VALIDATION
// ============================================

function parseIpfs(value) {
  if (typeof value !== "string") {
    return null;
  }

  const match = value.trim().match(
    /^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/(?:ipfs\.io|gateway\.pinata\.cloud|dweb\.link)\/ipfs\/)([a-zA-Z0-9]+)(?:\/([a-zA-Z0-9._/-]+))?$/
  );

  if (!match) {
    return null;
  }

  const cid = match[1];
  const suffix = match[2] || "";

  if (
    !/^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,120})$/.test(cid)
  ) {
    return null;
  }

  if (
    suffix.split("/").some(
      (part) => part === "." || part === ".."
    )
  ) {
    return null;
  }

  return {
    cid,
    suffix,
    resource: cid + (suffix ? "/" + suffix : "")
  };
}

function normalizeIpfsImage(value, gateway) {
  const parsed = parseIpfs(value);

  if (!parsed) {
    return null;
  }

  return gateway + parsed.resource;
}

function safeDexImage(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048
  ) {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    const host = url.hostname.toLowerCase();

    if (
      host !== "cdn.dexscreener.com" &&
      host !== "dexscreener.com" &&
      !host.endsWith(".dexscreener.com")
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

// ============================================
// GATEWAY MANAGEMENT
// ============================================

function getAvailableGateway() {
  const now = Date.now();

  const available = GATEWAYS.filter(
    (gateway) =>
      gatewayStates.get(gateway).blockedUntil <= now
  );

  if (available.length === 0) {
    return null;
  }

  return available.sort(
    (a, b) =>
      gatewayStates.get(a).requests -
      gatewayStates.get(b).requests
  )[0];
}

function getRetryAfter(response) {
  const value = response.headers.get("retry-after");

  if (!value) {
    return GATEWAY_COOLDOWN;
  }

  if (/^\d+$/.test(value.trim())) {
    return Math.max(
      GATEWAY_COOLDOWN,
      Number(value) * 1000
    );
  }

  const timestamp = Date.parse(value);

  if (Number.isFinite(timestamp)) {
    return Math.max(
      GATEWAY_COOLDOWN,
      timestamp - Date.now()
    );
  }

  return GATEWAY_COOLDOWN;
}

function blockGateway(gateway, duration) {
  const state = gatewayStates.get(gateway);

  state.blockedUntil = Math.max(
    state.blockedUntil,
    Date.now() + duration
  );
}

async function waitForRequestSlot() {
  const remaining =
    REQUEST_DELAY - (Date.now() - lastRequestAt);

  if (remaining > 0) {
    await sleep(remaining);
  }

  if (stopping) {
    throw new Error("Engine stopping");
  }

  lastRequestAt = Date.now();
}

// ============================================
// METADATA FETCH
// ============================================

async function fetchMetadata(resource, gateway) {
  await waitForRequestSlot();

  const state = gatewayStates.get(gateway);

  state.requests++;
  counters.requests++;

  const url = gateway + resource;

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json"
      },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT)
    });

    if (response.status === 429) {
      state.rateLimits++;
      counters.rateLimits++;

      const cooldown = getRetryAfter(response);

      // Respect the provider's rate limit.
      // Pause all IPFS requests for this period.
      for (const item of GATEWAYS) {
        blockGateway(item, cooldown);
      }

      await response.body?.cancel().catch(() => {});

      const error = new Error("HTTP 429");
      error.status = 429;
      throw error;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});

      const error = new Error(
        `HTTP ${response.status}`
      );

      error.status = response.status;

      throw error;
    }

    const contentLength = Number(
      response.headers.get("content-length")
    );

    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_BYTES
    ) {
      await response.body?.cancel().catch(() => {});

      throw new Error("Metadata too large");
    }

    if (!response.body) {
      throw new Error("Empty response");
    }

    const reader = response.body.getReader();

    const chunks = [];
    let size = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        size += value.byteLength;

        if (size > MAX_BYTES) {
          throw new Error("Metadata size limit");
        }

        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }

    const result = JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );

    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error("Invalid metadata");
    }

    state.successful++;
    counters.successfulRequests++;

    return result;

  } catch (error) {
    state.failed++;
    counters.failedRequests++;

    if (
      error.status !== 429 &&
      error.status !== 404 &&
      error.status !== 410
    ) {
      blockGateway(gateway, ERROR_COOLDOWN);
    }

    throw error;
  }
}

// ============================================
// CACHE AND STATUS
// ============================================

async function saveMetadata() {
  try {
    await writeJson(METADATA_FILE, metadata);
  } catch (error) {
    counters.saveErrors++;

    console.log(
      "METADATA SAVE ERROR:",
      error.message
    );
  }
}

function buildGatewayStatus() {
  const now = Date.now();

  return GATEWAYS.map((gateway) => {
    const state = gatewayStates.get(gateway);

    return {
      gateway,
      available: state.blockedUntil <= now,
      blockedUntil: state.blockedUntil || null,
      remainingCooldownSeconds: Math.max(
        0,
        Math.ceil((state.blockedUntil - now) / 1000)
      ),
      requests: state.requests,
      successful: state.successful,
      failed: state.failed,
      rateLimits: state.rateLimits
    };
  });
}

async function saveStatus(status = "running") {
  try {
    await writeJson(STATUS_FILE, {
      version: VERSION,
      status,
      startedAt,
      updatedAt: Date.now(),
      round,
      heliusRpcRequests: 0,
      cached: Object.keys(metadata).length,

      resolved: Object.values(metadata).filter(
        (item) =>
          item?.metadataStatus === "resolved" &&
          typeof item.imageUrl === "string"
      ).length,

      counters: { ...counters },

      gateways: buildGatewayStatus(),

      settings: {
        interval: INTERVAL,
        maxPerRound: MAX_PER_ROUND,
        maxAge: MAX_AGE,
        requestDelay: REQUEST_DELAY,
        retryInterval: RETRY_INTERVAL,
        gatewayCooldown: GATEWAY_COOLDOWN,
        maxBytes: MAX_BYTES,
        dexPriority: true,
        heliusEnabled: false
      }
    });

  } catch (error) {
    counters.saveErrors++;

    console.log(
      "STATUS SAVE ERROR:",
      error.message
    );
  }
}

// ============================================
// METADATA RECORDS
// ============================================

function setResolved(token, imageUrl, source, gateway = null) {
  const now = Date.now();

  metadata[token.mint] = {
    metadataUrl: token.metadataUrl ?? null,
    imageUrl,
    metadataStatus: "resolved",
    metadataSource: source,
    metadataGateway: gateway,
    metadataAttemptAt: now,
    metadataUpdatedAt: now,
    metadataRetryAt: null,
    metadataError: null
  };
}

function setUnresolved(
  token,
  status,
  error = null,
  retryAt = null
) {
  const now = Date.now();

  metadata[token.mint] = {
    metadataUrl: token.metadataUrl ?? null,
    imageUrl: null,
    metadataStatus: status,
    metadataAttemptAt: now,
    metadataRetryAt: retryAt,
    metadataError: error
  };
}

// ============================================
// MAIN UPDATE
// ============================================

async function update() {
  const tokensRaw = await readJson(TOKEN_FILE, null);

  if (!Array.isArray(tokensRaw)) {
    console.log("Token data unavailable.");
    return;
  }

  const market = safeObject(
    await readJson(MARKET_FILE, {})
  );

  const now = Date.now();

  round++;
  counters.rounds++;

  const seen = new Set();

  const tokens = tokensRaw.filter((token) => {
    if (
      !token ||
      !validMint(token.mint) ||
      seen.has(token.mint)
    ) {
      return false;
    }

    seen.add(token.mint);

    return true;
  });

  const active = new Set(
    tokens.map((token) => token.mint)
  );

  for (const mint of Object.keys(metadata)) {
    if (!active.has(mint)) {
      delete metadata[mint];
    }
  }

  let dexResolved = 0;
  let ipfsResolved = 0;
  let cacheHits = 0;
  let failed = 0;
  let skipped = 0;
  let deferred = 0;
  let attempted = 0;

  const candidates = [];

  // ------------------------------------------
  // STEP 1: FREE DEX SCREENER METADATA
  // ------------------------------------------

  for (const token of tokens) {
    if (stopping) {
      break;
    }

    const previous = metadata[token.mint];

    const marketRecord = market[token.mint];

    const dexImage =
      marketRecord?.marketStatus === "indexed"
        ? safeDexImage(marketRecord.marketImageUrl)
        : null;

    if (dexImage) {
      if (
        previous?.metadataStatus === "resolved" &&
        previous.imageUrl === dexImage &&
        previous.metadataSource === "dexscreener"
      ) {
        cacheHits++;
        counters.cacheHits++;
        continue;
      }

      setResolved(
        token,
        dexImage,
        "dexscreener"
      );

      dexResolved++;
      counters.dexResolved++;

      continue;
    }

    if (
      previous?.metadataStatus === "resolved" &&
      previous.metadataUrl === token.metadataUrl &&
      typeof previous.imageUrl === "string" &&
      (
        safeDexImage(previous.imageUrl) ||
        parseIpfs(previous.imageUrl)
      )
    ) {
      cacheHits++;
      counters.cacheHits++;

      continue;
    }

    if (
      typeof token.detectedAt !== "number" ||
      !Number.isFinite(token.detectedAt) ||
      token.detectedAt > now + 60000 ||
      now - token.detectedAt > MAX_AGE
    ) {
      continue;
    }

    const parsed = parseIpfs(token.metadataUrl);

    if (!parsed) {
      if (
        previous?.metadataStatus !== "unsupported_uri" ||
        previous.metadataUrl !== token.metadataUrl
      ) {
        setUnresolved(
          token,
          "unsupported_uri",
          "Unsupported metadata URI"
        );

        counters.unsupported++;
      }

      skipped++;

      continue;
    }

    if (
      previous?.metadataUrl === token.metadataUrl
    ) {
      const retryAt =
        previous.metadataRetryAt ??
        (
          (previous.metadataAttemptAt || 0) +
          RETRY_INTERVAL
        );

      if (retryAt > now) {
        skipped++;
        continue;
      }
    }

    candidates.push({
      token,
      parsed,
      previous
    });
  }

  // Save DEX results before network requests.
  await saveMetadata();

  // ------------------------------------------
  // STEP 2: PRIORITIZE ACTIVE TOKENS
  // ------------------------------------------

  candidates.sort((a, b) => {
    const marketA = market[a.token.mint];
    const marketB = market[b.token.mint];

    const volumeA = Number(marketA?.volume5m) || 0;
    const volumeB = Number(marketB?.volume5m) || 0;

    if (volumeA !== volumeB) {
      return volumeB - volumeA;
    }

    const attemptA =
      a.previous?.metadataAttemptAt || 0;

    const attemptB =
      b.previous?.metadataAttemptAt || 0;

    if (attemptA !== attemptB) {
      return attemptA - attemptB;
    }

    return b.token.detectedAt - a.token.detectedAt;
  });

  const selected = candidates.slice(
    0,
    MAX_PER_ROUND
  );

  // ------------------------------------------
  // STEP 3: LIMITED IPFS REQUESTS
  // ------------------------------------------

  for (const item of selected) {
    if (stopping) {
      break;
    }

    const { token, parsed } = item;

    const gateway = getAvailableGateway();

    if (!gateway) {
      deferred += selected.length - attempted;

      console.log(
        "IPFS PAUSED: All gateways cooling down."
      );

      break;
    }

    attempted++;

    try {
      const info = await fetchMetadata(
        parsed.resource,
        gateway
      );

      const imageUrl = normalizeIpfsImage(
        info.image,
        gateway
      );

      if (!imageUrl) {
        setUnresolved(
          token,
          "image_unavailable",
          "Supported IPFS image not found",
          Date.now() + RETRY_INTERVAL
        );

        skipped++;

        continue;
      }

      setResolved(
        token,
        imageUrl,
        "ipfs_metadata",
        gateway
      );

      ipfsResolved++;
      counters.ipfsResolved++;

      console.log(
        "LOGO FOUND:",
        token.symbol || token.mint,
        imageUrl
      );

    } catch (error) {
      if (stopping) {
        break;
      }

      failed++;

      const state = gatewayStates.get(gateway);

      const retryAt = Math.max(
        Date.now() + RETRY_INTERVAL,
        state.blockedUntil
      );

      setUnresolved(
        token,
        error.status === 429
          ? "rate_limited"
          : "error",
        error.message,
        retryAt
      );

      console.log(
        "METADATA ERROR:",
        token.symbol || token.mint,
        error.message
      );

      if (error.status === 429) {
        console.log(
          "RATE LIMIT: IPFS requests paused."
        );

        console.log(
          "Retry after:",
          new Date(
            state.blockedUntil
          ).toLocaleString("tr-TR")
        );

        deferred += selected.length - attempted;

        break;
      }
    }
  }

  counters.deferred += deferred;

  await saveMetadata();
  await saveStatus();

  // ------------------------------------------
  // SUMMARY
  // ------------------------------------------

  console.log("");
  console.log("==================================");
  console.log("METADATA ENGINE V" + VERSION);
  console.log("ROUND:", round);
  console.log("==================================");
  console.log("Tracked tokens:", tokens.length);
  console.log("IPFS candidates:", candidates.length);
  console.log("IPFS attempted:", attempted);
  console.log("DEX resolved:", dexResolved);
  console.log("IPFS resolved:", ipfsResolved);
  console.log("Cache hits:", cacheHits);
  console.log("Skipped:", skipped);
  console.log("Failed:", failed);
  console.log("Deferred:", deferred);
  console.log("Cached records:", Object.keys(metadata).length);
  console.log("Total HTTP requests:", counters.requests);
  console.log("Total rate limits:", counters.rateLimits);
  console.log("Save errors:", counters.saveErrors);
  console.log("Helius RPC requests: 0");

  console.log("----------------------------------");
  console.log("GATEWAY STATUS");

  for (const item of buildGatewayStatus()) {
    console.log(
      item.gateway,
      item.available
        ? "AVAILABLE"
        : `COOLDOWN ${item.remainingCooldownSeconds}s`
    );
  }

  console.log("==================================");
}

// ============================================
// STARTUP
// ============================================

async function start() {
  await fs.mkdir(DATA_DIR, {
    recursive: true
  });

  metadata = safeObject(
    await readJson(METADATA_FILE, {})
  );

  // Restore gateway cooldowns after restart.
  const previousStatus = safeObject(
    await readJson(STATUS_FILE, {})
  );

  if (Array.isArray(previousStatus.gateways)) {
    for (const item of previousStatus.gateways) {
      const state = gatewayStates.get(item.gateway);

      if (
        state &&
        typeof item.blockedUntil === "number" &&
        Number.isFinite(item.blockedUntil)
      ) {
        state.blockedUntil = Math.max(
          0,
          item.blockedUntil
        );
      }
    }
  }

  console.log("==================================");
  console.log("MEME RADAR PRO");
  console.log("METADATA ENGINE V" + VERSION);
  console.log("==================================");
  console.log("Helius RPC: DISABLED");
  console.log("DEX metadata priority: ACTIVE");
  console.log("IPFS metadata: ACTIVE");
  console.log("Gateway protection: ACTIVE");
  console.log("Rate limit protection: ACTIVE");
  console.log("Persistent cache: ACTIVE");
  console.log("Max IPFS requests per round:", MAX_PER_ROUND);
  console.log("Request delay:", REQUEST_DELAY, "ms");
  console.log("Gateway cooldown:", GATEWAY_COOLDOWN / 60000, "min");
  console.log("Previous records:", Object.keys(metadata).length);
  console.log("==================================");

  await saveStatus();

  while (!stopping) {
    try {
      await update();

    } catch (error) {
      console.log(
        "ENGINE ERROR:",
        error.message
      );
    }

    if (!stopping) {
      await sleep(INTERVAL);
    }
  }

  await saveMetadata();
  await saveStatus("stopped");

  console.log("Metadata engine stopped.");
}

// ============================================
// GRACEFUL SHUTDOWN
// ============================================

process.on("SIGINT", () => {
  if (!stopping) {
    stopping = true;

    console.log(
      "\nMetadata engine stopping..."
    );
  }
});

process.on("SIGTERM", () => {
  stopping = true;
});

start().catch((error) => {
  console.error(
    "FATAL ERROR:",
    error.message
  );

  process.exitCode = 1;
});
