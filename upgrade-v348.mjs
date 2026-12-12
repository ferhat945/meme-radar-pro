import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const VERSION = "3.4.8";

const file = "app/components/RealSellPanel.tsx";
const original = fs.readFileSync(file, "utf8");

let source = original.replace(/\r\n/g, "\n");

function replaceOnce(before, after) {
  const count = source.split(before).length - 1;

  if (count !== 1) {
    throw new Error(
      "Expected one match: " +
      before.slice(0, 100) +
      " | Found: " + count
    );
  }

  source = source.replace(before, after);
}

// ============================================
// SIGNATURE ONLY
// ============================================

replaceOnce(
  'import { signAndExecuteOrder, describeExecutionResult } from "./realTradingExecution";',
  'import { signJupiterTransaction } from "./realTradingSigner";'
);

replaceOnce(
  `type SellOrder = {
  success: boolean;`,
  `type SellOrder = {
  success: boolean;
  simulationOnly?: boolean;
  executionEnabled?: boolean;
  totalLatencyMs?: number;`
);

// ============================================
// VALIDATE SALE AMOUNT
// ============================================

const amountStart = source.indexOf(
  "function calculateAmount("
);

const amountEnd = source.indexOf(
  "export default function RealSellPanel",
  amountStart
);

if (amountStart < 0 || amountEnd < 0) {
  throw new Error("Amount function not found.");
}

source =
  source.slice(0, amountStart) +
  `function calculateAmount(
  holding: Holding,
  percent: number
) {
  if (
    ![25, 50, 75, 100].includes(percent) ||
    !/^\\d+$/.test(holding.rawAmount)
  ) {
    return "0";
  }

  const balance = BigInt(holding.rawAmount);

  if (
    balance <= BigInt(0) ||
    balance > BigInt("18446744073709551615")
  ) {
    return "0";
  }

  return (
    balance *
    BigInt(percent) /
    BigInt(100)
  ).toString();
}

` +
  source.slice(amountEnd);

// ============================================
// PARALLEL WALLET CHECKS
// ============================================

replaceOnce(
  `      await checkHistory(address);

      const latestBalance =
        await fetchBalance(address);`,
  `      const [, latestBalance] =
        await Promise.all([
          checkHistory(address),
          fetchBalance(address),
        ]);`
);

// ============================================
// REQUIRE TEST MODE
// ============================================

replaceOnce(
  `        data.side !== "sell" ||
        data.inAmount !== sellAmount ||`,
  `        data.side !== "sell" ||
        data.simulationOnly !== true ||
        data.executionEnabled !== false ||
        data.inAmount !== sellAmount ||`
);

// ============================================
// FRIENDLY RATE LIMIT ERROR
// ============================================

replaceOnce(
  `      const data =
        await response.json() as SellOrder;`,
  `      if (response.status === 429) {
        throw new Error(
          "Jupiter istek sinirina ulasildi. Biraz bekleyip yeniden dene."
        );
      }

      const data =
        await response.json() as SellOrder;`
);

// ============================================
// FAST SELL
// ============================================

replaceOnce(
  `      setOrder(data);

      setMessage(
        "Jupiter satış işlemi hazırlandı."
      );`,
  `      setOrder(data);

      if (Date.now() >= data.expiresAt) {
        throw new Error("ORDER_EXPIRED");
      }

      setMessage(
        "Phantom imzasi bekleniyor..."
      );

      await signJupiterTransaction(
        data.transaction,
        address
      );

      if (Date.now() >= data.expiresAt) {
        throw new Error("ORDER_EXPIRED");
      }

      setSignedOrder(data.orderId);

      setMessage(
        "Phantom imzalama basarili. Satis blockchain agina gonderilmedi."
      );`
);

// ============================================
// REMOVE OLD EXECUTION FUNCTION
// ============================================

const signStart = source.indexOf(
  "  async function signSell() {"
);

const signEnd = source.indexOf(
  "\n  return (",
  signStart
);

if (signStart < 0 || signEnd < 0) {
  throw new Error("Old sell function not found.");
}

source =
  source.slice(0, signStart) +
  source.slice(signEnd);

// ============================================
// REMOVE SECOND APPROVAL BUTTON
// ============================================

const buttonEnd = source.indexOf(
  "onClick={() => void signSell()}"
);

if (buttonEnd < 0) {
  throw new Error("Old approval button not found.");
}

const buttonStart = source.lastIndexOf(
  "<button",
  buttonEnd
);

const closingButton = source.indexOf(
  "</button>",
  buttonEnd
);

if (buttonStart < 0 || closingButton < 0) {
  throw new Error("Invalid button boundaries.");
}

source =
  source.slice(0, buttonStart) +
  `<p className="text-sm text-amber-400">
            {signedOrder === currentOrder.orderId
              ? "Phantom imzasi basarili - ag gonderimi yok"
              : "Yeni teklif icin Hizli Sat butonunu kullan."}
          </p>` +
  source.slice(closingButton + "</button>".length);

// ============================================
// UI
// ============================================

replaceOnce(
  '"Jupiter Satışını Hazırla"',
  '"Hizli Sat (Imza Testi)"'
);

replaceOnce(
  `            Jupiter Satış Teklifi`,
  `            Jupiter Satis Teklifi - Test`
);

replaceOnce(
  `          <button
            type="button"
            disabled={
              busy ||
              disabled ||
              selected.frozen ||`,
  `          <p className="text-xs text-amber-400">
            Sadece imza testi. Gercek satis yapilmaz.
          </p>

          <button
            type="button"
            disabled={
              busy ||
              disabled ||
              selected.frozen ||`
);

// ============================================
// CENTRAL JUPITER 429 CONTROL
// ============================================

const routeFile =
  "app/api/real-trading/order/route.ts";

const routeOriginal =
  fs.readFileSync(routeFile, "utf8");

let route = routeOriginal.replace(/\r\n/g, "\n");

const oldImport =
  'import { waitForJupiterSlot } from "../rate-limit";';

if (route.split(oldImport).length !== 2) {
  throw new Error("Order rate import not found.");
}

route = route.replace(
  oldImport,
  'import { waitForJupiterSlot, reportJupiterRateLimit } from "../rate-limit";'
);

const fetchPattern =
  /await fetch\(\s*`\$\{JUPITER\}\?\$\{(?:params|reverseParams)\.toString\(\)\}`/g;

const matches = [...route.matchAll(fetchPattern)];

if (matches.length !== 2) {
  throw new Error(
    "Expected two Jupiter requests. Found: " +
    matches.length
  );
}

route = route.replace(
  fetchPattern,
  match => match.replace(
    "await fetch(",
    "await fetchJupiterOrder("
  )
);

const handler = "export async function POST(";

if (route.split(handler).length !== 2) {
  throw new Error("Order handler not found.");
}

route = route.replace(
  handler,
  `async function fetchJupiterOrder(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) {
  const response = await fetch(input, init);

  if (response.status === 429) {
    reportJupiterRateLimit(
      response.headers.get("retry-after")
    );
  }

  return response;
}

` + handler
);

// ============================================
// OFFLINE AMOUNT TESTS
// ============================================

const ts = await import("typescript");

const testStart = source.indexOf(
  "function calculateAmount("
);

const testEnd = source.indexOf(
  "export default function RealSellPanel",
  testStart
);

const amountCode = source.slice(
  testStart,
  testEnd
);

const compiled = ts.transpileModule(
  amountCode,
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020
    }
  }
).outputText;

const calculate = new Function(
  compiled + "\nreturn calculateAmount;"
)();

const cases = [
  ["1000000", 25, "250000"],
  ["1000000", 50, "500000"],
  ["1000000", 75, "750000"],
  ["1000000", 100, "1000000"],
  ["3", 25, "0"],
  ["3", 50, "1"],
  ["3", 75, "2"],
  ["0", 100, "0"],
  ["100", 101, "0"],
  ["100", -25, "0"],
  ["-100", 100, "0"],
  ["abc", 100, "0"],
  ["18446744073709551615", 100,
    "18446744073709551615"],
  ["18446744073709551616", 100, "0"]
];

for (const [rawAmount, percent, expected] of cases) {
  assert.equal(
    calculate({ rawAmount }, percent),
    expected
  );

  console.log(
    "PASS:",
    rawAmount,
    percent + "%",
    expected
  );
}

assert.ok(!source.includes("signAndExecuteOrder"));
assert.ok(!source.includes("signSell()"));
assert.ok(source.includes("signJupiterTransaction"));
assert.ok(source.includes("data.executionEnabled !== false"));
assert.ok(source.includes("data.simulationOnly !== true"));

const gate = fs.readFileSync(
  "app/api/real-trading/execute/route.ts",
  "utf8"
);

assert.ok(
  /const EXECUTION_READY\s*=\s*false\s*;/.test(gate),
  "Execution gate must remain disabled."
);

// ============================================
// BACKUP AND INSTALL
// ============================================

const backup = path.join(
  "backups",
  "v348-" + Date.now()
);

const files = [
  [file, original, source],
  [routeFile, routeOriginal, route]
];

for (const [name, before] of files) {
  const destination = path.join(backup, name);

  fs.mkdirSync(
    path.dirname(destination),
    { recursive: true }
  );

  fs.writeFileSync(destination, before, "utf8");
}

try {
  for (const [name, , after] of files) {
    fs.writeFileSync(name, after, "utf8");
    console.log("UPDATED:", name);
  }
} catch (error) {
  for (const [name, before] of files) {
    fs.writeFileSync(name, before, "utf8");
  }

  throw error;
}

console.log("");
console.log("======================================");
console.log("MEME RADAR PRO V" + VERSION);
console.log("FAST SELL TEST MODE INSTALLED");
console.log("Amount tests: " + cases.length + "/" + cases.length);
console.log("Central order 429 control: ACTIVE");
console.log("Live execution: DISABLED");
console.log("Backup:", backup);
console.log("======================================");
