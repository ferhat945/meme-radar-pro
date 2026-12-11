
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import dotenv from "dotenv";
import WebSocket from "ws";

import {
  consumePumpLogs,
  stopPumpConsumer,
} from "./pump-monitor.mjs";
import { PublicKey } from "@solana/web3.js";

dotenv.config({
  path: path.join(process.cwd(), ".env.local"),
});

// ==========================================
// MEME RADAR PRO
// WALLET INTELLIGENCE ENGINE V0.9.1
// ==========================================

const VERSION = "1.8.6";

const RPC_URL =
  process.env.HELIUS_RPC_URL ||
  process.env.SOLANA_RPC_URL ||
  process.env.RPC_URL ||
  (process.env.HELIUS_API_KEY
    ? `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`
    : "");

if (!RPC_URL) {
  console.error("RPC adresi bulunamadi.");
  process.exit(1);
}

const WS_URL = RPC_URL
  .replace(/^https:/, "wss:")
  .replace(/^http:/, "ws:");

const PUMP_PROGRAM =
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

const DATA_DIR = path.join(process.cwd(), "data");

const TOKENS_FILE = path.join(DATA_DIR, "tokens.json");
const CURVES_FILE = path.join(DATA_DIR, "curves.json");
const SECURITY_FILE = path.join(DATA_DIR, "security.json");
const WALLETS_FILE = path.join(DATA_DIR, "wallets.json");

const WALLETS_LIVE_FILE = path.join(
  DATA_DIR,
  "wallets-live.json"
);

const ARCHIVE_SAVE_INTERVAL = 15000;

let lastArchiveSavedAt = 0;
let liveSaveErrors = 0;
let archiveSaveErrors = 0;
let liveSaveCount = 0;
let archiveSaveCount = 0;
let lastLiveSaveDurationMs = null;

const WHALE_THRESHOLD_SOL = 5;

const MAX_EVENTS = 30000;
const MAX_PENDING = 15000;
const MAX_CANDIDATES = 10000;

const RETENTION_MS = 3600000;
const PENDING_TTL = 120000;
const CANDIDATE_TTL = 120000;

const SAVE_INTERVAL = 1000;
const RELOAD_INTERVAL = 2000;
const SUMMARY_INTERVAL = 30000;

const WINDOW_1M = 60000;
const WINDOW_5M = 300000;
const WINDOW_15M = 900000;

const TRADE_DISCRIMINATOR = crypto
  .createHash("sha256")
  .update("event:TradeEvent")
  .digest()
  .subarray(0, 8);

fs.mkdirSync(DATA_DIR, { recursive: true });

// ==========================================
// STATE
// ==========================================

let trackedTokens = new Map();
let curveData = {};
let securityData = {};

let events = new Map();
let pending = new Map();
let candidates = new Map();

let shuttingDown = false;
let saving = false;
let reloading = false;

let lastMessageAt = null;
let lastTradeAt = null;

let coverageStartAt = Date.now();
let coverageGaps = [];
let activeGap = Date.now();

let savePromise = null;
let websocketBlockedUntil = 0;

const channels = {
  processed: {
    socket: null,
    connected: false,
    subscriptionId: null,
    connectedAt: null,
    reconnectTimer: null,
    reconnectDelay: 1000,
  },

  confirmed: {
    socket: null,
    connected: false,
    subscriptionId: null,
    connectedAt: null,
    reconnectTimer: null,
    reconnectDelay: 1000,
  },
};

const counters = {
  notifications: 0,
  processedNotifications: 0,
  confirmedNotifications: 0,

  decoded: 0,
  tracked: 0,
  duplicates: 0,
  invalid: 0,

  processedDetected: 0,
  confirmedDetected: 0,
  matchedConfirmations: 0,
  confirmedWithoutProcessed: 0,

  failedTransactions: 0,
  pendingExpired: 0,
  pendingOverflow: 0,
  candidateExpired: 0,
  candidateOverflow: 0,
  recoveredCandidates: 0,

  nonSolOrUnknown: 0,
  unknownQuote: 0,
  nonSolQuote: 0,

  buys: 0,
  sells: 0,

  whaleBuys: 0,
  whaleSells: 0,

  creatorBuys: 0,
  creatorSells: 0,

  reconnects: 0,
  droppedEvents: 0,
  reclassifiedEvents: 0,
  saveErrors: 0,
};

const invalidReasons = {
  shortTradeEvent: 0,
  invalidBuyFlag: 0,
  invalidTimestamp: 0,
  zeroQuoteAmount: 0,
  zeroTokenAmount: 0,
  decodeException: 0,
};

const processedLatency = [];
const confirmedLatency = [];
const confirmationLatency = [];

const MAX_LATENCY_SAMPLES = 10000;

// ==========================================
// HELPERS
// ==========================================

async function readJson(file, fallback) {
  try {
    return JSON.parse(
      await fsp.readFile(file, "utf8")
    );
  } catch {
    return fallback;
  }
}

function safeError(error) {
  return String(error?.message || error)
    .split(RPC_URL)
    .join("[RPC]")
    .split(WS_URL)
    .join("[WEBSOCKET]")
    .replace(
      /api-key=[^&\s]+/gi,
      "api-key=[HIDDEN]"
    );
}

function shortAddress(address) {
  if (!address) return "-";

  return (
    address.slice(0, 6) +
    "..." +
    address.slice(-4)
  );
}

function formatNumber(value, digits = 4) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value)
  ) {
    return "-";
  }

  return value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}

function bytesToAddress(bytes) {
  return new PublicKey(
    new Uint8Array(bytes)
  ).toString();
}

function rawToNumber(value, decimals) {
  const result =
    Number(value) / Math.pow(10, decimals);

  return Number.isFinite(result)
    ? result
    : null;
}

function addLatency(array, value) {
  if (!Number.isFinite(value)) return;

  array.push(value);

  if (array.length > MAX_LATENCY_SAMPLES) {
    array.splice(
      0,
      array.length - MAX_LATENCY_SAMPLES
    );
  }
}

function latencyStats(values) {
  if (!values.length) {
    return {
      count: 0,
      min: null,
      max: null,
      average: null,
      p50: null,
      p95: null,
      p99: null,
    };
  }

  const sorted = [...values].sort(
    (a, b) => a - b
  );

  const percentile = (p) =>
    sorted[
      Math.max(
        0,
        Math.ceil(sorted.length * p) - 1
      )
    ];

  return {
    count: sorted.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],

    average:
      Math.round(
        sorted.reduce((a, b) => a + b, 0) /
          sorted.length
      ),

    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
  };
}

function rejectEvent(reason) {
  counters.invalid++;

  invalidReasons[reason] =
    (invalidReasons[reason] || 0) + 1;

  return null;
}

// ==========================================
// TOKEN METADATA
// ==========================================

function getCreator(mint) {
  const curve = curveData[mint];

  return typeof curve?.curveCreator === "string"
    ? curve.curveCreator
    : null;
}

function getQuoteStatus(mint) {
  const curve = curveData[mint];

  if (
    curve?.curveStatus !== "active" &&
    curve?.curveStatus !== "completed"
  ) {
    return "unknown";
  }

  if (curve.curveIsSolPair === true) {
    return "sol";
  }

  if (curve.curveIsSolPair === false) {
    return "non_sol";
  }

  return "unknown";
}

function getTokenDecimals(mint) {
  const security = securityData[mint];

  const decimals = security?.tokenDecimals;

  if (
    security?.securityStatus === "analyzed" &&
    Number.isInteger(decimals) &&
    decimals >= 0 &&
    decimals <= 18
  ) {
    return decimals;
  }

  return null;
}

function enrichEvent(event) {
  const token = trackedTokens.get(event.mint);

  const quoteStatus =
    event.eventQuoteStatus ?? getQuoteStatus(event.mint);

  const creator =
    event.eventCreator ?? getCreator(event.mint);

  const decimals =
    getTokenDecimals(event.mint);

  const solAmount =
    quoteStatus === "sol"
      ? rawToNumber(
          BigInt(event.quoteAmountRaw),
          9
        )
      : null;

  const tokenAmount =
    decimals !== null
      ? rawToNumber(
          BigInt(event.tokenAmountRaw),
          decimals
        )
      : null;

  return {
    ...event,

    symbol: token?.symbol ?? event.symbol ?? null,
    name: token?.name ?? event.name ?? null,

    quoteStatus,
    quoteSource: event.eventQuoteStatus ? "trade_event" : "curve_account",

    solAmount,
    tokenAmount,
    tokenDecimals: decimals,

    creator,

    creatorSource:
      event.eventCreator ? "trade_event" : creator ? "curve_account" : null,

    isCreator:
      creator === null
        ? null
        : creator === event.wallet,

    isWhale:
      solAmount === null
        ? null
        : solAmount >= WHALE_THRESHOLD_SOL,
  };
}

async function reloadTrackedTokens() {
  if (reloading) return;

  reloading = true;

  try {
    const [tokens, curves, security] =
      await Promise.all([
        readJson(TOKENS_FILE, null),
        readJson(CURVES_FILE, null),
        readJson(SECURITY_FILE, null),
      ]);

    if (Array.isArray(tokens)) {
      trackedTokens = new Map(
        tokens
          .filter(
            (token) =>
              typeof token?.mint === "string"
          )
          .map(
            (token) => [token.mint, token]
          )
      );
    }

    if (
      curves &&
      typeof curves === "object" &&
      !Array.isArray(curves)
    ) {
      curveData = curves;
    }

    if (
      security &&
      typeof security === "object" &&
      !Array.isArray(security)
    ) {
      securityData = security;
    }

    for (const [id, event] of candidates) {
      if (trackedTokens.has(event.mint)) {
        candidates.delete(id);

        if (!events.has(id)) {
          storeConfirmed(event);
          counters.recoveredCandidates++;
        }
      }
    }

    for (const [id, event] of events) {
      if (!trackedTokens.has(event.mint)) {
        continue;
      }

      const quote = event.eventQuoteStatus ?? getQuoteStatus(event.mint);
      const creator = event.eventCreator ?? getCreator(event.mint);
      const decimals = getTokenDecimals(event.mint);

      if (
        quote !== event.quoteStatus ||
        creator !== event.creator ||
        decimals !== event.tokenDecimals
      ) {
        events.set(id, enrichEvent(event));
        counters.reclassifiedEvents++;
      }
    }
  } finally {
    reloading = false;
  }
}

// ==========================================
// TRADE EVENT DECODER
// ==========================================

function decodeTradeEvent(base64) {
  try {
    const buffer = Buffer.from(base64, "base64");

    if (buffer.length < 8) return null;

    if (!buffer.subarray(0, 8).equals(TRADE_DISCRIMINATOR)) {
      return null;
    }

    if (buffer.length < 129) {
      return rejectEvent("shortTradeEvent");
    }

    const mint = bytesToAddress(buffer.subarray(8, 40));
    const legacySol = buffer.readBigUInt64LE(40);
    const tokenAmount = buffer.readBigUInt64LE(48);
    const buyFlag = buffer.readUInt8(56);

    if (buyFlag !== 0 && buyFlag !== 1) {
      return rejectEvent("invalidBuyFlag");
    }

    const wallet = bytesToAddress(buffer.subarray(57, 89));
    const timestamp = Number(buffer.readBigInt64LE(89)) * 1000;

    if (
      !Number.isSafeInteger(timestamp) ||
      timestamp <= 0 ||
      timestamp > Date.now() + 120000
    ) {
      return rejectEvent("invalidTimestamp");
    }

    if (tokenAmount === 0n) {
      return rejectEvent("zeroTokenAmount");
    }

    let quoteAmount = legacySol;
    let virtualQuote = buffer.readBigUInt64LE(97);
    let realQuote = buffer.readBigUInt64LE(113);

    let eventCreator = null;
    let eventQuoteMint = null;
    let eventQuoteStatus = null;
    let instructionName = null;
    let eventLayout = "legacy_prefix";

    const ZERO = "11111111111111111111111111111111";
    const WSOL = "So11111111111111111111111111111111111111112";

    if (buffer.length >= 209) {
      const creator = bytesToAddress(buffer.subarray(177, 209));
      eventCreator = creator === ZERO ? null : creator;
    }

    if (buffer.length >= 262) {
      const nameLength = buffer.readUInt32LE(258);
      const nameStart = 262;
      const nameEnd = nameStart + nameLength;

      if (nameLength <= 128 && nameEnd <= buffer.length) {
        instructionName = buffer
          .subarray(nameStart, nameEnd)
          .toString("utf8");

        const shareholdersOffset = nameEnd + 33;

        if (shareholdersOffset + 4 <= buffer.length) {
          const count = buffer.readUInt32LE(shareholdersOffset);

          if (count <= 1024) {
            const quoteOffset =
              shareholdersOffset + 4 + count * 34;

            if (quoteOffset + 56 <= buffer.length) {
              eventQuoteMint = bytesToAddress(
                buffer.subarray(quoteOffset, quoteOffset + 32)
              );

              quoteAmount = buffer.readBigUInt64LE(
                quoteOffset + 32
              );

              virtualQuote = buffer.readBigUInt64LE(
                quoteOffset + 40
              );

              realQuote = buffer.readBigUInt64LE(
                quoteOffset + 48
              );

              eventQuoteStatus =
                eventQuoteMint === ZERO ||
                eventQuoteMint === WSOL
                  ? "sol"
                  : "non_sol";

              eventLayout = "extended_quote";
            }
          }
        }
      }
    }

    if (quoteAmount === 0n) {
      return rejectEvent("zeroQuoteAmount");
    }

    return {
      mint,
      wallet,
      side: buyFlag === 1 ? "buy" : "sell",
      timestamp,

      quoteAmountRaw: quoteAmount.toString(),
      tokenAmountRaw: tokenAmount.toString(),

      legacySolAmountRaw: legacySol.toString(),

      virtualQuoteReservesRaw: virtualQuote.toString(),

      virtualTokenReservesRaw:
        buffer.readBigUInt64LE(105).toString(),

      realQuoteReservesRaw: realQuote.toString(),

      realTokenReservesRaw:
        buffer.readBigUInt64LE(121).toString(),

      eventCreator,
      eventQuoteMint,
      eventQuoteStatus,
      eventLayout,
      instructionName,

      eventDataLength: buffer.length,
      decoderVersion: VERSION,

      layoutIndependentlyVerified: false,
      idlLayoutChecked: true
    };

  } catch {
    return rejectEvent("decodeException");
  }
}

// ==========================================
// PROGRAM LOG SCOPE
// ==========================================

function extractTradeEvents(logs) {
  const stack = [];
  const result = [];

  for (let index = 0; index < logs.length; index++) {
    const log = logs[index];

    if (typeof log !== "string") continue;

    const invoke = log.match(
      /^Program (\S+) invoke \[(\d+)\]$/
    );

    if (invoke) {
      const depth = Number(invoke[2]);

      if (depth > 0) {
        stack.length = depth - 1;
        stack.push(invoke[1]);
      }

      continue;
    }

    const finished = log.match(
      /^Program (\S+) (success|failed:.*)$/
    );

    if (finished) {
      const position = stack.lastIndexOf(
        finished[1]
      );

      if (position >= 0) {
        stack.length = position;
      }

      continue;
    }

    if (
      stack[stack.length - 1] !== PUMP_PROGRAM
    ) {
      continue;
    }

    if (!log.startsWith("Program data: ")) {
      continue;
    }

    const trade = decodeTradeEvent(
      log.slice("Program data: ".length)
    );

    if (trade) {
      result.push({
        ...trade,
        logIndex: index,
      });
    }
  }

  return result;
}

// ==========================================
// EVENT IDENTITY
// ==========================================

function createEvent(trade, signature, slot) {
  return {
    ...trade,

    id: `${signature}:${trade.logIndex}`,

    signature,
    slot,

    detectedAt: Date.now(),

    source: "pump_trade_event",

    solscanUrl:
      `https://solscan.io/tx/${signature}`,

    walletUrl:
      `https://solscan.io/account/${trade.wallet}`,

    pumpUrl:
      `https://pump.fun/coin/${trade.mint}`,
  };
}

function sameTrade(a, b) {
  return (
    a.mint === b.mint &&
    a.wallet === b.wallet &&
    a.side === b.side &&
    a.quoteAmountRaw === b.quoteAmountRaw &&
    a.tokenAmountRaw === b.tokenAmountRaw
  );
}

// ==========================================
// PROCESSED EVENTS
// ==========================================

function processEarly(trade, signature, slot) {
  const event = createEvent(
    trade,
    signature,
    slot
  );

  if (
    pending.has(event.id) ||
    events.has(event.id) ||
    candidates.has(event.id)
  ) {
    counters.duplicates++;
    return;
  }

  const early = {
    ...event,

    commitment: "processed",
    confirmationStatus: "pending",

    processedAt: event.detectedAt,
    confirmedAt: null,

    detectionDelayMs:
      event.detectedAt - event.timestamp,
  };

  pending.set(event.id, early);

  counters.processedDetected++;

  if (trackedTokens.has(event.mint)) {
    addLatency(
      processedLatency,
      early.detectionDelayMs
    );
  }

  while (pending.size > MAX_PENDING) {
    pending.delete(
      pending.keys().next().value
    );

    counters.pendingOverflow++;
  }
}

// ==========================================
// CONFIRMED EVENTS
// ==========================================

function storeConfirmed(rawEvent) {
  if (events.has(rawEvent.id)) {
    counters.duplicates++;
    return;
  }

  const event = enrichEvent(rawEvent);

  events.set(event.id, event);

  counters.tracked++;

  if (event.side === "buy") {
    counters.buys++;

    if (event.isWhale === true) {
      counters.whaleBuys++;
    }

    if (event.isCreator === true) {
      counters.creatorBuys++;
    }
  } else {
    counters.sells++;

    if (event.isWhale === true) {
      counters.whaleSells++;
    }

    if (event.isCreator === true) {
      counters.creatorSells++;
    }
  }

  if (event.quoteStatus === "unknown") {
    counters.unknownQuote++;
    counters.nonSolOrUnknown++;
  }

  if (event.quoteStatus === "non_sol") {
    counters.nonSolQuote++;
    counters.nonSolOrUnknown++;
  }

  lastTradeAt = Date.now();

  printTrade(event);
}

function processConfirmed(
  trade,
  signature,
  slot
) {
  const event = createEvent(
    trade,
    signature,
    slot
  );

  if (
    events.has(event.id) ||
    candidates.has(event.id)
  ) {
    counters.duplicates++;
    pending.delete(event.id);
    return;
  }

  const early = pending.get(event.id);

  pending.delete(event.id);

  const matched =
    early && sameTrade(early, event);

  const confirmedAt = Date.now();

  const processedAt =
    matched ? early.processedAt : null;

  const detectedAt =
    processedAt ?? confirmedAt;

  const confirmed = {
    ...event,

    commitment: "confirmed",
    confirmationStatus: "confirmed",

    processedAt,
    confirmedAt,
    detectedAt,

    detectionDelayMs:
      detectedAt - event.timestamp,

    processedDelayMs:
      processedAt === null
        ? null
        : processedAt - event.timestamp,

    confirmedDelayMs:
      confirmedAt - event.timestamp,

    confirmationDelayMs:
      processedAt === null
        ? null
        : confirmedAt - processedAt,
  };

  counters.confirmedDetected++;

  if (matched) {
    counters.matchedConfirmations++;
  } else {
    counters.confirmedWithoutProcessed++;
  }

  if (trackedTokens.has(event.mint)) {
    addLatency(
      confirmedLatency,
      confirmed.confirmedDelayMs
    );

    if (matched) {
      addLatency(
        confirmationLatency,
        confirmed.confirmationDelayMs
      );
    }

    storeConfirmed(confirmed);
  } else {
    candidates.set(event.id, confirmed);

    while (candidates.size > MAX_CANDIDATES) {
      candidates.delete(
        candidates.keys().next().value
      );

      counters.candidateOverflow++;
    }
  }
}

// ==========================================
// TERMINAL OUTPUT
// ==========================================

function printTrade(event) {
  // Her islemi yazdirmak yerine
  // onemli islemleri yazdiriyoruz.

  if (
    event.isWhale !== true &&
    event.isCreator !== true
  ) {
    return;
  }

  const side =
    event.side === "buy" ? "ALIM" : "SATIM";

  const amount =
    event.quoteStatus === "sol"
      ? `${formatNumber(event.solAmount)} SOL`
      : event.quoteStatus === "non_sol"
        ? "SOL DISI"
        : "QUOTE BELIRSIZ";

  const labels = [];

  if (event.isWhale === true) {
    labels.push("BUYUK ISLEM");
  }

  if (event.isCreator === true) {
    labels.push("CREATOR");
  }

  console.log("---------------------------------");

  console.log(
    `${side} | ${
      event.symbol || shortAddress(event.mint)
    } | ${amount} | ${labels.join(" | ")}`
  );

  console.log("CUZDAN:", event.wallet);
  console.log("MINT:", event.mint);
  console.log("IMZA:", event.signature);

  console.log(
    "PROCESSED:",
    event.processedDelayMs === null
      ? "-"
      : `${event.processedDelayMs} ms`
  );

  console.log(
    "CONFIRMED:",
    `${event.confirmedDelayMs} ms`
  );

  console.log("---------------------------------");
}

// ==========================================
// COVERAGE TRACKING
// ==========================================

function updateCoverage() {
  const now = Date.now();

  if (channels.confirmed.connected) {
    if (activeGap !== null) {
      coverageGaps.push({
        from: activeGap,
        to: now,
      });

      activeGap = null;
    }
  } else if (activeGap === null) {
    activeGap = now;
  }
}

function getCoverage(windowMs, now) {
  const start = now - windowMs;

  const hasGap = coverageGaps.some(
    (gap) =>
      gap.from <= now &&
      gap.to >= start
  );

  const continuous =
    coverageStartAt <= start &&
    !hasGap &&
    activeGap === null &&
    channels.confirmed.connected;

  return {
    observationStartedAt: coverageStartAt,

    connectionGapDetected:
      hasGap || activeGap !== null,

    continuousConnectionWindow: continuous,

    // Eksiksiz zincir kapsami kanitlanmadi.
    fullObservationWindow: false,

    backfillEnabled: false,

    scope: "observed_pump_logs_only",

    droppedEvents: counters.droppedEvents,

    candidateOverflow:
      counters.candidateOverflow,
  };
}

// ==========================================
// WEBSOCKET MESSAGE
// ==========================================

function handleMessage(raw, mode) {
  const channel = channels[mode];

  lastMessageAt = Date.now();

  try {
    const message = JSON.parse(raw.toString());

    if (message.id === 1) {
      if (message.error) {
        if (
          /429|rate limit|quota|credit/i.test(
            String(message.error.code) + " " +
            String(message.error.message)
          )
        ) {
          websocketBlockedUntil =
            Date.now() + 15 * 60 * 1000;
        }
        console.error(
          `${mode} abonelik hatasi:`,
          message.error.code
        );

        channel.socket?.terminate();
        return;
      }

      if (typeof message.result === "number") {
        channel.subscriptionId = message.result;
        channel.connected = true;
        channel.connectedAt = Date.now();
        channel.reconnectDelay = 1000;

        updateCoverage();

        console.log(
          `${mode.toUpperCase()} aboneligi AKTIF.`
        );
      }

      return;
    }

    if (message.method !== "logsNotification") {
      return;
    }

    if (
      channel.subscriptionId === null ||
      message.params?.subscription !==
        channel.subscriptionId
    ) {
      return;
    }

    const result = message.params?.result;
    const value = result?.value;

    if (!value) return;

    counters.notifications++;

    if (mode === "processed") {
      counters.processedNotifications++;
    } else {
      counters.confirmedNotifications++;
    }

    if (value.err !== null) {
      if (mode === "confirmed") {
        counters.failedTransactions++;
      }

      return;
    }

    const signature = value.signature;
    const slot = result.context?.slot;

    if (
      typeof signature !== "string" ||
      !Number.isInteger(slot) ||
      !Array.isArray(value.logs)
    ) {
      return;
    }

    if (mode === "confirmed") {
      consumePumpLogs(value, slot);
    }

    const trades = extractTradeEvents(value.logs);

    for (const trade of trades) {
      counters.decoded++;

      if (mode === "processed") {
        processEarly(
          trade,
          signature,
          slot
        );
      } else {
        processConfirmed(
          trade,
          signature,
          slot
        );
      }
    }
  } catch (error) {
    console.error(
      `${mode} mesaj hatasi:`,
      safeError(error)
    );
  }
}

// ==========================================
// WEBSOCKET CONNECTION
// ==========================================

function scheduleReconnect(mode) {
  const channel = channels[mode];

  if (
    shuttingDown ||
    channel.reconnectTimer !== null
  ) {
    return;
  }

  const delay = Math.max(
    channel.reconnectDelay,
    websocketBlockedUntil - Date.now()
  );

  channel.reconnectDelay = Math.min(
    delay * 2,
    30000
  );

  counters.reconnects++;

  channel.reconnectTimer = setTimeout(() => {
    channel.reconnectTimer = null;
    connect(mode);
  }, delay);
}

function connect(mode) {
  if (shuttingDown) return;

  const channel = channels[mode];

  console.log(
    `${mode.toUpperCase()} baglantisi kuruluyor...`
  );

  const ws = new WebSocket(WS_URL, {
    handshakeTimeout: 15000,
  });

  channel.socket = ws;

  let alive = true;
  let subscribeTimer = null;

  const heartbeat = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }

    if (!alive) {
      ws.terminate();
      return;
    }

    alive = false;

    try {
      ws.ping();
    } catch {
      ws.terminate();
    }
  }, 15000);

  ws.on("pong", () => {
    alive = true;
  });

  ws.on("open", () => {
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,

        method: "logsSubscribe",

        params: [
          {
            mentions: [PUMP_PROGRAM],
          },
          {
            commitment: mode,
          },
        ],
      })
    );

    subscribeTimer = setTimeout(() => {
      if (!channel.connected) {
        ws.terminate();
      }
    }, 15000);
  });

  ws.on("message", (raw) => {
    alive = true;

    handleMessage(raw, mode);

    if (channel.connected && subscribeTimer) {
      clearTimeout(subscribeTimer);
      subscribeTimer = null;
    }
  });

  ws.on("error", (error) => {
    if (/\b429\b/.test(String(error?.message))) {
      websocketBlockedUntil =
        Date.now() + 15 * 60 * 1000;

      console.error(
        "WebSocket 429: 15 dakika bekleniyor."
      );
    }
    console.error(
      `${mode} WebSocket hatasi:`,
      safeError(error)
    );
  });

  ws.on("close", (code) => {
    clearInterval(heartbeat);

    if (subscribeTimer) {
      clearTimeout(subscribeTimer);
    }

    channel.connected = false;
    channel.subscriptionId = null;

    updateCoverage();

    console.log(
      `${mode.toUpperCase()} baglantisi kapandi:`,
      code
    );

    scheduleReconnect(mode);
  });
}

// ==========================================
// RETENTION
// ==========================================

function cleanup() {
  const now = Date.now();

  for (const [id, event] of pending) {
    if (now - event.detectedAt > PENDING_TTL) {
      pending.delete(id);
      counters.pendingExpired++;
    }
  }

  for (const [id, event] of candidates) {
    if (now - event.detectedAt > CANDIDATE_TTL) {
      candidates.delete(id);
      counters.candidateExpired++;
    }
  }

  for (const [id, event] of events) {
    if (event.timestamp < now - RETENTION_MS) {
      events.delete(id);
    }
  }

  while (events.size > MAX_EVENTS) {
    events.delete(events.keys().next().value);
    counters.droppedEvents++;
  }

  coverageGaps = coverageGaps.filter(
    (gap) => gap.to >= now - RETENTION_MS
  );
}

// ==========================================
// WINDOW STATISTICS
// ==========================================

function createWindowStats(
  tokenEvents,
  windowMs,
  now
) {
  const recent = tokenEvents.filter(
    (event) =>
      event.timestamp >= now - windowMs &&
      event.timestamp <= now &&
      event.commitment === "confirmed"
  );

  const buyers = new Set();
  const sellers = new Set();

  let buys = 0;
  let sells = 0;

  let buySolRaw = 0n;
  let sellSolRaw = 0n;

  let knownSolTrades = 0;
  let unknownQuoteTrades = 0;
  let nonSolTrades = 0;

  let whaleBuys = 0;
  let whaleSells = 0;

  let creatorBuys = 0;
  let creatorSells = 0;
  let creatorUnknownTrades = 0;

  for (const event of recent) {
    if (event.side === "buy") {
      buys++;
      buyers.add(event.wallet);
    } else {
      sells++;
      sellers.add(event.wallet);
    }

    if (event.quoteStatus === "sol") {
      knownSolTrades++;

      const amount = BigInt(
        event.quoteAmountRaw
      );

      if (event.side === "buy") {
        buySolRaw += amount;
      } else {
        sellSolRaw += amount;
      }
    } else if (
      event.quoteStatus === "non_sol"
    ) {
      nonSolTrades++;
    } else {
      unknownQuoteTrades++;
    }

    if (event.isWhale === true) {
      if (event.side === "buy") {
        whaleBuys++;
      } else {
        whaleSells++;
      }
    }

    if (event.isCreator === true) {
      if (event.side === "buy") {
        creatorBuys++;
      } else {
        creatorSells++;
      }
    }

    if (event.isCreator === null) {
      creatorUnknownTrades++;
    }
  }

  const total = buys + sells;

  const coverage =
    getCoverage(windowMs, now);

  return {
    observedTrades: total,

    buys,
    sells,

    uniqueBuyers: buyers.size,
    uniqueSellers: sellers.size,

    uniqueWallets:
      new Set([...buyers, ...sellers]).size,

    buyRatio:
      total > 0
        ? (buys / total) * 100
        : null,

    buySol:
      knownSolTrades > 0
        ? rawToNumber(buySolRaw, 9)
        : null,

    sellSol:
      knownSolTrades > 0
        ? rawToNumber(sellSolRaw, 9)
        : null,

    netSol:
      knownSolTrades > 0
        ? rawToNumber(
            buySolRaw - sellSolRaw,
            9
          )
        : null,

    buySolRaw:
      knownSolTrades > 0
        ? buySolRaw.toString()
        : null,

    sellSolRaw:
      knownSolTrades > 0
        ? sellSolRaw.toString()
        : null,

    knownSolTrades,
    unknownQuoteTrades,
    nonSolTrades,

    whaleBuys,
    whaleSells,

    creatorBuys,
    creatorSells,
    creatorUnknownTrades,

    solFlowPartial:
      unknownQuoteTrades > 0 ||
      !coverage.fullObservationWindow,

    coverage,
  };
}

// ==========================================
// SORT EVENTS
// ==========================================

function sortEvents(a, b) {
  return (
    b.timestamp - a.timestamp ||
    b.slot - a.slot ||
    b.logIndex - a.logIndex
  );
}

// ==========================================
// TOKEN STATISTICS
// ==========================================

function buildLivePrice(tokenEvents, now) {
  const event = tokenEvents[0];

  if (!event) return null;

  if (
    event.commitment !== "confirmed" ||
    event.importedFromPreviousSession === true ||
    event.eventLayout !== "extended_quote" ||
    event.eventQuoteStatus !== "sol" ||
    !Number.isInteger(event.tokenDecimals) ||
    event.tokenDecimals < 0 ||
    event.tokenDecimals > 18
  ) {
    return null;
  }

  const ageMs = now - event.timestamp;

  if (ageMs < 0 || ageMs > 5000) {
    return null;
  }

  const quote = Number(event.virtualQuoteReservesRaw);
  const tokens = Number(event.virtualTokenReservesRaw);

  if (
    !Number.isFinite(quote) ||
    !Number.isFinite(tokens) ||
    quote <= 0 ||
    tokens <= 0
  ) {
    return null;
  }

  const priceSol =
    (quote / 1e9) /
    (tokens / Math.pow(10, event.tokenDecimals));

  if (!Number.isFinite(priceSol) || priceSol <= 0) {
    return null;
  }

  return {
    priceSol,
    source: "pump_trade_event_reserves",
    commitment: "confirmed",
    eventTimestamp: event.timestamp,
    observedAt: event.confirmedAt,
    calculatedAt: now,
    ageMs,
    slot: event.slot,
    signature: event.signature,
    executableQuote: false,
    independentlyVerified: false
  };
}

function buildTokenStats(sorted, now) {
  const grouped = new Map();

  for (const event of sorted) {
    if (!trackedTokens.has(event.mint)) {
      continue;
    }

    if (!grouped.has(event.mint)) {
      grouped.set(event.mint, []);
    }

    grouped.get(event.mint).push(event);
  }

  const output = {};

  for (const [mint, tokenEvents] of grouped) {
    output[mint] = {
      mint,

      walletStatus: "observed",

      livePrice: channels.confirmed.connected
        ? buildLivePrice(tokenEvents, now)
        : null,
      walletUpdatedAt: now,

      walletLastTradeAt:
        tokenEvents[0]?.timestamp ?? null,

      walletCreator: getCreator(mint),

      walletQuoteStatus:
        getQuoteStatus(mint),

      walletStats1m:
        createWindowStats(
          tokenEvents,
          WINDOW_1M,
          now
        ),

      walletStats5m:
        createWindowStats(
          tokenEvents,
          WINDOW_5M,
          now
        ),

      walletStats15m:
        createWindowStats(
          tokenEvents,
          WINDOW_15M,
          now
        ),

      recentTrades:
        tokenEvents.slice(0, 20),

      recentWhaleTrades:
        tokenEvents
          .filter(
            (event) => event.isWhale === true
          )
          .slice(0, 10),

      recentCreatorTrades:
        tokenEvents
          .filter(
            (event) => event.isCreator === true
          )
          .slice(0, 10),
    };
  }

  return output;
}

// ==========================================
// WHALE WALLET STATISTICS
// ==========================================

function buildWalletStats(sorted, now) {
  const grouped = new Map();

  for (const event of sorted) {
    if (
      event.timestamp < now - WINDOW_15M ||
      event.timestamp > now
    ) {
      continue;
    }

    if (!grouped.has(event.wallet)) {
      grouped.set(event.wallet, {
        events: [],
        mints: new Set(),
      });
    }

    const entry = grouped.get(event.wallet);

    entry.events.push(event);
    entry.mints.add(event.mint);
  }

  const output = [];

  for (const [wallet, entry] of grouped) {
    const stats = createWindowStats(
      entry.events,
      WINDOW_15M,
      now
    );

    if (
      stats.whaleBuys === 0 &&
      stats.whaleSells === 0
    ) {
      continue;
    }

    output.push({
      wallet,

      observedTokenCount: entry.mints.size,

      ...stats,

      lastTradeAt:
        entry.events[0]?.timestamp ?? null,

      walletUrl:
        `https://solscan.io/account/${wallet}`,
    });
  }

  return output
    .sort(
      (a, b) =>
        (b.buySol ?? -1) -
        (a.buySol ?? -1)
    )
    .slice(0, 100);
}

// ==========================================
// ASYNC JSON SAVE
// ==========================================

async function writeWalletJson(file, value) {
  const tempFile = file + "." + process.pid + ".tmp";

  try {
    const serialized = JSON.stringify(value);

    await fsp.writeFile(
      tempFile,
      serialized,
      "utf8"
    );

    const retryable = new Set([
      "EPERM",
      "EBUSY",
      "EACCES"
    ]);

    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await fsp.rename(tempFile, file);
        return;
      } catch (error) {
        if (
          !retryable.has(error.code) ||
          attempt === 3
        ) {
          throw error;
        }

        await new Promise((resolve) =>
          setTimeout(resolve, 50 * (attempt + 1))
        );
      }
    }
  } finally {
    await fsp.unlink(tempFile).catch(() => {});
  }
}

function buildCompactTokenStats(tokenStats) {
  const compact = {};

  for (const [mint, token] of Object.entries(tokenStats)) {
    compact[mint] = {
      mint: token.mint,

      walletStatus: token.walletStatus,
      walletUpdatedAt: token.walletUpdatedAt,
      walletLastTradeAt: token.walletLastTradeAt,
      walletCreator: token.walletCreator,
      walletQuoteStatus: token.walletQuoteStatus,

      livePrice: token.livePrice,

      walletStats1m: token.walletStats1m,
      walletStats5m: token.walletStats5m,
      walletStats15m: token.walletStats15m
    };
  }

  return compact;
}

async function saveData() {
  if (saving) return savePromise;

  saving = true;

  savePromise = (async () => {
    try {
      cleanup();

      const now = Date.now();

      const archiveDue =
        shuttingDown ||
        lastArchiveSavedAt === 0 ||
        now - lastArchiveSavedAt >= ARCHIVE_SAVE_INTERVAL;

      const sorted = [...events.values()]
        .sort(sortEvents);

      const pendingTracked = [...pending.values()]
        .filter(
          (event) =>
            trackedTokens.has(event.mint)
        )
        .sort(
          (a, b) => b.detectedAt - a.detectedAt
        )
        .slice(0, 100)
        .map(enrichEvent);

      const output = {
        version: VERSION,
        subscriptionMode: "central_confirmed",
        processedEnabled: false,
        websocketBlockedUntil:
          websocketBlockedUntil > Date.now()
            ? websocketBlockedUntil
            : null,

        connected:
          channels.confirmed.connected,

        connectedAt:
          channels.confirmed.connectedAt,

        subscriptionId:
          channels.confirmed.subscriptionId,

        processedConnected:
          channels.processed.connected,

        confirmedConnected:
          channels.confirmed.connected,

        updatedAt: now,

        lastMessageAt,
        lastTradeAt,

        trackedTokenCount:
          trackedTokens.size,

        retainedEventCount:
          events.size,

        pendingEventCount:
          pending.size,

        candidateEventCount:
          candidates.size,

        whaleThresholdSol:
          WHALE_THRESHOLD_SOL,

        coverageStartAt,
        coverageGaps,
        activeGap,

        counters,
        invalidReasons,

        latency: {
          processed:
            latencyStats(processedLatency),

          confirmed:
            latencyStats(confirmedLatency),

          confirmation:
            latencyStats(confirmationLatency),
        },

        coverage:
          getCoverage(WINDOW_5M, now),

        observedStats5m:
          createWindowStats(
            sorted,
            WINDOW_5M,
            now
          ),

        tokenStats:
          buildTokenStats(sorted, now),

        whaleWallets:
          archiveDue
            ? buildWalletStats(sorted, now)
            : [],

        recentTrades:
          sorted.slice(0, 200),

        recentPendingTrades:
          pendingTracked,

        recentWhaleTrades:
          sorted
            .filter(
              (event) => event.isWhale === true
            )
            .slice(0, 100),

        recentCreatorTrades:
          sorted
            .filter(
              (event) => event.isCreator === true
            )
            .slice(0, 100),

        events: archiveDue
          ? [...events.values()]
          : [],
      };

      const liveOutput = {
        version: VERSION,
        snapshotType: "compact_live",

        subscriptionMode: output.subscriptionMode,

        connected: output.connected,
        connectedAt: output.connectedAt,
        confirmedConnected: output.confirmedConnected,
        processedConnected: output.processedConnected,

        updatedAt: output.updatedAt,
        lastMessageAt: output.lastMessageAt,
        lastTradeAt: output.lastTradeAt,

        trackedTokenCount: output.trackedTokenCount,
        retainedEventCount: output.retainedEventCount,

        coverage: output.coverage,

        counters: { ...counters },

        latency: output.latency,

        tokenStats: buildCompactTokenStats(
          output.tokenStats
        ),

        performance: {
          liveIntervalMs: SAVE_INTERVAL,
          archiveIntervalMs: ARCHIVE_SAVE_INTERVAL,
          liveSaveCount,
          archiveSaveCount,
          liveSaveErrors,
          archiveSaveErrors,
          lastArchiveSavedAt,
          lastLiveSaveDurationMs
        }
      };

      try {
        await writeWalletJson(
          WALLETS_LIVE_FILE,
          liveOutput
        );

        liveSaveCount++;
        lastLiveSaveDurationMs = Date.now() - now;

      } catch (error) {
        liveSaveErrors++;
        counters.saveErrors++;

        console.error(
          "LIVE JSON SAVE ERROR:",
          safeError(error)
        );
      }
      // EARLY_TRADE_FEED_V193
      // Independent output for early opportunity engine.
      try {
        const earlyTrades = [];

        for (const event of sorted) {
          const timestamp = Number(event.timestamp);

          if (
            !Number.isFinite(timestamp) ||
            timestamp < now - 60000 ||
            timestamp > now
          ) {
            continue;
          }

          if (
            event.eventQuoteStatus !== "sol" ||
            event.eventLayout !== "extended_quote" ||
            event.commitment !== "confirmed"
          ) {
            continue;
          }

          if (
            event.side !== "buy" &&
            event.side !== "sell"
          ) {
            continue;
          }

          const solAmount =
            Number(event.quoteAmountRaw) / 1e9;

          const realSolReserves =
            Number(event.realQuoteReservesRaw) / 1e9;

          if (
            !Number.isFinite(solAmount) ||
            solAmount <= 0 ||
            !Number.isFinite(realSolReserves) ||
            realSolReserves < 0
          ) {
            continue;
          }

          earlyTrades.push({
            id: event.id,
            mint: event.mint,
            wallet: event.wallet,

            side: event.side,
            timestamp,
            detectedAt: event.detectedAt ?? null,

            slot: event.slot ?? null,
            logIndex: event.logIndex ?? null,

            symbol: event.symbol ?? null,
            name: event.name ?? null,

            solAmount,
            realSolReserves,

            creator:
              event.eventCreator ??
              event.creator ??
              null,

            isCreator:
              event.isCreator === true ||
              (
                Boolean(event.eventCreator) &&
                event.wallet === event.eventCreator
              ),

            isWhale: event.isWhale === true,

            commitment: event.commitment,

            independentlyVerified:
              event.layoutIndependentlyVerified === true
          });
        }

        const earlyFeed = {
          version: "1.9.3",

          updatedAt: now,

          connected:
            channels.confirmed.connected,

          coverage: output.coverage,

          windowMs: 60000,

          heliusRpcRequests: 0,

          eventCount: earlyTrades.length,

          events: earlyTrades
        };

        await writeWalletJson(
          process.cwd() + "/data/early-trades.json",
          earlyFeed
        );

      } catch (earlyFeedError) {
        console.error(
          "EARLY FEED ERROR:",
          safeError(earlyFeedError)
        );
      }



      if (archiveDue) {
        try {
          await writeWalletJson(
            WALLETS_FILE,
            output
          );

          lastArchiveSavedAt = Date.now();
          archiveSaveCount++;

        } catch (error) {
          archiveSaveErrors++;
          counters.saveErrors++;

          console.error(
            "ARCHIVE JSON SAVE ERROR:",
            safeError(error)
          );
        }
      }
    } catch (error) {
      counters.saveErrors++;

      console.error(
        "JSON kayit hatasi:",
        safeError(error)
      );
    } finally {
      saving = false;
    }
  })();

  return savePromise;
}

// ==========================================
// LOAD PREVIOUS CONFIRMED EVENTS
// ==========================================

async function loadPreviousData() {
  const previous = await readJson(
    WALLETS_FILE,
    {}
  );

  if (!Array.isArray(previous.events)) {
    return;
  }

  const cutoff = Date.now() - RETENTION_MS;

  for (const event of previous.events) {
    if (
      typeof event?.id !== "string" ||
      typeof event?.mint !== "string" ||
      typeof event?.wallet !== "string" ||
      typeof event?.quoteAmountRaw !== "string" ||
      typeof event?.tokenAmountRaw !== "string" ||
      !/^\d+$/.test(event.quoteAmountRaw) ||
      !/^\d+$/.test(event.tokenAmountRaw) ||
      !Number.isFinite(event.timestamp) ||
      event.timestamp < cutoff ||
      event.commitment !== "confirmed" ||
      !["buy", "sell"].includes(event.side)
    ) {
      continue;
    }

    events.set(event.id, {
      ...event,

      confirmationStatus: "confirmed",

      processedAt:
        event.processedAt ?? null,

      confirmedAt:
        event.confirmedAt ??
        event.detectedAt ??
        null,

      processedDelayMs:
        event.processedDelayMs ?? null,

      confirmedDelayMs:
        event.confirmedDelayMs ??
        event.detectionDelayMs ??
        null,

      confirmationDelayMs:
        event.confirmationDelayMs ?? null,

      importedFromPreviousSession: true,
    });
  }

  cleanup();

  console.log(
    "Onceki oturumdan yuklenen islem:",
    events.size
  );
}

// ==========================================
// PERFORMANCE SUMMARY
// ==========================================

function printSummary() {
  const now = Date.now();

  const stats = createWindowStats(
    [...events.values()],
    WINDOW_5M,
    now
  );

  const early =
    latencyStats(processedLatency);

  const confirmed =
    latencyStats(confirmedLatency);

  console.log("");
  console.log("=================================");
  console.log("WALLET ENGINE V" + VERSION);
  console.log("=================================");

  console.log(
    "Processed:",
    channels.processed.connected
      ? "AKTIF"
      : "KAPALI"
  );

  console.log(
    "Confirmed:",
    channels.confirmed.connected
      ? "AKTIF"
      : "KAPALI"
  );

  console.log(
    "Takip edilen token:",
    trackedTokens.size
  );

  console.log(
    "Kayitli confirmed trade:",
    events.size
  );

  console.log(
    "Onay bekleyen:",
    pending.size
  );

  console.log(
    "Eslesen onay:",
    counters.matchedConfirmations
  );

  console.log(
    "Sonradan yakalanan token islemi:",
    counters.recoveredCandidates
  );

  console.log(
    "Yeniden siniflandirilan:",
    counters.reclassifiedEvents
  );

  console.log("---------------------------------");
  console.log("PERFORMANS - MILISANIYE");
  console.log("---------------------------------");

  console.log(
    "Processed ornek:",
    early.count
  );

  console.log(
    "Processed ortalama:",
    early.average
  );

  console.log(
    "Processed P50:",
    early.p50
  );

  console.log(
    "Processed P95:",
    early.p95
  );

  console.log(
    "Processed P99:",
    early.p99
  );

  console.log(
    "Confirmed ornek:",
    confirmed.count
  );

  console.log(
    "Confirmed ortalama:",
    confirmed.average
  );

  console.log(
    "Confirmed P95:",
    confirmed.p95
  );

  console.log("---------------------------------");
  console.log("SON 5 DAKIKA - CONFIRMED");
  console.log("---------------------------------");

  console.log("Alim:", stats.buys);
  console.log("Satim:", stats.sells);

  console.log(
    "Benzersiz alici:",
    stats.uniqueBuyers
  );

  console.log(
    "Benzersiz satici:",
    stats.uniqueSellers
  );

  console.log(
    "SOL girisi:",
    formatNumber(stats.buySol)
  );

  console.log(
    "SOL cikisi:",
    formatNumber(stats.sellSol)
  );

  console.log(
    "Net SOL:",
    formatNumber(stats.netSol)
  );

  console.log(
    "Belirsiz quote:",
    stats.unknownQuoteTrades
  );

  console.log(
    "SOL disi trade:",
    stats.nonSolTrades
  );

  console.log(
    "Creator alim:",
    stats.creatorBuys
  );

  console.log(
    "Creator satim:",
    stats.creatorSells
  );

  console.log("---------------------------------");
  console.log("VERI KALITESI");
  console.log("---------------------------------");

  console.log(
    "Gecersiz event:",
    counters.invalid
  );

  console.log(
    "Gecersiz nedenleri:",
    JSON.stringify(invalidReasons)
  );

  console.log(
    "Pending zaman asimi:",
    counters.pendingExpired
  );

  console.log(
    "Pending kapasite asimi:",
    counters.pendingOverflow
  );

  console.log(
    "Candidate kapasite asimi:",
    counters.candidateOverflow
  );

  console.log(
    "Yeniden baglanti:",
    counters.reconnects
  );

  console.log(
    "JSON kayit hatasi:",
    counters.saveErrors
  );

  console.log(
    "Live save count:",
    liveSaveCount
  );

  console.log(
    "Archive save count:",
    archiveSaveCount
  );

  console.log(
    "Live save errors:",
    liveSaveErrors
  );

  console.log(
    "Archive save errors:",
    archiveSaveErrors
  );

  console.log(
    "Live save duration MS:",
    lastLiveSaveDurationMs
  );

  console.log(
    "Kapsam:",
    "GOZLEMLENEN PUMP.FUN ISLEMLERI"
  );

  console.log(
    "Guncelleme:",
    new Date().toLocaleString("tr-TR")
  );

  console.log("=================================");
  console.log("");
}

// ==========================================
// SHUTDOWN
// ==========================================

let timers = [];

async function shutdown() {
  if (shuttingDown) return;

  shuttingDown = true;
  stopPumpConsumer();

  for (const timer of timers) {
    clearInterval(timer);
  }

  for (const channel of Object.values(channels)) {
    channel.connected = false;

    if (channel.reconnectTimer) {
      clearTimeout(channel.reconnectTimer);
    }

    try {
      channel.socket?.terminate();
    } catch {
      // Ignore shutdown errors.
    }
  }

  updateCoverage();

  if (savePromise) {
    await savePromise;
  }

  await saveData();

  console.log("Wallet Engine durduruldu.");

  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// ==========================================
// START
// ==========================================

async function main() {
  console.log("");
  console.log("=================================");
  console.log("MEME RADAR PRO");
  console.log("WALLET INTELLIGENCE ENGINE");
  console.log("VERSION " + VERSION);
  console.log("=================================");

  console.log(
    "Buyuk islem siniri:",
    WHALE_THRESHOLD_SOL + " SOL"
  );

  console.log(
    "Erken tespit: CONFIRMED ONLY"
  );

  console.log(
    "Istatistikler: CONFIRMED"
  );

  console.log(
    "Gecmis zincir backfill: KAPALI"
  );

  console.log(
    "Parite kaynagi: CURVE ACCOUNT"
  );

  console.log(
    "Token decimals: SECURITY ENGINE"
  );

  console.log("=================================");

  await reloadTrackedTokens();
  await loadPreviousData();
  await reloadTrackedTokens();

  console.log(
    "Takip edilen token:",
    trackedTokens.size
  );

  timers = [
    setInterval(
      reloadTrackedTokens,
      RELOAD_INTERVAL
    ),

    setInterval(
      saveData,
      SAVE_INTERVAL
    ),

    setInterval(
      printSummary,
      SUMMARY_INTERVAL
    ),
  ];

  await saveData();

  // One confirmed subscription for both engines.
  connect("confirmed");
}

main().catch((error) => {
  console.error(
    "Baslangic hatasi:",
    safeError(error)
  );

  process.exit(1);
});
