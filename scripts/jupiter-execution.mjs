import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";

export const WSOL =
  "So11111111111111111111111111111111111111112";

export const USDC =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const API = "https://api.jup.ag/swap/v1/quote";

const DEFAULT_SETTINGS = Object.freeze({
  slippageBps: 100,
  maxImpactPct: 2,
  maxQuoteAgeMs: 2000,
  minRealSol: 5,
  minLiquidityUsd: 10000,
  maxRoundTripLossPct: 5,
  requestIntervalMs: 1200,
  timeoutMs: 5000,
  cooldownMs: 60000,
});


const CONFIG_FILE = path.join(
  process.cwd(),
  "data",
  "strategy-realistic-config.json"
);

let activeSettings = { ...DEFAULT_SETTINGS };

export const SETTINGS = new Proxy(
  { ...DEFAULT_SETTINGS },
  {
    get(target, key) {
      return activeSettings[key] ?? target[key];
    }
  }
);

export function reloadExecutionSettings() {
  const saved = JSON.parse(
    fs.readFileSync(CONFIG_FILE, "utf8")
  );

  const next = { ...DEFAULT_SETTINGS };

  const limits = {
    slippageBps: [10, 500],
    maxImpactPct: [0.1, 10],
    maxRoundTripLossPct: [1, 15],
    maxQuoteAgeMs: [1000, 5000],
  };

  for (const [key, range] of Object.entries(limits)) {
    const value = saved[key] ?? DEFAULT_SETTINGS[key];

    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < range[0] ||
      value > range[1]
    ) {
      throw new Error("INVALID_JUPITER_SETTING_" + key);
    }

    next[key] = value;
  }

  if (!Number.isInteger(next.slippageBps)) {
    throw new Error("INVALID_SLIPPAGE_BPS");
  }

  activeSettings = next;
  return { ...activeSettings };
}

let lastRequestAt = 0;
let blockedUntil = 0;
let queue = Promise.resolve();

export const counters = {
  requests: 0,
  successful: 0,
  failed: 0,
  rateLimits: 0,
};

function validMint(mint) {
  return (
    typeof mint === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)
  );
}

function validAmount(value) {
  return (
    typeof value === "string" &&
    /^\d+$/.test(value) &&
    BigInt(value) > 0n
  );
}

async function requestQuote(
  inputMint,
  outputMint,
  amount
) {
  if (
    !validMint(inputMint) ||
    !validMint(outputMint) ||
    inputMint === outputMint ||
    !validAmount(String(amount))
  ) {
    throw new Error("INVALID_QUOTE_PARAMETERS");
  }

  if (Date.now() < blockedUntil) {
    throw new Error("JUPITER_COOLDOWN");
  }

  const wait = Math.max(
    0,
    SETTINGS.requestIntervalMs -
      (Date.now() - lastRequestAt)
  );

  if (wait > 0) await sleep(wait);

  const params = new URLSearchParams({
    inputMint,
    outputMint,
    amount: String(amount),
    swapMode: "ExactIn",
    slippageBps: String(SETTINGS.slippageBps),
  });

  const startedAt = Date.now();

  lastRequestAt = startedAt;
  counters.requests++;

  try {
    const headers = {
      Accept: "application/json",
    };

    if (process.env.JUPITER_API_KEY) {
      headers["x-api-key"] =
        process.env.JUPITER_API_KEY;
    }

    const response = await fetch(
      `${API}?${params}`,
      {
        headers,
        signal: AbortSignal.timeout(
          SETTINGS.timeoutMs
        ),
      }
    );

    if (response.status === 429) {
      counters.rateLimits++;

      const retry = Number(
        response.headers.get("retry-after")
      );

      blockedUntil =
        Date.now() +
        Math.max(
          SETTINGS.cooldownMs,
          Number.isFinite(retry)
            ? retry * 1000
            : 0
        );

      throw new Error("JUPITER_RATE_LIMIT");
    }

    if (!response.ok) {
      throw new Error(
        `JUPITER_HTTP_${response.status}`
      );
    }

    const q = await response.json();

    const receivedAt = Date.now();

    if (
      q.inputMint !== inputMint ||
      q.outputMint !== outputMint ||
      q.swapMode !== "ExactIn" ||
      String(q.inAmount) !== String(amount) ||
      !validAmount(q.outAmount) ||
      !validAmount(q.otherAmountThreshold) ||
      BigInt(q.otherAmountThreshold) >
        BigInt(q.outAmount) ||
      !Array.isArray(q.routePlan) ||
      q.routePlan.length === 0
    ) {
      throw new Error("INVALID_OR_MISSING_ROUTE");
    }

    const impactPct =
      Number(q.priceImpactPct) * 100;

    if (
      q.priceImpactPct == null ||
      !Number.isFinite(impactPct)
    ) {
      throw new Error("UNKNOWN_PRICE_IMPACT");
    }

    if (
      receivedAt - startedAt >
      SETTINGS.maxQuoteAgeMs
    ) {
      throw new Error("QUOTE_TOO_SLOW");
    }

    counters.successful++;

    return {
      inputMint,
      outputMint,
      inAmount: String(q.inAmount),
      outAmount: String(q.outAmount),
      minimumOut: String(
        q.otherAmountThreshold
      ),
      impactPct,
      slippageBps: SETTINGS.slippageBps,
      requestedAt: startedAt,
      receivedAt,
      latencyMs: receivedAt - startedAt,
      contextSlot: q.contextSlot ?? null,
      routes: q.routePlan.map(
        (r) => r.swapInfo?.label ?? "unknown"
      ),
      simulated: true,
      executionVerified: false,
    };
  } catch (error) {
    counters.failed++;
    throw error;
  }
}

export function getQuote(
  inputMint,
  outputMint,
  amount
) {
  const task = queue.then(() =>
    requestQuote(
      inputMint,
      outputMint,
      amount
    )
  );

  queue = task.catch(() => {});

  return task;
}

export function quoteFresh(quote) {
  return (
    quote &&
    Date.now() >= quote.requestedAt &&
    Date.now() - quote.requestedAt <=
      SETTINGS.maxQuoteAgeMs
  );
}

export async function checkEntry(
  mint,
  budgetUsdc
) {
  if (
    !Number.isFinite(budgetUsdc) ||
    budgetUsdc <= 0 ||
    budgetUsdc > 150
  ) {
    throw new Error("INVALID_BUDGET");
  }

  const amount = String(
    Math.floor(budgetUsdc * 1_000_000)
  );

  const buy = await getQuote(
    USDC,
    mint,
    amount
  );

  if (
    buy.impactPct > SETTINGS.maxImpactPct
  ) {
    throw new Error("BUY_IMPACT_TOO_HIGH");
  }

  // Muhafazakar hesap:
  // Alimda minimum token miktari kullanilir.

  const sell = await getQuote(
    mint,
    USDC,
    buy.minimumOut
  );

  if (
    sell.impactPct > SETTINGS.maxImpactPct
  ) {
    throw new Error("SELL_IMPACT_TOO_HIGH");
  }

  if (
    !quoteFresh(buy) ||
    !quoteFresh(sell)
  ) {
    throw new Error("ENTRY_QUOTES_EXPIRED");
  }

  const returnedUsdc =
    Number(sell.minimumOut) / 1_000_000;

  const roundTripLossPct =
    (
      (budgetUsdc - returnedUsdc) /
      budgetUsdc
    ) * 100;

  if (
    roundTripLossPct >
    SETTINGS.maxRoundTripLossPct
  ) {
    throw new Error(
      "ROUND_TRIP_LOSS_TOO_HIGH"
    );
  }

  return {
    mint,
    budgetUsdc,
    tokenAmountRaw: buy.minimumOut,
    returnedUsdc,
    roundTripLossPct,
    buy,
    sell,
    checkedAt: Date.now(),
    simulated: true,
    executionVerified: false,
  };
}

export async function checkExit(
  mint,
  tokenAmountRaw
) {
  reloadExecutionSettings();

  const quote = await getQuote(
    mint,
    USDC,
    String(tokenAmountRaw)
  );

  if (!quoteFresh(quote)) {
    throw new Error("EXIT_QUOTE_EXPIRED");
  }

  return {
    mint,
    tokenAmountRaw,
    expectedUsdc:
      Number(quote.outAmount) / 1_000_000,
    conservativeUsdc:
      Number(quote.minimumOut) / 1_000_000,
    impactPct: quote.impactPct,
    quote,
    simulated: true,
    executionVerified: false,
  };
}
export async function checkDynamicEntry(
  mint,
  availableUsdc = 150,
  minimumUsdc = 25
) {
  reloadExecutionSettings();

  const maximum = Math.min(150, availableUsdc);
  const minimum = Math.max(5, minimumUsdc);

  if (
    !Number.isFinite(maximum) ||
    !Number.isFinite(minimum) ||
    maximum < minimum
  ) {
    return {
      mint,
      accepted: false,
      selectedBudget: null,
      attempts: [{
        reason: "INSUFFICIENT_BUDGET",
        timestamp: Date.now(),
      }],
      checkedAt: Date.now(),
    };
  }

  const budgets = [
    ...new Set([
      Math.floor(maximum * 100) / 100,
      100,
      75,
      50,
      25,
      15,
      10,
      minimum,
    ])
  ]
    .filter(value =>
      value >= minimum && value <= maximum
    )
    .sort((a, b) => b - a);

  const attempts = [];

  const retryable = new Set([
    "BUY_IMPACT_TOO_HIGH",
    "SELL_IMPACT_TOO_HIGH",
    "ROUND_TRIP_LOSS_TOO_HIGH",
  ]);

  for (const budget of budgets) {
    if (budget > availableUsdc) {
      continue;
    }

    try {
      const result = await checkEntry(
        mint,
        budget
      );

      return {
        ...result,
        accepted: true,
        selectedBudget: budget,
        attempts,
      };
    } catch (error) {
      attempts.push({
        budget,
        reason: error.message,
        timestamp: Date.now(),
      });

      if (!retryable.has(error.message)) {
        break;
      }
    }
  }

  return {
    mint,
    accepted: false,
    selectedBudget: null,
    attempts,
    checkedAt: Date.now(),
  };
}