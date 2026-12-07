
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FILE = path.join(
  process.cwd(),
  "scripts",
  "opportunity-monitor.mjs"
);

const BACKUP = path.join(
  process.cwd(),
  "backups",
  `opportunity-monitor-${Date.now()}.mjs`
);

const TEMP = FILE + ".upgrade.mjs";

let code = fs.readFileSync(FILE, "utf8");

function replaceOnce(from, to) {
  if (!code.includes(from)) {
    throw new Error("Beklenen kod bulunamadi: " + from);
  }

  code = code.replace(from, to);
}

replaceOnce(
  'const VERSION = "1.8.0";',
  'const VERSION = "1.8.3";'
);

replaceOnce(
  "const REFRESH_INTERVAL = 1000;",
  `const REFRESH_INTERVAL = 1000;
const LIVE_PRICE_MAX_AGE_MS = 5000;`
);

replaceOnce(
  "  const curveFresh =",
  `  const rawLivePrice = wallet.livePrice;

  const liveSnapshotAgeMs =
    isNumber(walletEngine.updatedAt)
      ? Math.max(0, now - walletEngine.updatedAt)
      : Infinity;

  const livePriceAgeMs =
    isNumber(rawLivePrice?.ageMs) &&
    rawLivePrice.ageMs >= 0
      ? rawLivePrice.ageMs + liveSnapshotAgeMs
      : Infinity;

  const livePriceFresh =
    walletFresh &&
    isNumber(rawLivePrice?.priceSol) &&
    rawLivePrice.priceSol > 0 &&
    livePriceAgeMs <= LIVE_PRICE_MAX_AGE_MS &&
    wallet.walletStats5m?.coverage
      ?.connectionGapDetected !== true &&
    walletEngine.coverage
      ?.connectionGapDetected !== true;

  const livePrice = livePriceFresh
    ? {
        ...rawLivePrice,
        priceSol: rawLivePrice.priceSol,
        ageMs: livePriceAgeMs,
        fresh: true,
        source: "wallet_reserve",
        executablePriceVerified: false
      }
    : null;

  const curveFresh =`
);

replaceOnce(
  "    opportunityVersion: VERSION,",
  `    opportunityVersion: VERSION,

    livePrice,
    livePriceFresh,

    livePriceSol:
      livePrice?.priceSol ?? null,

    livePriceAgeMs:
      livePrice?.ageMs ?? null,

    livePriceSource:
      livePrice?.source ?? null,`
);

replaceOnce(
  `  const earlyEligible =
    !eligible &&
    !securityAnalysis.blocked &&
    walletFresh &&
    activeSolCurve &&`,
  `  const earlyCurveEvidence =
    activeSolCurve ||
    (
      livePriceFresh &&
      curve.curveStatus === "active" &&
      curve.curveIsSolPair === true
    );

  const earlyEligible =
    !eligible &&
    !securityAnalysis.blocked &&
    walletFresh &&
    earlyCurveEvidence &&`
);

replaceOnce(
  "  if (requiresSecurityReview) {",
  `  if (earlyEligible && !activeSolCurve) {
    warnings.push(
      "Canli rezerv fiyati var; curve durumu yeniden dogrulanmali."
    );
  }

  if (requiresSecurityReview) {`
);

replaceOnce(
  `  const topEarlyCandidates =
    earlyCandidates.slice(`,
  `  const topEarlyCandidates =
    earlyCandidates
      .sort(
        (a, b) =>
          Number(b.livePriceFresh) -
          Number(a.livePriceFresh) ||
          b.momentumScore - a.momentumScore ||
          b.dataQualityScore - a.dataQualityScore
      )
      .slice(`
);

replaceOnce(
  "    diagnostics,\n\n    topCandidates,",
  `    diagnostics: {
      ...diagnostics,

      livePriceFreshCount: results.filter(
        (item) => item.livePriceFresh
      ).length,

      livePriceEarlyCount: earlyCandidates.filter(
        (item) => item.livePriceFresh
      ).length,

      livePriceMaxAgeMs: LIVE_PRICE_MAX_AGE_MS
    },

    topCandidates,`
);

replaceOnce(
  '    version: "1.8.0",',
  "    version: VERSION,"
);

replaceOnce(
  '    "RPC Requests: 0"',
  `    "RPC Requests: 0"
  );

  console.log(
    "Live Reserve Price Integration: ACTIVE"`
);

fs.mkdirSync(path.dirname(BACKUP), {
  recursive: true
});

fs.copyFileSync(FILE, BACKUP);

try {
  fs.writeFileSync(TEMP, code, "utf8");

  execFileSync(
    process.execPath,
    ["--check", TEMP],
    { stdio: "inherit" }
  );

  fs.renameSync(TEMP, FILE);

  console.log("");
  console.log("==================================");
  console.log("V1.8.3 UPGRADE SUCCESS");
  console.log("==================================");
  console.log("Live reserve price: ENABLED");
  console.log("Early opportunity priority: ENABLED");
  console.log("Refresh interval: 1000 ms");
  console.log("Live price max age: 5000 ms");
  console.log("Security thresholds: PRESERVED");
  console.log("USD market price: PRESERVED");
  console.log("Extra Helius RPC requests: 0");
  console.log("Backup:", BACKUP);
  console.log("==================================");

} catch (error) {
  if (fs.existsSync(TEMP)) {
    fs.unlinkSync(TEMP);
  }

  throw error;
}
