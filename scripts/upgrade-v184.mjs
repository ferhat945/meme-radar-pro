
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const file = path.resolve(
  "scripts/opportunity-monitor.mjs"
);

const original = fs.readFileSync(file, "utf8");

let code = original.replace(/\r\n/g, "\n");

function replaceOnce(from, to) {
  if (code.split(from).length !== 2) {
    throw new Error("Beklenen kod bulunamadi: " + from);
  }

  code = code.replace(from, to);
}

replaceOnce(
  'const VERSION = "1.8.3";',
  'const VERSION = "1.8.4";'
);

replaceOnce(
  `  const livePriceFresh =
    walletFresh &&
    isNumber(rawLivePrice?.priceSol) &&
    rawLivePrice.priceSol > 0 &&
    livePriceAgeMs <= LIVE_PRICE_MAX_AGE_MS &&
    wallet.walletStats5m?.coverage
      ?.connectionGapDetected !== true &&
    walletEngine.coverage
      ?.connectionGapDetected !== true;`,
  `  const livePriceCoverageGap =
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
    livePriceAgeMs <= LIVE_PRICE_MAX_AGE_MS;`
);

replaceOnce(
  '        source: "wallet_reserve",',
  `        source: "wallet_reserve",
        coverageGapDetected: livePriceCoverageGap,
        independentlyVerified: false,`
);

replaceOnce(
  `      livePriceFresh &&
      curve.curveStatus === "active"`,
  `      livePriceFresh &&
      !livePriceCoverageGap &&
      curve.curveStatus === "active"`
);

replaceOnce(
  "    livePriceFresh,\n",
  `    livePriceFresh,
    livePriceCoverageGap,
`
);

replaceOnce(
  `          Number(b.livePriceFresh) -
          Number(a.livePriceFresh) ||`,
  `          Number(b.livePriceFresh && !b.livePriceCoverageGap) -
          Number(a.livePriceFresh && !a.livePriceCoverageGap) ||`
);

const backupDir = path.resolve("backups");

fs.mkdirSync(backupDir, { recursive: true });

const backup = path.join(
  backupDir,
  "opportunity-before-v184-" + Date.now() + ".mjs"
);

const temp = file + ".upgrade.mjs";

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(temp, code, "utf8");

try {
  execFileSync(
    process.execPath,
    ["--check", temp],
    { stdio: "inherit" }
  );

  fs.renameSync(temp, file);

  console.log("=================================");
  console.log("V1.8.4 UPGRADE SUCCESS");
  console.log("Live price filter: UPDATED");
  console.log("Coverage protection: PRESERVED");
  console.log("Security thresholds: PRESERVED");
  console.log("Extra Helius RPC requests: 0");
  console.log("Backup:", backup);
  console.log("=================================");

} catch (error) {
  if (fs.existsSync(temp)) {
    fs.unlinkSync(temp);
  }

  throw error;
}
