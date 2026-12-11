import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FILE = path.resolve(
  "scripts/early-opportunity-monitor.mjs"
);

const BACKUP = path.resolve(
  "backups",
  "v197-" + Date.now()
);

const original = fs.readFileSync(FILE, "utf8");

let updated = original.replace(/\r\n/g, "\n");

function replaceOnce(before, after) {
  const count = updated.split(before).length - 1;

  if (count !== 1) {
    throw new Error(
      "Expected unique block: " + before
    );
  }

  updated = updated.replace(before, after);
}

try {
  replaceOnce(
    'const VERSION = "1.9.6";',
    'const VERSION = "1.9.7";'
  );

  replaceOnce(
    "const priceHistory = new Map();",
    `const QUOTE_SETTINGS = {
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

const priceHistory = new Map();`
  );

  replaceOnce(
    "async function priceLoop() {",
    `async function getJupiterQuote(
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
    !/^\\d+$/.test(String(data.outAmount)) ||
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

async function priceLoop() {`
  );

  replaceOnce(
    `      records: opportunityHistory`,
    `      quoteDiagnostics: {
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

      records: opportunityHistory`
  );

  replaceOnce(
    `    scanLoop(),
    priceLoop(),
  ]);`,
    `    scanLoop(),
    priceLoop(),
    quoteLoop(),
  ]);`
  );

  fs.mkdirSync(BACKUP, {
    recursive: true
  });

  fs.writeFileSync(
    path.join(
      BACKUP,
      "early-opportunity-monitor.mjs"
    ),
    original
  );

  fs.writeFileSync(FILE, updated);

  try {
    execFileSync(
      process.execPath,
      ["--check", FILE],
      { stdio: "inherit" }
    );

  } catch (error) {
    fs.writeFileSync(FILE, original);
    throw error;
  }

  console.log("");
  console.log("==============================");
  console.log("V1.9.7 UPDATE SUCCESSFUL");
  console.log("==============================");
  console.log("JavaScript syntax: PASSED");
  console.log("Paper trade amount: 0.5 SOL");
  console.log("Jupiter buy quote: ENABLED");
  console.log("Jupiter sell quote: ENABLED");
  console.log("Maximum impact: 3%");
  console.log("Maximum round-trip loss: 7%");
  console.log("Real trading: DISABLED");
  console.log("Wallet signing: DISABLED");
  console.log("Additional Helius RPC: NONE");
  console.log("Other engines: UNCHANGED");
  console.log("Backup:", BACKUP);
  console.log("==============================");

} catch (error) {
  console.error(
    "UPDATE FAILED:",
    error.message
  );

  process.exitCode = 1;
}