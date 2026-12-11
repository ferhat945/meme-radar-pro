
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const VERSION = "2.1.1";

const dashboard =
  "app/components/RealTradingDashboard.tsx";

const quoteRoute =
  "app/api/real-trading/quote/route.ts";

const priceRoute =
  "app/api/real-trading/prices/route.ts";

const balanceRoute =
  "app/api/real-trading/balance/route.ts";

const backup = path.join(
  "backups",
  "v211-" + Date.now()
);

const originals = new Map();

function save(file, content) {
  if (!originals.has(file)) {
    const old = fs.existsSync(file)
      ? fs.readFileSync(file, "utf8")
      : null;

    originals.set(file, old);

    if (old !== null) {
      const destination = path.join(backup, file);

      fs.mkdirSync(path.dirname(destination), {
        recursive: true,
      });

      fs.writeFileSync(destination, old);
    }
  }

  fs.mkdirSync(path.dirname(file), {
    recursive: true,
  });

  fs.writeFileSync(file, content, "utf8");

  console.log("UPDATED:", file);
}

function replaceOnce(code, before, after) {
  code = code.replace(/\r\n/g, "\n");
  before = before.replace(/\r\n/g, "\n");
  after = after.replace(/\r\n/g, "\n");

  
  const count = code.split(before).length - 1;

  if (count !== 1) {
    throw new Error(
      "Expected unique code block: " +
      before.slice(0, 100)
    );
  }

  return code.replace(before, after);
}

try {
  let quote = fs.readFileSync(quoteRoute, "utf8");

  const limiterStart =
    quote.indexOf("async function waitForRateLimit()");

  const limiterEnd =
    quote.indexOf("async function getOrder(", limiterStart);

  if (limiterStart < 0 || limiterEnd < 0) {
    throw new Error("Jupiter limiter not found");
  }

  quote = quote.slice(0, limiterStart) +
    quote.slice(limiterEnd);

  quote = replaceOnce(
    quote,
    "const REQUEST_INTERVAL_MS = 1100;",
    ""
  );

  quote = replaceOnce(
    quote,
    "let nextRequestAt = 0;",
    ""
  );

  quote = replaceOnce(
    quote,
    "await waitForRateLimit();",
    "await waitForJupiterSlot();"
  );

  quote =
    'import { waitForJupiterSlot } from "../rate-limit";\n' +
    quote;

  save(quoteRoute, quote);

  save(
    "app/api/real-trading/rate-limit.ts",
    `type RateState = {
  nextAt: number;
};

const shared = globalThis as typeof globalThis & {
  realTradingJupiterRate?: RateState;
};

const state =
  shared.realTradingJupiterRate ??
  (shared.realTradingJupiterRate = {
    nextAt: 0,
  });

export async function waitForJupiterSlot(
  background = false
) {
  const now = Date.now();
  const scheduled = Math.max(now, state.nextAt);
  const delay = scheduled - now;

  if (delay > (background ? 0 : 3000)) {
    throw new Error("JUPITER_BUSY");
  }

  state.nextAt = scheduled + 1100;

  if (delay > 0) {
    await new Promise<void>((resolve) =>
      setTimeout(resolve, delay)
    );
  }
}
`
  );

  save(
    priceRoute,
    `import { NextResponse } from "next/server";
import { waitForJupiterSlot } from "../rate-limit";

const SOL =
  "So11111111111111111111111111111111111111112";

function respond(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");

    if (origin && origin !== new URL(request.url).origin) {
      return respond({ success: false }, 403);
    }

    const body = await request.json();

    if (!Array.isArray(body.mints)) {
      return respond({ success: false }, 400);
    }

    const mints = [
      ...new Set<string>(
        body.mints.filter(
          (mint: unknown): mint is string =>
            typeof mint === "string" &&
            /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)
        )
      ),
    ].filter((mint) => mint !== SOL).slice(0, 49);

    mints.push(SOL);

    const key = process.env.JUPITER_API_KEY;

    if (!key) {
      return respond({
        success: false,
        error: "API_KEY_MISSING",
      }, 503);
    }

    try {
      await waitForJupiterSlot(true);
    } catch {
      return respond({
        success: false,
        error: "JUPITER_BUSY",
      }, 429);
    }

    const params = new URLSearchParams({
      ids: mints.join(","),
    });

    const response = await fetch(
      "https://api.jup.ag/price/v3?" + params,
      {
        headers: { "x-api-key": key },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!response.ok) {
      return respond({
        success: false,
        error: "JUPITER_HTTP_" + response.status,
      }, response.status);
    }

    const data = await response.json();

    const prices: Record<string, number> = {};

    for (const mint of mints) {
      const price = data[mint]?.usdPrice;

      if (
        typeof price === "number" &&
        Number.isFinite(price) &&
        price > 0
      ) {
        prices[mint] = price;
      }
    }

    return respond({
      success: true,
      prices,
      observedAt: Date.now(),
      source: "jupiter_price_v3",
      executionPrice: false,
    });
  } catch {
    return respond({
      success: false,
      error: "PRICE_REQUEST_FAILED",
    }, 502);
  }
}
`
  );

  save(
    balanceRoute,
    `import { NextResponse } from "next/server";

function respond(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(request: Request) {
  try {
    const address =
      new URL(request.url).searchParams.get("address");

    if (
      !address ||
      !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)
    ) {
      return respond({ success: false }, 400);
    }

    const rpc = process.env.SOLANA_RPC_URL;

    if (!rpc) {
      return respond({
        success: false,
        error: "RPC_MISSING",
      }, 503);
    }

    const response = await fetch(rpc, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getBalance",
        params: [
          address,
          { commitment: "confirmed" },
        ],
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    const data = await response.json();
    const lamports = data.result?.value;

    if (
      !response.ok ||
      data.error ||
      !Number.isSafeInteger(lamports) ||
      lamports < 0
    ) {
      return respond({
        success: false,
        error: "BALANCE_UNAVAILABLE",
      }, 502);
    }

    return respond({
      success: true,
      address,
      lamports: String(lamports),
      sol: lamports / 1000000000,
      observedAt: Date.now(),
    });
  } catch {
    return respond({
      success: false,
      error: "BALANCE_REQUEST_FAILED",
    }, 502);
  }
}
`
  );

  let code = fs.readFileSync(dashboard, "utf8");

  code = replaceOnce(
    code,
    "useEffect, useState, useMemo, useRef",
    "useEffect, useState, useMemo, useRef, useCallback"
  );

  code = replaceOnce(
    code,
    "const quoteLock = useRef(false);",
    `const quoteLock = useRef(false);

  const [jupiterPrices, setJupiterPrices] =
    useState<Record<string, number>>({});

  const [priceObservedAt, setPriceObservedAt] =
    useState(0);

  const [balance, setBalance] = useState<{
    address: string;
    sol: number;
    observedAt: number;
  } | null>(null);

  const SOL_MINT =
    "So11111111111111111111111111111111111111112";

  const balanceFresh =
    balance !== null &&
    balance.address === address &&
    now - balance.observedAt <= 35000;

  const pricesFresh =
    priceObservedAt > 0 &&
    now - priceObservedAt <= 12000;

  const solPrice = pricesFresh
    ? jupiterPrices[SOL_MINT]
    : undefined;

  const balanceSol = balanceFresh
    ? balance.sol
    : null;

  useEffect(() => {
    if (!address) return;

    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function loadBalance() {
      try {
        const response = await fetch(
          "/api/real-trading/balance?address=" +
          encodeURIComponent(address!),
          {
            cache: "no-store",
            signal: AbortSignal.timeout(7000),
          }
        );

        const data = await response.json();

        if (
          active &&
          response.ok &&
          data.success === true &&
          data.address === address &&
          Number.isFinite(data.sol)
        ) {
          setBalance(data);
        }
      } catch {
        // Old balances expire automatically.
      } finally {
        if (active) {
          timer = setTimeout(loadBalance, 30000);
        }
      }
    }

    void loadBalance();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address]);`
  );

  code = replaceOnce(
    code,
    "const selected = market?.tokenStats[selectedMint];",
    `const selected = market?.tokenStats[selectedMint];

  const priceMintsRef = useRef<string[]>([]);

  useEffect(() => {
    priceMintsRef.current = [
      ...new Set([
        ...(selectedMint ? [selectedMint] : []),
        ...tokens.slice(0, 49).map((token) => token.mint),
      ]),
    ].slice(0, 49);
  }, [tokens, selectedMint]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function loadPrices() {
      try {
        if (
          quoteLock.current ||
          priceMintsRef.current.length === 0
        ) return;

        const response = await fetch(
          "/api/real-trading/prices",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              mints: priceMintsRef.current,
            }),
            cache: "no-store",
            signal: AbortSignal.timeout(7000),
          }
        );

        const data = await response.json();

        if (
          active &&
          response.ok &&
          data.success === true &&
          data.prices
        ) {
          setJupiterPrices(data.prices);
          setPriceObservedAt(data.observedAt);
        }
      } catch {
        // Do not replace missing prices with zero.
      } finally {
        if (active) {
          timer = setTimeout(loadPrices, 4000);
        }
      }
    }

    void loadPrices();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);`
  );

  code = replaceOnce(
    code,
    "async function checkQuote() {",
    "const checkQuote = useCallback(async () => {"
  );

  code = replaceOnce(
    code,
    `      setBusy(false);
    }
  }

  return (`,
    `      setBusy(false);
    }
  }, [amount, selectedMint, stale]);

  useEffect(() => {
    if (!selectedMint || stale) return;

    const timer = setTimeout(() => {
      void checkQuote();
    }, 350);

    return () => clearTimeout(timer);
  }, [selectedMint, amount, stale, checkQuote]);

  return (`
  );

  code = replaceOnce(
    code,
    '<Stat label="SOL Bakiyesi" value="—" />',
    `<Stat
          label="SOL Bakiyesi"
          value={
            balanceSol === null
              ? "—"
              : balanceSol.toFixed(6) + " SOL"
          }
        />`
  );

  code = replaceOnce(
    code,
    '<Stat label="Portföy Değeri" value="—" />',
    `<Stat
          label="SOL Bakiyesi (USD)"
          value={
            balanceSol !== null && solPrice
              ? "$" + (balanceSol * solPrice).toFixed(2)
              : "—"
          }
        />`
  );

  code = replaceOnce(
    code,
    `!stale && token.marketFresh === true
                        ? priceText(token.price)
                        : "—"`,
    `pricesFresh
                        ? priceText(jupiterPrices[token.mint])
                        : "—"`
  );

  code = replaceOnce(
    code,
    "Liste fiyatı mevcut piyasa referansıdır.",
    "Liste fiyatı Jupiter Price V3 referansıdır. İlk 49 token sorgulanır."
  );

  code = replaceOnce(
    code,
    "Meme Radar Pro V2.1.0",
    "Meme Radar Pro V2.1.1"
  );

  code = replaceOnce(
    code,
    "max-h-[450px]",
    "max-h-112.5"
  );

  save(dashboard, code);

  console.log("\nTYPESCRIPT CHECK");

  execSync("npx tsc --noEmit", {
    stdio: "inherit",
  });

  console.log("\n============================");
  console.log("V" + VERSION + " INSTALL SUCCESS");
  console.log("Backup:", backup);
  console.log("Real execution: DISABLED");
  console.log("============================");

} catch (error) {
  console.error("\nUPDATE FAILED:", error.message);

  for (const [file, old] of originals) {
    if (old === null) {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } else {
      fs.writeFileSync(file, old, "utf8");
    }
  }

  console.log("Original files restored.");

  process.exitCode = 1;
}
