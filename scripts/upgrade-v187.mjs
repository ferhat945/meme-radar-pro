import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();

const ENGINE = path.join(
  ROOT, "scripts", "strategy-monitor.mjs"
);

const DASHBOARD = path.join(
  ROOT, "app", "components", "StrategyDashboard.tsx"
);

const DATA = path.join(ROOT, "data");

const BACKUP = path.join(
  ROOT, "backups", `v187-${Date.now()}`
);

function replaceRequired(source, search, replacement) {
  if (!source.includes(search)) {
    throw new Error(
      `Beklenen kod bulunamadi: ${search.slice(0, 100)}`
    );
  }

  return source.replace(search, replacement);
}

function read(file) {
  return fs.readFileSync(file, "utf8")
    .replace(/\r\n/g, "\n");
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), {
    recursive: true,
  });

  fs.writeFileSync(file, content, "utf8");
}

const original = read(ENGINE);
let dashboard = read(DASHBOARD);

if (!original.includes('const VERSION = "1.8.1";')) {
  throw new Error("Beklenen motor surumu V1.8.1.");
}

if (dashboard.includes("DailyStrategyComparison")) {
  throw new Error("Guncelleme zaten uygulanmis.");
}

const modes = ["opportunity", "signal"];

const outputs = [];

for (const mode of modes) {
  let code = original;

  code = replaceRequired(
    code,
    'const VERSION = "1.8.1";',
    `const VERSION = "1.8.7";
const STRATEGY_MODE = "${mode}";`
  );

  code = replaceRequired(
    code,
    '"strategy.json"',
    `"strategy-${mode}.json"`
  );

  code = replaceRequired(
    code,
    '"strategy-config.json"',
    `"strategy-${mode}-config.json"`
  );

  code = replaceRequired(
    code,
    "tradeBudget: 100,",
    "tradeBudget: 150,"
  );

  code = replaceRequired(
    code,
    "refreshIntervalMs: 5000,",
    "refreshIntervalMs: 2000,"
  );

  code = replaceRequired(
    code,
    "maxDataAgeMs: 20000,",
    "maxDataAgeMs: 5000,"
  );

  code = replaceRequired(
    code,
    'console.log("SMART SIGNAL TRADING: V1.8.1");',
    'console.log("PAPER STRATEGY:", STRATEGY_MODE);'
  );

  code = replaceRequired(
    code,
    'console.log("ENTRY: BUY / STRONG_BUY");',
    'console.log("ENTRY MODE:", STRATEGY_MODE);'
  );

  if (mode === "opportunity") {
    const start = code.indexOf(
      "function canBuy(token, source) {"
    );

    const end = code.indexOf(
      "if (!config.enabled) return false;",
      start
    );

    if (start < 0 || end < 0) {
      throw new Error("Alim kurallari bulunamadi.");
    }

    code =
      code.slice(0, start) +
      `function canBuy(token, source) {
  if (!token || !source) return false;

  if (token.tradeSignal?.type === "AVOID" ||
      token.tradeSignal?.type === "SELL") {
    return false;
  }

  ` +
      code.slice(end);

    code = code.replaceAll(
      "token.tradeSignal.type",
      '(token.tradeSignal?.type ?? "OPPORTUNITY")'
    );

    code = code.replaceAll(
      "token.tradeSignal.since",
      "(token.tradeSignal?.since ?? Date.now())"
    );

    code = code.replaceAll(
      "token.tradeSignal.reasons",
      "token.tradeSignal?.reasons"
    );

    code = replaceRequired(
      code,
      `reason:
      (token.tradeSignal?.type ?? "OPPORTUNITY") === "STRONG_BUY"
        ? "signal_strong_buy"
        : "signal_buy",`,
      'reason: "qualified_opportunity",'
    );
  }

  code = replaceRequired(
    code,
    "state.version = VERSION;",
    `state.version = VERSION;
  state.strategyMode = STRATEGY_MODE;
  state.dailyPerformance = calculateDailyPerformance();`
  );

  const dailyFunction = `
function calculateDailyPerformance() {
  const days = new Map();

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  function dayKey(timestamp) {
    const parts = formatter.formatToParts(
      new Date(timestamp)
    );

    const values = Object.fromEntries(
      parts.map(p => [p.type, p.value])
    );

    return values.year + "-" +
      values.month + "-" + values.day;
  }

  function getDay(timestamp) {
    const day = dayKey(timestamp);

    if (!days.has(day)) {
      days.set(day, {
        day,
        buys: 0,
        sells: 0,
        wins: 0,
        losses: 0,
        grossProfit: 0,
        grossLoss: 0,
        realizedPnl: 0,
        fees: 0,
      });
    }

    return days.get(day);
  }

  getDay(Date.now());

  for (const event of state.tradeHistory) {
    if (!positive(event.timestamp)) continue;

    const day = getDay(event.timestamp);

    if (event.side === "buy") day.buys++;
    if (event.side === "sell") day.sells++;

    if (isNumber(event.fee)) {
      day.fees += event.fee;
    }
  }

  for (const trade of state.closedTrades) {
    if (!positive(trade.closedAt)) continue;

    const day = getDay(trade.closedAt);

    day.realizedPnl += trade.pnl;

    if (trade.pnl > 0) {
      day.wins++;
      day.grossProfit += trade.pnl;
    }

    if (trade.pnl < 0) {
      day.losses++;
      day.grossLoss += Math.abs(trade.pnl);
    }
  }

  return Array.from(days.values())
    .sort((a, b) => b.day.localeCompare(a.day));
}

`;

  code = replaceRequired(
    code,
    "function saveState() {",
    dailyFunction + "function saveState() {"
  );

  outputs.push({
    file: path.join(
      ROOT,
      "scripts",
      `strategy-${mode}-monitor.mjs`
    ),
    content: code,
  });
}

// ==========================================
// INDEPENDENT READ-ONLY API
// ==========================================

const api = `
import fs from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";

export async function GET() {
  const modes = ["opportunity", "signal"];

  const portfolios = await Promise.all(
    modes.map(async (mode) => {
      try {
        const file = path.join(
          process.cwd(),
          "data",
          "strategy-" + mode + ".json"
        );

        const data = JSON.parse(
          await fs.readFile(file, "utf8")
        );

        if (data.simulation !== true ||
            data.strategyMode !== mode) {
          throw new Error("Invalid simulation");
        }

        return {
          mode,
          available: true,
          updatedAt: data.updatedAt,
          status: data.status,
          metrics: data.metrics,
          positions: data.positions,
          candidateCount: data.candidateCount,
          dailyPerformance: data.dailyPerformance ?? [],
        };
      } catch {
        return {
          mode,
          available: false,
        };
      }
    })
  );

  return Response.json(
    { success: true, portfolios },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
`;

outputs.push({
  file: path.join(
    ROOT,
    "app",
    "api",
    "strategy-comparison",
    "route.ts"
  ),
  content: api,
});

// ==========================================
// DAILY COMPARISON COMPONENT
// ==========================================

const component = `
type DailyResult = {
  day: string;
  buys: number;
  sells: number;
  wins: number;
  losses: number;
  grossProfit: number;
  grossLoss: number;
  realizedPnl: number;
  fees: number;
};

type ComparisonPortfolio = {
  mode: string;
  available: boolean;
  updatedAt?: number;
  status?: string;
  metrics?: Metrics;
  positions?: Position[];
  candidateCount?: number;
  dailyPerformance?: DailyResult[];
};

function DailyStrategyComparison() {
  const [portfolios, setPortfolios] =
    useState<ComparisonPortfolio[]>([]);

  const [comparisonError, setComparisonError] =
    useState(false);

  const [comparisonNow, setComparisonNow] =
    useState(0);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(
          "/api/strategy-comparison",
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error("API error");
        }

        const result = await response.json();

        if (!stopped) {
          setPortfolios(result.portfolios ?? []);
          setComparisonNow(Date.now());
          setComparisonError(false);
        }
      } catch {
        if (!stopped) setComparisonError(true);
      } finally {
        if (!stopped) {
          timer = setTimeout(load, 5000);
        }
      }
    }

    void load();

    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const today = new Intl.DateTimeFormat(
    "sv-SE",
    {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }
  ).format(new Date(comparisonNow));

  return (
    <section className={PANEL}>
      <h2 className="text-xl font-bold text-white">
        Günlük Otomatik Strateji Karşılaştırması
      </h2>

      <p className="mt-2 text-xs text-slate-400">
        V1.8.7 • Türkiye saati • Tamamen sanal işlem
      </p>

      {comparisonError && (
        <p className="mt-3 text-amber-400">
          Karşılaştırma verisine ulaşılamadı.
        </p>
      )}

      <div className="mt-5 grid gap-4 xl:grid-cols-2">
        {portfolios.map(portfolio => {
          const metrics = portfolio.metrics;

          const daily =
            portfolio.dailyPerformance?.find(
              item => item.day === today
            );

          const stale =
            comparisonError ||
            !portfolio.updatedAt ||
            comparisonNow - portfolio.updatedAt > 15000 ||
            portfolio.status === "stopped";

          const label =
            portfolio.mode === "opportunity"
              ? "Fırsat Modu"
              : "Sinyal Modu";

          return (
            <div
              key={portfolio.mode}
              className="rounded-xl border border-slate-800 bg-[#080c14] p-5"
            >
              <h3 className="text-lg font-bold text-cyan-400">
                {label}
              </h3>

              <p className="mt-2 text-xs text-slate-400">
                {!portfolio.available
                  ? "Motor bekleniyor"
                  : stale
                    ? "Son kayıt / güncel değil"
                    : statusLabel(portfolio.status ?? "")}
              </p>

              <div className="mt-5 grid grid-cols-2 gap-3">
                <MetricCard
                  label="Bugün gerçekleşen net K/Z"
                  value={money(daily?.realizedPnl)}
                  color={pnlColor(daily?.realizedPnl)}
                />

                <MetricCard
                  label="Portföy değeri"
                  value={money(stale ? null : metrics?.equity)}
                />

                <MetricCard
                  label="Bugünkü toplam kâr"
                  value={money(daily?.grossProfit)}
                  color="text-emerald-400"
                />

                <MetricCard
                  label="Bugünkü toplam zarar"
                  value={money(daily?.grossLoss)}
                  color="text-red-400"
                />

                <MetricCard
                  label="Bugünkü alım / satış"
                  value={daily
                    ? daily.buys + " / " + daily.sells
                    : "—"}
                />

                <MetricCard
                  label="Açık pozisyon K/Z"
                  value={money(stale
                    ? null
                    : metrics?.unrealizedPnl)}
                  color={pnlColor(metrics?.unrealizedPnl)}
                />

                <MetricCard
                  label="Toplam net K/Z"
                  value={money(stale ? null : metrics?.totalPnl)}
                  color={pnlColor(metrics?.totalPnl)}
                />

                <MetricCard
                  label="Başarı oranı"
                  value={percent(metrics?.winRate)}
                />
              </div>

              <p className="mt-4 text-xs text-slate-400">
                Uygun aday: {portfolio.candidateCount ?? 0}
                {" • "}
                Açık pozisyon: {metrics?.openPositions ?? 0}
              </p>

              <div className="mt-4 space-y-2">
                {(portfolio.positions ?? []).map(position => (
                  <div
                    key={position.id}
                    className="flex justify-between rounded-lg bg-slate-900 p-3 text-sm"
                  >
                    <span>{position.symbol}</span>
                    <span className={pnlColor(position.unrealizedPnl)}>
                      {money(stale || !position.priceFresh
                        ? null
                        : position.unrealizedPnl)}
                    </span>
                  </div>
                ))}
              </div>

              <h4 className="mb-3 mt-6 font-semibold">
                Günlük işlem geçmişi
              </h4>

              <div className="max-h-80 overflow-auto">
                <table className="w-full whitespace-nowrap text-left text-xs">
                  <thead className="text-slate-500">
                    <tr>
                      <th className="p-2">Tarih</th>
                      <th className="p-2">Alım</th>
                      <th className="p-2">Satış</th>
                      <th className="p-2">Net K/Z</th>
                    </tr>
                  </thead>

                  <tbody>
                    {(portfolio.dailyPerformance ?? [])
                      .map(day => (
                        <tr
                          key={day.day}
                          className="border-t border-slate-800"
                        >
                          <td className="p-2">{day.day}</td>
                          <td className="p-2">{day.buys}</td>
                          <td className="p-2">{day.sells}</td>
                          <td className={
                            "p-2 " + pnlColor(day.realizedPnl)
                          }>
                            {money(day.realizedPnl)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-5 text-xs text-slate-500">
        Sonuçlar referans fiyatlar ve tahmini işlem
        maliyetleriyle hesaplanır. Gerçek emir gerçekleşmesi
        veya kazanç garantisi değildir.
      </p>
    </section>
  );
}

`;

dashboard = replaceRequired(
  dashboard,
  "export default function StrategyDashboard() {",
  component +
    "export default function StrategyDashboard() {"
);

dashboard = replaceRequired(
  dashboard,
  '<div className="space-y-6" translate="no">',
  `<div className="space-y-6" translate="no">
      <DailyStrategyComparison />`
);

dashboard = replaceRequired(
  dashboard,
  "Strateji Performans Merkezi",
  "Eski Strateji Portföyü"
);

outputs.push({
  file: DASHBOARD,
  content: dashboard,
});

// ==========================================
// COMPARISON LAUNCHER
// ==========================================

const launcher = `
import { spawn } from "node:child_process";

const children = [
  "strategy-opportunity-monitor.mjs",
  "strategy-signal-monitor.mjs",
].map(file =>
  spawn(process.execPath, ["scripts/" + file], {
    stdio: "inherit",
    windowsHide: true,
  })
);

let stopping = false;

function stop() {
  if (stopping) return;
  stopping = true;

  for (const child of children) {
    if (child.exitCode === null) {
      child.kill();
    }
  }
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);

for (const child of children) {
  child.on("error", error => {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  });

  child.on("exit", code => {
    if (!stopping) {
      process.exitCode = code || 1;
      stop();
    }
  });
}
`;

outputs.push({
  file: path.join(
    ROOT,
    "scripts",
    "strategy-comparison.mjs"
  ),
  content: launcher,
});

// ==========================================
// SAFE INSTALLATION
// ==========================================

for (const output of outputs) {
  if (output.file !== DASHBOARD &&
      fs.existsSync(output.file)) {
    throw new Error(
      "Dosya zaten mevcut: " + output.file
    );
  }
}

for (const mode of modes) {
  for (const suffix of [".json", "-config.json"]) {
    const file = path.join(
      DATA,
      "strategy-" + mode + suffix
    );

    if (fs.existsSync(file)) {
      throw new Error(
        "Mevcut portfoy korunuyor: " + file
      );
    }
  }
}

fs.mkdirSync(BACKUP, { recursive: true });

fs.copyFileSync(
  ENGINE,
  path.join(BACKUP, "strategy-monitor.mjs")
);

fs.copyFileSync(
  DASHBOARD,
  path.join(BACKUP, "StrategyDashboard.tsx")
);

const created = [];

try {
  for (const output of outputs) {
    if (output.file === DASHBOARD) continue;

    created.push(output.file);
    write(output.file, output.content);

    if (output.file.endsWith(".mjs")) {
      execFileSync(
        process.execPath,
        ["--check", output.file],
        { stdio: "inherit" }
      );
    }
  }

  write(DASHBOARD, dashboard);

  console.log("");
  console.log("==================================");
  console.log("V1.8.7 INSTALLATION SUCCESS");
  console.log("==================================");
  console.log("Opportunity portfolio: READY");
  console.log("Signal portfolio: READY");
  console.log("Daily comparison: READY");
  console.log("Existing strategy: PRESERVED");
  console.log("Radar engines: UNCHANGED");
  console.log("Additional Helius RPC: ZERO");
  console.log("Backup:", BACKUP);
  console.log("==================================");

} catch (error) {
  for (const file of created) {
    fs.rmSync(file, { force: true });
  }

  fs.copyFileSync(
    path.join(BACKUP, "StrategyDashboard.tsx"),
    DASHBOARD
  );

  throw error;
}