
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const file = path.resolve("scripts/wallet-monitor.mjs");
const original = fs.readFileSync(file, "utf8");

let code = original;

function replaceOnce(from, to) {
  if (code.split(from).length !== 2) {
    throw new Error("Beklenen kod bulunamadi: " + from);
  }

  code = code.replace(from, to);
}

replaceOnce(
  'const VERSION = "1.7.6";',
  'const VERSION = "1.8.2";'
);

replaceOnce(
  "const SAVE_INTERVAL = 2000;",
  "const SAVE_INTERVAL = 1000;"
);

replaceOnce(
  "function buildTokenStats(sorted, now) {",
  `function buildLivePrice(tokenEvents, now) {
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

function buildTokenStats(sorted, now) {`
);

replaceOnce(
  'walletStatus: "observed",',
  `walletStatus: "observed",

      livePrice: channels.confirmed.connected
        ? buildLivePrice(tokenEvents, now)
        : null,`
);

const backupDir = path.resolve("backups");

fs.mkdirSync(backupDir, { recursive: true });

const backup = path.join(
  backupDir,
  "wallet-monitor-before-live-price-" +
    Date.now() +
    ".mjs"
);

const temp = file + ".upgrade.mjs";

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(temp, code, "utf8");

try {
  execFileSync(process.execPath, ["--check", temp], {
    stdio: "inherit"
  });

  fs.renameSync(temp, file);

  console.log("=================================");
  console.log("V1.8.2 UPGRADE SUCCESS");
  console.log("Live reserve price: ENABLED");
  console.log("Wallet save interval: 1000 ms");
  console.log("Extra Helius RPC requests: 0");
  console.log("Backup:", backup);
  console.log("=================================");
} catch (error) {
  if (fs.existsSync(temp)) {
    fs.unlinkSync(temp);
  }

  console.error("Upgrade failed:", error.message);
  process.exit(1);
}
