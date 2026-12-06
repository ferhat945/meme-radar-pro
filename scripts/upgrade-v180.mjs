
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();

const ENGINE = path.join(
  ROOT,
  "scripts/opportunity-monitor.mjs"
);

const DASHBOARD = path.join(
  ROOT,
  "app/components/OpportunityDashboard.tsx"
);

const BACKUP = path.join(
  ROOT,
  "backups",
  "before-v180-" + Date.now()
);

let engine = fs.readFileSync(ENGINE, "utf8")
  .replace(/\r\n/g, "\n");

let dashboard = fs.readFileSync(DASHBOARD, "utf8")
  .replace(/\r\n/g, "\n");

function replaceOnce(source, oldText, newText, label) {
  const count = source.split(oldText).length - 1;

  if (count !== 1) {
    throw new Error(
      "Upgrade aborted: " + label + " matches=" + count
    );
  }

  console.log("OK:", label);

  return source.replace(oldText, () => newText);
}

// ============================================
// ENGINE VERSION
// ============================================

engine = replaceOnce(
  engine,
  'const VERSION = "1.0.1";',
  'const VERSION = "1.8.0";',
  "Engine version"
);

// ============================================
// SIGNAL ENGINE
// ============================================

const SIGNAL_ENGINE = `
const SIGNAL_FILE = path.join(
  DATA_DIR,
  "signal-history.json"
);

const SIGNAL_SETTINGS = {
  buyScore: 60,
  strongBuyScore: 75,
  minQuality: 65,
  minLiquidity: 5000,
  minNetSol: 5,
  minBuyRatio: 60,
  minBuyers: 10,
  minMomentum: 45,
  maxPriceAgeMs: 20000,
  retentionMs: 7 * 86400000,
  maxRecords: 5000,
  horizons: [5, 15, 30, 60]
};

let signalHistory = null;

function evaluateSignal(item, marketRecord, now) {
  const make = (type, reasons) => ({
    type,
    reasons,
    evaluatedAt: now,
    provisional: true
  });

  if (item.opportunityBlocked === true) {
    return make("AVOID", [
      ...item.opportunityBlockReasons
    ]);
  }

  const flow = item.solFlow;
  const buyers = item.buyerGrowth;
  const pressure = item.tradingPressure;
  const curve = item.curveMomentum;
  const security = item.securityAnalysis;
  const whales = item.whaleActivity;

  const gap =
    item.walletStats5m?.coverage?.connectionGapDetected
      === true;

  if (
    !item.walletFresh ||
    !item.marketFresh ||
    !isFresh(
      marketRecord?.marketUpdatedAt,
      SIGNAL_SETTINGS.maxPriceAgeMs,
      now
    ) ||
    !isNumber(item.price) ||
    item.price <= 0 ||
    gap
  ) {
    return make("INSUFFICIENT", [
      "Guncel fiyat veya islem verisi yetersiz."
    ]);
  }

  const sellReasons = [];

  if (
    isNumber(flow.netSol) &&
    flow.netSol < 0 &&
    flow.observedTrades >= 20 &&
    flow.knownSolRatio >= 80 &&
    isNumber(pressure.buyRatio5m) &&
    pressure.buyRatio5m <= 40
  ) {
    sellReasons.push(
      "Negatif SOL akisi ve guclu satis baskisi."
    );
  }

  if (
    isNumber(whales.creatorSells) &&
    whales.creatorSells >= 2
  ) {
    sellReasons.push(
      "Tekrarlanan kurucu satislari gozlemlendi."
    );
  }

  if (sellReasons.length > 0) {
    return make("SELL", sellReasons);
  }

  const missing = [];

  if (!item.curveFresh) {
    missing.push("Curve verisi eski veya eksik.");
  }

  if (!item.securityFresh || !security.checksKnown) {
    missing.push("Guvenlik kontrolleri tamamlanmadi.");
  }

  if (!curve.available) {
    missing.push("Curve momentum gecmisi yetersiz.");
  }

  if (
    !isNumber(whales.creatorUnknownTrades) ||
    whales.creatorUnknownTrades !== 0 ||
    !isNumber(whales.creatorSells)
  ) {
    missing.push("Kurucu hareketleri tam siniflandirilmadi.");
  }

  if (
    !isNumber(item.dataQualityScore) ||
    item.dataQualityScore < SIGNAL_SETTINGS.minQuality
  ) {
    missing.push("Veri kalitesi yetersiz.");
  }

  if (missing.length > 0) {
    return make("INSUFFICIENT", missing);
  }

  const failed = [];

  if (!item.opportunityEligible) {
    failed.push("Aday uygunluk kriterleri saglanmadi.");
  }

  if (
    !isNumber(item.opportunityScore) ||
    item.opportunityScore < SIGNAL_SETTINGS.buyScore
  ) {
    failed.push("Firsat puani alim esiginin altinda.");
  }

  if (
    !isNumber(item.momentumScore) ||
    item.momentumScore < SIGNAL_SETTINGS.minMomentum
  ) {
    failed.push("Momentum yetersiz.");
  }

  if (
    !isNumber(flow.netSol) ||
    flow.netSol < SIGNAL_SETTINGS.minNetSol
  ) {
    failed.push("Net SOL girisi yetersiz.");
  }

  if (
    !isNumber(pressure.buyRatio5m) ||
    pressure.buyRatio5m < SIGNAL_SETTINGS.minBuyRatio
  ) {
    failed.push("Alim baskisi yetersiz.");
  }

  if (
    !isNumber(buyers.uniqueBuyers5m) ||
    buyers.uniqueBuyers5m < SIGNAL_SETTINGS.minBuyers
  ) {
    failed.push("Benzersiz alici sayisi yetersiz.");
  }

  if (
    !isNumber(item.liquidity) ||
    item.liquidity < SIGNAL_SETTINGS.minLiquidity
  ) {
    failed.push("Likidite yetersiz veya belirsiz.");
  }

  if (
    !isNumber(curve.velocityPerMinute) ||
    curve.velocityPerMinute <= 0
  ) {
    failed.push("Curve pozitif ilerlemiyor.");
  }

  if (whales.creatorSells !== 0) {
    failed.push("Kurucu satisi gozlemlendi.");
  }

  if (security.riskLevel !== "low") {
    failed.push("Risk seviyesi dusuk degil.");
  }

  if (
    item.warnings.some(
      (warning) =>
        warning.includes("holder payi yuksek") ||
        warning.includes("holder yogunlasmasi yuksek")
    )
  ) {
    failed.push("Holder yogunlasma uyarisi var.");
  }

  if (failed.length > 0) {
    return make("WAIT", failed);
  }

  const strong =
    item.opportunityScore >=
      SIGNAL_SETTINGS.strongBuyScore &&
    item.momentumScore >= 65 &&
    flow.netSol >= 10 &&
    pressure.buyRatio5m >= 70 &&
    isNumber(buyers.buyerIncrease) &&
    buyers.buyerIncrease > 0 &&
    curve.velocityPerMinute >= 3;

  return make(
    strong ? "STRONG_BUY" : "BUY",
    [
      "Pozitif net SOL akisi.",
      "Alim baskisi yeterli.",
      "Curve pozitif ilerliyor.",
      "Temel guvenlik kontrolleri olumlu.",
      "Deneysel alim kriterleri saglandi."
    ]
  );
}

async function updateSignals(results, market, now) {
  if (signalHistory === null) {
    signalHistory = safeObject(
      await readJson("signal-history.json", {})
    );
  }

  const records = Array.isArray(signalHistory.records)
    ? signalHistory.records
    : [];

  const previous = safeObject(signalHistory.latest);
  const latest = {};

  const freshPrice = (mint) => {
    const m = market[mint];

    if (
      !m ||
      m.marketStatus !== "indexed" ||
      !isNumber(m.price) ||
      m.price <= 0 ||
      !isFresh(
        m.marketUpdatedAt,
        SIGNAL_SETTINGS.maxPriceAgeMs,
        now
      )
    ) {
      return null;
    }

    return m;
  };

  // Update historical signals even if a token
  // has left the current opportunity list.

  for (const record of records) {
    if (
      !record ||
      !["BUY", "STRONG_BUY"].includes(record.type) ||
      !isNumber(record.entryPrice) ||
      record.entryPrice <= 0 ||
      now - record.timestamp > 3900000
    ) {
      continue;
    }

    const quote = freshPrice(record.mint);

    record.performance ??= {};
    record.targets ??= {};

    if (
      quote &&
      quote.marketUpdatedAt > record.timestamp &&
      quote.marketUpdatedAt <= record.timestamp + 3600000
    ) {
      const multiple = quote.price / record.entryPrice;

      record.maxMultiple = Math.max(
        record.maxMultiple ?? 1,
        multiple
      );

      record.minMultiple = Math.min(
        record.minMultiple ?? 1,
        multiple
      );

      for (const target of [2, 3, 5]) {
        if (
          multiple >= target &&
          !record.targets[target]
        ) {
          record.targets[target] = quote.marketUpdatedAt;
        }
      }
    }

    for (const minutes of SIGNAL_SETTINGS.horizons) {
      if (record.performance[minutes] !== undefined) {
        continue;
      }

      const due = record.timestamp + minutes * 60000;

      if (now < due) continue;

      if (
        quote &&
        quote.marketUpdatedAt >= due &&
        quote.marketUpdatedAt <= due + 60000
      ) {
        record.performance[minutes] = {
          price: quote.price,
          observedAt: quote.marketUpdatedAt,
          returnPercent: roundNumber(
            (quote.price / record.entryPrice - 1) * 100
          )
        };
      } else if (now > due + 60000) {
        record.performance[minutes] = null;
      }
    }
  }

  for (const item of results) {
    const signal = evaluateSignal(
      item,
      market[item.mint],
      now
    );

    const old = previous[item.mint];

    const changed =
      !old || old.type !== signal.type;

    const quote = freshPrice(item.mint);

    signal.since = changed
      ? now
      : old.since;

    signal.referencePrice = changed
      ? quote?.price ?? null
      : old.referencePrice ?? null;

    item.tradeSignal = signal;

    latest[item.mint] = signal;

    if (
      changed &&
      (
        ["BUY", "STRONG_BUY", "SELL", "AVOID"]
          .includes(signal.type) ||
        ["BUY", "STRONG_BUY"].includes(old?.type)
      )
    ) {
      records.push({
        mint: item.mint,
        symbol: item.symbol,
        type: signal.type,
        previousType: old?.type ?? null,
        timestamp: now,
        entryPrice: signal.referencePrice,
        score: item.opportunityScore,
        reasons: signal.reasons,
        performance: {},
        targets: {},
        maxMultiple: 1,
        minMultiple: 1
      });
    }
  }

  const retained = records
    .filter(
      (record) =>
        record &&
        isNumber(record.timestamp) &&
        now - record.timestamp <=
          SIGNAL_SETTINGS.retentionMs
    )
    .slice(-SIGNAL_SETTINGS.maxRecords);

  const entries = retained.filter(
    (record) =>
      ["BUY", "STRONG_BUY"].includes(record.type)
  );

  const measured = entries.filter(
    (record) =>
      isNumber(record.performance?.[60]?.returnPercent)
  );

  const counts = {};

  for (const item of results) {
    const type = item.tradeSignal.type;
    counts[type] = (counts[type] ?? 0) + 1;
  }

  signalHistory = {
    version: "1.8.0",
    updatedAt: now,
    provisional: true,
    settings: SIGNAL_SETTINGS,
    latest,
    records: retained,
    summary: {
      counts,
      totalEntrySignals: entries.length,
      measured60m: measured.length,
      positive60m: measured.filter(
        (r) => r.performance[60].returnPercent > 0
      ).length,
      negative60m: measured.filter(
        (r) => r.performance[60].returnPercent < 0
      ).length,
      reached2x: entries.filter(
        (r) => r.targets?.[2]
      ).length,
      reached3x: entries.filter(
        (r) => r.targets?.[3]
      ).length,
      reached5x: entries.filter(
        (r) => r.targets?.[5]
      ).length
    }
  };

  await writeJson(SIGNAL_FILE, signalHistory);

  console.log(
    "SIGNALS:",
    JSON.stringify(counts)
  );

  return signalHistory.summary;
}

`;

engine = replaceOnce(
  engine,
  "function buildDiagnostics(results) {",
  SIGNAL_ENGINE + "\nfunction buildDiagnostics(results) {",
  "Signal engine"
);

engine = replaceOnce(
  engine,
  "  const tokenStats = {};",
  `  const signalSummary = await updateSignals(
    results,
    safeObject(rawMarket),
    now
  );

  const tokenStats = {};`,
  "Signal calculation"
);

engine = replaceOnce(
  engine,
  "    weights: WEIGHTS,",
  `    weights: WEIGHTS,

    signalSummary,

    signalSettings: SIGNAL_SETTINGS,`,
  "Signal output"
);

// ============================================
// DASHBOARD TYPES
// ============================================

dashboard = replaceOnce(
  dashboard,
  "type Token = {",
  `type SignalType =
  | "STRONG_BUY"
  | "BUY"
  | "WAIT"
  | "SELL"
  | "AVOID"
  | "INSUFFICIENT";

type TradeSignal = {
  type: SignalType;
  reasons: string[];
  evaluatedAt: number;
  since: number;
  referencePrice: NullableNumber;
  provisional: boolean;
};

type Token = {
  tradeSignal?: TradeSignal;`,
  "Signal types"
);

// ============================================
// SIGNAL BADGE
// ============================================

const SIGNAL_UI = `
const SIGNAL_LABELS: Record<SignalType, string> = {
  STRONG_BUY: "GÜÇLÜ AL",
  BUY: "AL",
  WAIT: "BEKLE",
  SELL: "SAT",
  AVOID: "UZAK DUR",
  INSUFFICIENT: "VERİ YETERSİZ"
};

const SIGNAL_COLORS: Record<SignalType, string> = {
  STRONG_BUY: "border-emerald-500/40 bg-emerald-500/20 text-emerald-300",
  BUY: "border-green-500/30 bg-green-500/10 text-green-400",
  WAIT: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  SELL: "border-red-500/30 bg-red-500/10 text-red-400",
  AVOID: "border-red-500/40 bg-red-500/20 text-red-300",
  INSUFFICIENT: "border-slate-700 bg-slate-800 text-slate-400"
};

function getSignalType(
  token: Token,
  unavailable: boolean,
  now: number
): SignalType {
  const signal = token.tradeSignal;

  if (
    unavailable ||
    !signal ||
    !isNumber(signal.evaluatedAt) ||
    now - signal.evaluatedAt > 20000 ||
    signal.evaluatedAt > now + 1000
  ) {
    return "INSUFFICIENT";
  }

  return SIGNAL_LABELS[signal.type]
    ? signal.type
    : "INSUFFICIENT";
}

function SignalBadge({
  token,
  unavailable,
  now
}: {
  token: Token;
  unavailable: boolean;
  now: number;
}) {
  const type = getSignalType(
    token,
    unavailable,
    now
  );

  return (
    <span
      title={
        unavailable
          ? "Canli veri kullanilamiyor."
          : token.tradeSignal?.reasons?.join(" | ")
      }
      className={
        "inline-flex whitespace-nowrap rounded-md border px-2.5 py-1.5 text-xs font-bold " +
        SIGNAL_COLORS[type]
      }
    >
      {SIGNAL_LABELS[type]}
    </span>
  );
}

`;

dashboard = replaceOnce(
  dashboard,
  "function CategoryBadge({",
  SIGNAL_UI + "\nfunction CategoryBadge({",
  "Signal badge component"
);

// ============================================
// TOKEN DETAIL
// ============================================

dashboard = replaceOnce(
  dashboard,
  '          <Section title="Fırsat puanı bileşenleri">',
  `          <Section title="Akıllı sinyal — Deneysel">
            <SignalBadge
              token={token}
              unavailable={stale}
              now={now}
            />

            {!stale && (
              <div className="mt-4 space-y-2">
                {(token.tradeSignal?.reasons ?? []).map(
                  (reason, index) => (
                    <p
                      key={index}
                      className="text-xs text-slate-300"
                    >
                      • {reason}
                    </p>
                  )
                )}

                <Metric
                  label="Sinyal referans fiyatı"
                  value={formatPrice(
                    token.tradeSignal?.referencePrice
                  )}
                />

                <Metric
                  label="Sinyal süresi"
                  value={formatAge(
                    isNumber(token.tradeSignal?.since)
                      ? (now - token.tradeSignal.since) / 1000
                      : null
                  )}
                />
              </div>
            )}

            <p className="mt-3 text-xs text-amber-400">
              Deneysel sinyal. SAT, satış baskısı uyarısıdır.
              Gerçek işlem veya satış garantisi değildir.
            </p>
          </Section>

          <Section title="Fırsat puanı bileşenleri">`,
  "Signal detail"
);

// ============================================
// MAIN SIGNAL PANEL
// ============================================

dashboard = replaceOnce(
  dashboard,
  "      {/* STAT CARDS */}",
  `      <Section title="Akıllı Sinyal Merkezi — V1.8.0">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          {(Object.keys(SIGNAL_LABELS) as SignalType[]).map(
            (type) => (
              <div
                key={type}
                className={
                  "rounded-lg border p-3 " +
                  SIGNAL_COLORS[type]
                }
              >
                <p className="text-xs font-bold">
                  {SIGNAL_LABELS[type]}
                </p>
                <p className="mt-2 text-2xl font-bold">
                  {allTokens.filter(
                    (token) =>
                      getSignalType(token, !live, now) === type
                  ).length}
                </p>
              </div>
            )
          )}
        </div>

        <div className="mt-4 space-y-2">
          {allTokens
            .filter((token) =>
              ["STRONG_BUY", "BUY", "SELL", "AVOID"].includes(
                getSignalType(token, !live, now)
              )
            )
            .sort(
              (a, b) =>
                b.opportunityScore - a.opportunityScore
            )
            .slice(0, 30)
            .map((token) => (
              <button
                key={token.mint}
                onClick={() => setSelectedMint(token.mint)}
                className="flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#080c14] p-3 text-left hover:border-slate-500"
              >
                <div>
                  <p className="font-bold text-white">
                    {token.symbol}
                  </p>
                  <p className="text-xs text-slate-500">
                    {token.name}
                  </p>
                </div>

                <div className="text-xs text-slate-300">
                  Fırsat: {formatNumber(token.opportunityScore)}/100
                </div>

                <div className="text-xs text-slate-300">
                  {formatPrice(token.price)}
                </div>

                <SignalBadge
                  token={token}
                  unavailable={!live}
                  now={now}
                />
              </button>
            ))}

          {!allTokens.some((token) =>
            ["STRONG_BUY", "BUY", "SELL", "AVOID"].includes(
              getSignalType(token, !live, now)
            )
          ) && (
            <p className="py-5 text-center text-sm text-slate-500">
              Şu anda aktif alım veya risk sinyali bulunmuyor.
            </p>
          )}
        </div>

        <p className="mt-4 text-xs text-amber-400">
          Sinyaller deneysel olup geçmiş performansla
          doğrulanmamıştır. Otomatik işlem yapılmaz.
        </p>
      </Section>

      {/* STAT CARDS */}`,
  "Main signal panel"
);

dashboard = replaceOnce(
  dashboard,
  'stale={stale || Boolean(error) || paused}',
  'stale={!live}',
  "Live signal protection"
);

dashboard = replaceOnce(
  dashboard,
  "Araştırma modu — Otomatik alım sinyali değildir.",
  "Deneysel sinyal modu — Otomatik işlem yapılmaz.",
  "Research disclaimer"
);

dashboard = replaceOnce(
  dashboard,
  "MEME RADAR PRO V1.1.0 — OPPORTUNITY DASHBOARD",
  "MEME RADAR PRO V1.8.0 — SMART SIGNAL DASHBOARD",
  "Dashboard version"
);

// ============================================
// VALIDATION AND BACKUP
// ============================================

const engineTemp = ENGINE + ".upgrade.mjs";

try {
  fs.writeFileSync(engineTemp, engine, "utf8");

  const check = spawnSync(
    process.execPath,
    ["--check", engineTemp],
    {
      encoding: "utf8",
      windowsHide: true
    }
  );

  if (check.error || check.status !== 0) {
    throw new Error(
      check.stderr || "Engine syntax check failed"
    );
  }

  const ts = await import("typescript");

  const parsed = ts.createSourceFile(
    DASHBOARD,
    dashboard,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );

  if (parsed.parseDiagnostics.length > 0) {
    throw new Error(
      "Dashboard syntax check failed: " +
      parsed.parseDiagnostics.map(
        (d) => ts.flattenDiagnosticMessageText(
          d.messageText,
          " "
        )
      ).join("; ")
    );
  }

  fs.mkdirSync(BACKUP, { recursive: true });

  fs.copyFileSync(
    ENGINE,
    path.join(BACKUP, "opportunity-monitor.mjs")
  );

  fs.copyFileSync(
    DASHBOARD,
    path.join(BACKUP, "OpportunityDashboard.tsx")
  );

  try {
    fs.writeFileSync(ENGINE, engine, "utf8");
    fs.writeFileSync(DASHBOARD, dashboard, "utf8");
  } catch (error) {
    fs.copyFileSync(
      path.join(BACKUP, "opportunity-monitor.mjs"),
      ENGINE
    );

    fs.copyFileSync(
      path.join(BACKUP, "OpportunityDashboard.tsx"),
      DASHBOARD
    );

    throw error;
  }

  console.log("");
  console.log("======================================");
  console.log("MEME RADAR PRO V1.8.0");
  console.log("SMART SIGNAL ENGINE: INSTALLED");
  console.log("ENGINE SYNTAX: OK");
  console.log("DASHBOARD SYNTAX: OK");
  console.log("ADDITIONAL RPC REQUESTS: 0");
  console.log("REAL TRADING: DISABLED");
  console.log("UPGRADE SUCCESS");
  console.log("Backup:", BACKUP);
  console.log("======================================");

} finally {
  if (fs.existsSync(engineTemp)) {
    fs.unlinkSync(engineTemp);
  }
}
