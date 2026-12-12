import fs from "node:fs";
import path from "node:path";

const VERSION = "3.4.7";

const files = {
  order: "app/components/RealOrderPanel.tsx",
  dashboard: "app/components/RealTradingDashboard.tsx"
};

const original = {};
const updated = {};

for (const [name, file] of Object.entries(files)) {
  original[name] = fs.readFileSync(file, "utf8");
  updated[name] = original[name].replace(/\r\n/g, "\n");
}

function replaceOnce(source, before, after) {
  const count = source.split(before).length - 1;

  if (count !== 1) {
    throw new Error(
      "Expected one match: " +
      before.slice(0, 100) +
      " | Found: " + count
    );
  }

  return source.replace(before, after);
}

// ==========================================
// REMOVE EXTRA TEST CONFIRMATION
// ==========================================

const start = updated.order.indexOf(
  "      const risks = [...new Set(["
);

const end = updated.order.indexOf(
  '      if (Date.now() >= data.expiresAt) throw new Error("ORDER_EXPIRED");',
  start
);

if (start < 0 || end < 0) {
  throw new Error("Confirmation block not found.");
}

const oldBlock = updated.order.slice(start, end);

if (!oldBlock.includes("window.confirm(")) {
  throw new Error("Expected confirmation not found.");
}

updated.order =
  updated.order.slice(0, start) +
  `      const loss = data.reverseQuote.roundTripLossPercent;

      if (!Number.isFinite(loss)) {
        throw new Error("Kayip orani dogrulanamadi.");
      }

      // Signature-only test. No transaction broadcast.
      if (
        data.simulationOnly !== true ||
        data.executionEnabled !== false
      ) {
        throw new Error("TEST_MODE_REQUIRED");
      }

` +
  updated.order.slice(end);

// ==========================================
// RELEASE PRICE LOCK WITHOUT HISTORY DELAY
// ==========================================

updated.order = replaceOnce(
  updated.order,
  `    } finally {
      await loadHistory();
      lock.current = false;
      setSigning(false);
      setBusy(false);
      onBusyChange(false);
    }`,
  `    } finally {
      setSigning(false);
      onBusyChange(false);

      try {
        await loadHistory();
      } finally {
        lock.current = false;
        setBusy(false);
      }
    }`
);

// ==========================================
// COMBINED RISK WARNINGS
// ==========================================

updated.order = replaceOnce(
  updated.order,
  `  const reasons = [`,
  `  const allWarnings = [
    ...new Set([
      ...(currentResult?.warnings ?? []),
      ...(currentResult?.safety?.warnings ?? []),
      ...(currentResult?.simulation?.warnings ?? []),
    ]),
  ];

  const hasRisk =
    allWarnings.length > 0 ||
    (currentResult?.reverseQuote?.roundTripLossPercent ?? 0) > 3;

  const reasons = [`
);

updated.order = replaceOnce(
  updated.order,
  `              {currentResult.safety?.passed
                ? "Başarılı"
                : "Doğrulanmadı"}`,
  `              {currentResult.safety?.passed
                ? hasRisk
                  ? "Riskli - test izni"
                  : "Test kontrolu gecti"
                : "Dogrulanmadi"}`
);

updated.order = replaceOnce(
  updated.order,
  `                ? "İşlem hazırlama başarılı"`,
  `                ? hasRisk
                  ? "Riskli teklif - sadece imza testi"
                  : "Islem hazirlama basarili"`
);

updated.order = replaceOnce(
  updated.order,
  `              currentResult.success &&
              remaining > 0`,
  `              currentResult.success &&
              remaining > 0 &&
              !hasRisk`
);

updated.order = replaceOnce(
  updated.order,
  `          {[...new Set([
            ...(currentResult.warnings ?? []),
            ...(currentResult.safety?.warnings ?? []),
          ])].map((warning) => (`,
  `          {allWarnings.map((warning) => (`
);

// ==========================================
// ADD PERMANENT TEST MODE NOTICE
// ==========================================

updated.order = replaceOnce(
  updated.order,
  `      <button
        type="button"
        disabled={`,
  `      <p className="text-xs text-amber-400">
        Sadece imza testi. Riskli teklifler de test edilebilir.
        Ag gonderimi yapilmaz.
      </p>

      <button
        type="button"
        disabled={`
);

// ==========================================
// PRICE DISPLAY
// ==========================================

const pricePattern =
  /\{\s*pricesFresh\s*\?\s*priceText\(jupiterPrices\[token\.mint\]\)\s*:\s*"[^"]*"\s*\}/g;

const priceMatches = [
  ...updated.dashboard.matchAll(pricePattern)
];

if (priceMatches.length === 1) {
  updated.dashboard = updated.dashboard.replace(
    pricePattern,
    `{priceText(jupiterPrices[token.mint])}`
  );
} else {
  const alternate =
    /priceText\(\s*pricesFresh\s*\?\s*jupiterPrices\[token\.mint\]\s*:\s*(?:undefined|null)\s*\)/g;

  const matches = [
    ...updated.dashboard.matchAll(alternate)
  ];

  if (matches.length !== 1) {
    throw new Error(
      "Price display pattern not found. No files modified."
    );
  }

  updated.dashboard = updated.dashboard.replace(
    alternate,
    "priceText(jupiterPrices[token.mint])"
  );
}

// ==========================================
// PRICE AGE LABEL
// ==========================================

updated.dashboard = replaceOnce(
  updated.dashboard,
  `{Math.max(0, (now - priceObservedAt) / 1000).toFixed(1)} sn`,
  `{now - priceObservedAt > 5000 ? "Eski fiyat - " : ""}
                            {Math.max(0, now - priceObservedAt)} ms`
);

// ==========================================
// KEEP LAST KNOWN PRICES ON FAILED REQUESTS
// ==========================================

// Missing prices in a successful response remain unavailable.
// Failed requests retain the previous snapshot and its timestamp.

// ==========================================
// VERSION AND TEXT ENCODING
// ==========================================

updated.dashboard = updated.dashboard.replace(
  /Meme Radar Pro V3\.4\.6/g,
  "Meme Radar Pro V3.4.7"
);

updated.dashboard = updated.dashboard.replace(
  /<th className="p-2">[^<]*LEM<\/th>/g,
  '<th className="p-2">ISLEM</th>'
);

updated.dashboard = updated.dashboard.replace(
  /K\u00c3\u00a2r/g,
  "Kar"
);

// ==========================================
// BACKUP
// ==========================================

const backup = path.join(
  "backups",
  "v347-" + Date.now()
);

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

// ==========================================
// APPLY
// ==========================================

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
console.log("UI AND SIGNATURE TEST UPDATE INSTALLED");
console.log("======================================");
console.log("Backup:", backup);
console.log("Extra browser confirmation removed.");
console.log("Risk warnings preserved.");
console.log("Simulation checks preserved.");
console.log("Live execution was not modified.");
console.log("Opportunity scores unchanged.");
console.log("======================================");
