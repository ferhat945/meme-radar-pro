import fs from "node:fs";
import path from "node:path";

const VERSION = "3.4.6";

const files = {
  rate: "app/api/real-trading/rate-limit.ts",
  prices: "app/api/real-trading/prices/route.ts",
  dashboard: "app/components/RealTradingDashboard.tsx"
};

const backup = path.join(
  "backups",
  "v346-" + Date.now()
);

const original = {};
const updated = {};

for (const [name, file] of Object.entries(files)) {
  original[name] = fs.readFileSync(file, "utf8");
  updated[name] = original[name];
}

function replaceOnce(source, before, after) {
  const count = source.split(before).length - 1;

  if (count !== 1) {
    throw new Error(
      "Expected exactly one match: " +
      before.slice(0, 100) +
      " | Found: " + count
    );
  }

  return source.replace(before, after);
}

// ============================================
// JUPITER RATE CONTROL
// ============================================

updated.rate = `type RateState = {
  nextAt: number;
  foregroundPending?: number;
  cooldownUntil?: number;
};

const shared = globalThis as typeof globalThis & {
  realTradingJupiterRate?: RateState;
};

const state =
  shared.realTradingJupiterRate ??
  (shared.realTradingJupiterRate = {
    nextAt: 0,
    foregroundPending: 0,
    cooldownUntil: 0,
  });

const MIN_INTERVAL = 1100;
const MAX_FOREGROUND_WAIT = 3000;

function sleep(ms: number) {
  return new Promise<void>((resolve) =>
    setTimeout(resolve, ms)
  );
}

export function reportJupiterRateLimit(
  retryAfter?: string | null
) {
  let delay = 5000;

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds) && seconds >= 0) {
      delay = Math.max(5000, seconds * 1000);
    } else {
      const date = Date.parse(retryAfter);

      if (Number.isFinite(date)) {
        delay = Math.max(5000, date - Date.now());
      }
    }
  }

  state.cooldownUntil = Math.max(
    state.cooldownUntil ?? 0,
    Date.now() + delay
  );
}

export async function waitForJupiterSlot(
  background = false
) {
  if (background) {
    const now = Date.now();

    if (
      (state.foregroundPending ?? 0) > 0 ||
      now < state.nextAt ||
      now < (state.cooldownUntil ?? 0)
    ) {
      throw new Error("JUPITER_BUSY");
    }

    state.nextAt = now + MIN_INTERVAL;
    return;
  }

  state.foregroundPending =
    (state.foregroundPending ?? 0) + 1;

  const deadline =
    Date.now() + MAX_FOREGROUND_WAIT;

  try {
    while (true) {
      const now = Date.now();

      const availableAt = Math.max(
        state.nextAt,
        state.cooldownUntil ?? 0
      );

      if (availableAt <= now) {
        state.nextAt = now + MIN_INTERVAL;
        return;
      }

      if (
        availableAt > deadline ||
        now >= deadline
      ) {
        throw new Error("JUPITER_BUSY");
      }

      await sleep(
        Math.min(
          100,
          Math.max(1, availableAt - now)
        )
      );
    }
  } finally {
    state.foregroundPending = Math.max(
      0,
      (state.foregroundPending ?? 1) - 1
    );
  }
}
`;

// ============================================
// PRICE API
// ============================================

updated.prices = replaceOnce(
  updated.prices,
  'import { waitForJupiterSlot } from "../rate-limit";',
  'import { waitForJupiterSlot, reportJupiterRateLimit } from "../rate-limit";'
);

updated.prices = replaceOnce(
  updated.prices,
  `    if (!response.ok) {
      return respond({`,
  `    if (!response.ok) {
      if (response.status === 429) {
        reportJupiterRateLimit(
          response.headers.get("retry-after")
        );
      }

      return respond({`
);

// ============================================
// DASHBOARD PRICE POLLING
// ============================================

updated.dashboard = replaceOnce(
  updated.dashboard,
  `    async function loadPrices() {
      try {`,
  `    let failureCount = 0;

    async function loadPrices() {
      let nextDelay = 1200;

      try {`
);

updated.dashboard = replaceOnce(
  updated.dashboard,
  `          quoteLock.current ||
          priceMintsRef.current.length === 0`,
  `          document.visibilityState !== "visible" ||
          quoteLock.current ||
          priceMintsRef.current.length === 0`
);

updated.dashboard = replaceOnce(
  updated.dashboard,
  `        const data = await response.json();

        if (
          active &&
          response.ok &&
          data.success === true &&
          data.prices`,
  `        if (response.status === 429) {
          failureCount++;

          nextDelay = Math.min(
            30000,
            3000 * Math.pow(
              2,
              Math.min(failureCount - 1, 4)
            )
          );

          return;
        }

        const data = await response.json();

        if (
          active &&
          response.ok &&
          data.success === true &&
          data.prices`
);

updated.dashboard = replaceOnce(
  updated.dashboard,
  `          setJupiterPrices(data.prices);
          setPriceObservedAt(data.observedAt);
        }
      } catch {
        // Do not replace missing prices with zero.
      } finally {
        if (active) {
          timer = setTimeout(loadPrices, 1200);`,
  `          failureCount = 0;

          setJupiterPrices(data.prices);
          setPriceObservedAt(data.observedAt);
          setNow(Date.now());
        } else {
          failureCount++;
          nextDelay = Math.min(
            30000,
            2000 * failureCount
          );
        }
      } catch {
        failureCount++;

        nextDelay = Math.min(
          30000,
          2000 * failureCount
        );
      } finally {
        if (active) {
          timer = setTimeout(loadPrices, nextDelay);`
);

// ============================================
// VERSION AND ENCODING
// ============================================

updated.dashboard = updated.dashboard.replace(
  /Meme Radar Pro V3\.4\.1[^\r\n]*Jupiter \+ Phantom/,
  "Meme Radar Pro V3.4.6 | Jupiter + Phantom"
);

updated.dashboard = updated.dashboard.replace(
  /K\u00c3\u00a2r/g,
  "Kar"
);

// ============================================
// BACKUP
// ============================================

for (const [name, file] of Object.entries(files)) {
  const destination = path.join(backup, file);

  fs.mkdirSync(
    path.dirname(destination),
    { recursive: true }
  );

  fs.writeFileSync(
    destination,
    original[name],
    "utf8"
  );
}

// ============================================
// APPLY
// ============================================

try {
  for (const [name, file] of Object.entries(files)) {
    fs.writeFileSync(
      file,
      updated[name],
      "utf8"
    );

    console.log("UPDATED:", file);
  }
} catch (error) {
  for (const [name, file] of Object.entries(files)) {
    fs.writeFileSync(
      file,
      original[name],
      "utf8"
    );
  }

  throw error;
}

console.log("");
console.log("======================================");
console.log("MEME RADAR PRO V" + VERSION);
console.log("JUPITER OPTIMIZATION INSTALLED");
console.log("======================================");
console.log("Backup:", backup);
console.log("Live execution was not modified.");
console.log("Security checks were not modified.");
console.log("Opportunity scores were not modified.");
console.log("RPC consumption settings unchanged.");
console.log("======================================");
