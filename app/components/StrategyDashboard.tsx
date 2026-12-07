
"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  TrendingUp,
  TrendingDown,
  Target,
  ShieldCheck,
  Wallet,
  AlertTriangle,
  RefreshCw,
  BarChart3,
  Clock,
  Settings,
} from "lucide-react";

type Position = {
  id: string;
  mint: string;
  symbol: string;
  name: string;
  quantity: number;
  cost: number;
  entryPrice: number;
  currentPrice: number | null;
  currentValue: number | null;
  unrealizedPnl: number | null;
  returnPercent: number | null;
  entryOpportunityScore: number;
  entryDataQualityScore: number;
  openedAt: number;
  priceFresh: boolean;
};

type ClosedTrade = {
  id: string;
  mint: string;
  symbol: string;
  cost: number;
  proceeds: number;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  returnPercent: number;
  holdingMinutes: number;
  entryOpportunityScore: number;
  entryDataQualityScore: number;
  reason: string;
  openedAt: number;
  closedAt: number;
};

type EquityPoint = {
  timestamp: number;
  equity: number | null;
  cash: number;
  realizedPnl: number;
  totalPnl: number | null;
  drawdownPercent: number | null;
  openPositions: number;
  valuationComplete: boolean;
};

type StrategyConfig = {
  enabled: boolean;
  initialBalance: number;
  tradeBudget: number;
  maxPositions: number;
  minOpportunityScore: number;
  minDataQualityScore: number;
  stopLossPercent: number;
  takeProfitPercent: number;
  feePercent: number;
  slippagePercent: number;
  maxHoldingMinutes: number;
  cooldownMinutes: number;
  refreshIntervalMs: number;
  maxDataAgeMs: number;
};

type Metrics = {
  initialBalance: number;
  cash: number;
  equity: number | null;
  realizedPnl: number;
  unrealizedPnl: number | null;
  totalPnl: number | null;
  totalReturnPercent: number | null;
  totalClosedTrades: number;
  totalExecutions: number;
  openPositions: number;
  unknownPositions: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRate: number | null;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  averageTradePnl: number | null;
  averageReturnPercent: number | null;
  totalFees: number;
  peakEquity: number;
  currentDrawdownPercent: number | null;
  maxDrawdownPercent: number;
  bestTrade: ClosedTrade | null;
  worstTrade: ClosedTrade | null;
  exitReasons: Record<string, number>;
  valuationComplete: boolean;
};

type StrategyData = {
  success: boolean;
  version: string;
  simulation: boolean;
  updatedAt: number;
  createdAt: number;
  status: string;
  sourceStatus: string;
  sourceUpdatedAt: number | null;
  stale: boolean;
  dataAgeMs: number;
  round: number;
  candidateCount: number;
  newTrades: number;
  lastError: string | null;
  initialBalance: number;
  cash: number;
  config: StrategyConfig;
  metrics: Metrics;
  positions: Position[];
  closedTrades: ClosedTrade[];
  equityHistory: EquityPoint[];
};

type ChartRange = "1h" | "24h" | "7d" | "all";

const PANEL =
  "rounded-xl border border-slate-800 bg-[#0c111c] p-5";

function finite(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  );
}

function money(value: unknown) {
  if (!finite(value)) return "—";

  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
}

function percent(value: unknown) {
  if (!finite(value)) return "—";

  return `${value.toFixed(2)}%`;
}

function numberText(value: unknown) {
  if (!finite(value)) return "—";

  return value.toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });
}

function priceText(value: unknown) {
  if (!finite(value) || value <= 0) {
    return "—";
  }

  return "$" + value.toLocaleString("en-US", {
    maximumSignificantDigits: 8,
  });
}

function dateText(value: unknown) {
  if (!finite(value)) return "—";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "—";
  }

  return date.toLocaleString("tr-TR");
}

function pnlColor(value: unknown) {
  if (!finite(value)) return "text-slate-500";

  return value >= 0
    ? "text-emerald-400"
    : "text-red-400";
}

function reasonLabel(reason: string) {
  const labels: Record<string, string> = {
    stop_loss: "Stop-Loss",
    take_profit: "Take-Profit",
    risk_exit: "Risk Çıkışı",
    time_exit: "Süre Doldu",
    qualified_opportunity: "Uygun Fırsat",
  };

  return labels[reason] || reason;
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    running: "Çalışıyor",
    starting: "Başlatılıyor",
    waiting_for_data: "Veri Bekleniyor",
    waiting_for_wallet: "Cüzdan Verisi Bekleniyor",
    entries_paused: "Yeni Alımlar Duraklatıldı",
    config_error: "Ayar Hatası",
    stopped: "Durduruldu",
  };

  return labels[status] || status;
}

function MetricCard({
  label,
  value,
  color = "text-white",
  description,
}: {
  label: string;
  value: string;
  color?: string;
  description?: string;
}) {
  return (
    <div className={PANEL}>
      <p className="text-xs text-slate-500">
        {label}
      </p>

      <p className={`mt-3 text-2xl font-bold ${color}`}>
        {value}
      </p>

      {description && (
        <p className="mt-2 text-[11px] text-slate-500">
          {description}
        </p>
      )}
    </div>
  );
}

function EquityChart({
  history,
  initialBalance,
  range,
  now,
}: {
  history: EquityPoint[];
  initialBalance: number;
  range: ChartRange;
  now: number;
}) {
  const durations: Record<ChartRange, number> = {
    "1h": 3600000,
    "24h": 86400000,
    "7d": 604800000,
    all: Infinity,
  };

  const startTime =
    range === "all"
      ? 0
      : now - durations[range];

  const points = history
    .filter(
      (point) =>
        finite(point.timestamp) &&
        point.timestamp >= startTime &&
        point.timestamp <= now + 1000
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  const validPoints = points.filter(
    (point) =>
      point.valuationComplete === true &&
      finite(point.equity)
  );

  if (validPoints.length < 2) {
    return (
      <div className="flex h-64 flex-col items-center justify-center rounded-lg border border-slate-800 bg-[#080c14]">
        <BarChart3
          size={36}
          className="mb-4 text-slate-700"
        />

        <p className="text-sm text-slate-400">
          Grafik için yeterli değerleme kaydı yok.
        </p>

        <p className="mt-2 text-xs text-slate-600">
          Motor her dakika portföy kaydı oluşturur.
        </p>
      </div>
    );
  }

  const width = 1000;
  const height = 300;

  const left = 85;
  const right = 25;
  const top = 20;
  const bottom = 40;

  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  let minValue = initialBalance;
  let maxValue = initialBalance;

  for (const point of validPoints) {
    if (finite(point.equity)) {
      minValue = Math.min(minValue, point.equity);
      maxValue = Math.max(maxValue, point.equity);
    }
  }

  const padding = Math.max(
    (maxValue - minValue) * 0.1,
    initialBalance * 0.002,
    0.01
  );

  minValue = Math.max(0, minValue - padding);
  maxValue += padding;

  const valueRange = Math.max(
    maxValue - minValue,
    0.01
  );

  const firstTime = points[0].timestamp;

  const lastTime =
    points[points.length - 1].timestamp;

  const timeRange = Math.max(
    lastTime - firstTime,
    1
  );

  function x(timestamp: number) {
    return (
      left +
      ((timestamp - firstTime) / timeRange) *
        plotWidth
    );
  }

  function y(value: number) {
    return (
      top +
      ((maxValue - value) / valueRange) *
        plotHeight
    );
  }

  let line = "";
  let connected = false;
  let previousTime: number | null = null;

  for (const point of points) {
    if (
      point.valuationComplete !== true ||
      !finite(point.equity)
    ) {
      connected = false;
      previousTime = null;
      continue;
    }

    if (
      previousTime !== null &&
      point.timestamp - previousTime > 120000
    ) {
      connected = false;
    }

    line +=
      `${connected ? "L" : "M"}` +
      `${x(point.timestamp).toFixed(2)} ` +
      `${y(point.equity).toFixed(2)} `;

    connected = true;
    previousTime = point.timestamp;
  }

  const lastValid =
    validPoints[validPoints.length - 1];

  const lineColor =
    finite(lastValid.equity) &&
    lastValid.equity >= initialBalance
      ? "#34d399"
      : "#f87171";

  const ticks = Array.from(
    { length: 5 },
    (_, index) =>
      minValue + (valueRange * index) / 4
  );

  return (
    <div className="overflow-hidden rounded-lg border border-slate-800 bg-[#080c14] p-2">

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label="Sanal strateji portföy değer grafiği"
      >

        {ticks.map((value, index) => (
          <g key={index}>
            <line
              x1={left}
              x2={width - right}
              y1={y(value)}
              y2={y(value)}
              stroke="#1e293b"
              strokeDasharray="4 5"
            />

            <text
              x={left - 10}
              y={y(value) + 4}
              textAnchor="end"
              fill="#64748b"
              fontSize="11"
            >
              {money(value)}
            </text>
          </g>
        ))}

        <line
          x1={left}
          x2={width - right}
          y1={y(initialBalance)}
          y2={y(initialBalance)}
          stroke="#64748b"
          strokeDasharray="6 6"
          opacity="0.8"
        />

        <path
          d={line}
          fill="none"
          stroke={lineColor}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {Array.from(
          { length: 5 },
          (_, index) => {
            const timestamp =
              firstTime +
              (timeRange * index) / 4;

            return (
              <text
                key={index}
                x={x(timestamp)}
                y={height - 12}
                textAnchor={
                  index === 0
                    ? "start"
                    : index === 4
                      ? "end"
                      : "middle"
                }
                fill="#64748b"
                fontSize="11"
              >
                {new Date(timestamp).toLocaleString(
                  "tr-TR",
                  {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  }
                )}
              </text>
            );
          }
        )}

      </svg>

      <div className="flex flex-wrap gap-5 px-4 pb-3 text-xs text-slate-500">
        <span className="flex items-center gap-2">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: lineColor }}
          />
          Portföy Değeri
        </span>

        <span className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-slate-500" />
          Başlangıç Sermayesi
        </span>
      </div>

    </div>
  );
}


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

type RealisticDiagnostics = {
  entryAttempts?: number;
  acceptedEntries?: number;
  rejectedEntries?: number;
  exitAttempts?: number;
  failedExitQuotes?: number;
  successfulExitQuotes?: number;
  unsellablePositions?: number;
  apiRequests?: number;
  apiErrors?: number;
  apiRateLimits?: number;
  heliusRpcRequests?: number;
};

type ComparisonPortfolio = {
  version?: string;
  sourceStatus?: string;
  diagnostics?: RealisticDiagnostics | null;
  closedTrades?: ClosedTrade[];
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
        V1.8.8 • Türkiye saati • 3 bağımsız sanal strateji
      </p>

      {comparisonError && (
        <p className="mt-3 text-amber-400">
          Karşılaştırma verisine ulaşılamadı.
        </p>
      )}

      <div className="mt-5 grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">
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

          const realistic = portfolio.mode === "realistic";

          const diagnostics = portfolio.diagnostics;

          const label =
            portfolio.mode === "opportunity"
              ? "Fırsat Modu"
              : portfolio.mode === "signal"
                ? "Sinyal Modu"
                : "Jupiter Gerçekçi Mod";

          return (
            <div
              key={portfolio.mode}
              className="rounded-xl border border-slate-800 bg-[#080c14] p-5"
            >
              <h3 className="text-lg font-bold text-cyan-400">
                {label}
              </h3>

              {realistic && (
                <p className="mt-2 text-xs text-emerald-400">
                  Jupiter teklif tabanlı sanal işlem
                </p>
              )}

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

              {realistic && (
                <div className="mt-5 space-y-4">

                  <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-4">

                    <h4 className="font-semibold text-cyan-400">
                      Jupiter İşlem Kontrolleri
                    </h4>

                    <div className="mt-4 grid grid-cols-2 gap-3">

                      <MetricCard
                        label="Nakit USDC"
                        value={money(metrics?.cash)}
                        color="text-emerald-400"
                      />

                      <MetricCard
                        label="Alım denemesi"
                        value={numberText(
                          diagnostics?.entryAttempts
                        )}
                      />

                      <MetricCard
                        label="Kabul edilen alım"
                        value={numberText(
                          diagnostics?.acceptedEntries
                        )}
                        color="text-emerald-400"
                      />

                      <MetricCard
                        label="Reddedilen alım"
                        value={numberText(
                          diagnostics?.rejectedEntries
                        )}
                        color="text-amber-400"
                      />

                      <MetricCard
                        label="Başarılı satış teklifi"
                        value={numberText(
                          diagnostics?.successfulExitQuotes
                        )}
                        color="text-emerald-400"
                      />

                      <MetricCard
                        label="Başarısız satış teklifi"
                        value={numberText(
                          diagnostics?.failedExitQuotes
                        )}
                        color="text-red-400"
                      />

                      <MetricCard
                        label="Satış teklifi alınamayan"
                        value={numberText(
                          diagnostics?.unsellablePositions
                        )}
                        color="text-amber-400"
                      />

                      <MetricCard
                        label="Tahmini işlem maliyeti"
                        value={money(metrics?.totalFees)}
                      />

                      <MetricCard
                        label="Jupiter API sorgusu"
                        value={numberText(
                          diagnostics?.apiRequests
                        )}
                      />

                      <MetricCard
                        label="Jupiter API hatası"
                        value={numberText(
                          diagnostics?.apiErrors
                        )}
                      />

                      <MetricCard
                        label="API limit hatası"
                        value={numberText(
                          diagnostics?.apiRateLimits
                        )}
                      />

                      <MetricCard
                        label="Helius RPC sorgusu"
                        value={numberText(
                          diagnostics?.heliusRpcRequests
                        )}
                      />

                    </div>

                    <p className="mt-4 text-xs text-slate-400">
                      Gerçek cüzdan ve işlem imzalama kapalı.
                      Jupiter teklifleri gerçek işlem
                      gerçekleşmesini garanti etmez.
                    </p>

                  </div>

                  <h4 className="font-semibold text-white">
                    Gerçekçi Mod Kapanan İşlemler
                  </h4>

                  <div className="max-h-80 overflow-auto">
                    <table className="w-full whitespace-nowrap text-left text-xs">

                      <thead className="text-slate-500">
                        <tr>
                          <th className="p-2">Token</th>
                          <th className="p-2">Maliyet</th>
                          <th className="p-2">Satış</th>
                          <th className="p-2">Net K/Z</th>
                        </tr>
                      </thead>

                      <tbody>
                        {(portfolio.closedTrades ?? [])
                          .slice()
                          .sort((a, b) => b.closedAt - a.closedAt)
                          .slice(0, 50)
                          .map(trade => (
                            <tr
                              key={trade.id}
                              className="border-t border-slate-800"
                            >
                              <td className="p-2">
                                {trade.symbol}
                              </td>

                              <td className="p-2">
                                {money(trade.cost)}
                              </td>

                              <td className="p-2">
                                {money(trade.proceeds)}
                              </td>

                              <td className={
                                "p-2 " + pnlColor(trade.pnl)
                              }>
                                {money(trade.pnl)}
                              </td>
                            </tr>
                          ))}

                        {(portfolio.closedTrades ?? []).length === 0 && (
                          <tr>
                            <td
                              colSpan={4}
                              className="p-5 text-center text-slate-500"
                            >
                              Henüz kapanan işlem yok.
                            </td>
                          </tr>
                        )}
                      </tbody>

                    </table>
                  </div>

                </div>
              )}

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
        Fırsat ve Sinyal modları referans fiyatları,
        Gerçekçi Mod Jupiter işlem tekliflerini kullanır.
        Tüm sonuçlar sanaldır. Gerçek emir gerçekleşmesi
        veya kazanç garantisi değildir.
      </p>
    </section>
  );
}

export default function StrategyDashboard() {
  const [data, setData] =
    useState<StrategyData | null>(null);

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(0);

  const [refreshKey, setRefreshKey] =
    useState(0);

  const [range, setRange] =
    useState<ChartRange>("24h");

  const [tradeFilter, setTradeFilter] =
    useState("all");

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let stopped = false;

    let timer:
      | ReturnType<typeof setTimeout>
      | undefined;

    let controller:
      | AbortController
      | undefined;

    async function load() {
      controller = new AbortController();

      const timeout = setTimeout(() => {
        controller?.abort();
      }, 10000);

      try {
        const response = await fetch(
          "/api/strategy",
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(
            "Strateji motoruna ulaşılamadı."
          );
        }

        const result = await response.json();

        if (
          result.success !== true ||
          result.simulation !== true ||
          !finite(result.updatedAt) ||
          !result.metrics ||
          !result.config ||
          !Array.isArray(result.positions) ||
          !Array.isArray(result.closedTrades) ||
          !Array.isArray(result.equityHistory)
        ) {
          throw new Error(
            "Geçersiz strateji verisi."
          );
        }

        if (!stopped) {
          setData(result);
          setNow(Date.now());
          setError("");
          setLoading(false);
        }
      } catch (err) {
        if (!stopped) {
          setError(
            err instanceof Error
              ? err.message
              : "Veri alınamadı."
          );

          setLoading(false);
        }
      } finally {
        clearTimeout(timeout);

        if (!stopped) {
          timer = setTimeout(load, 5000);
        }
      }
    }

    void load();

    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [refreshKey]);

  if (loading && !data) {
    return (
      <div className={`${PANEL} text-slate-400`}>
        Strateji performansı yükleniyor...
      </div>
    );
  }

  if (!data) {
    return (
      <div className={PANEL}>
        <div className="flex items-center gap-3 text-amber-400">
          <AlertTriangle size={22} />

          <span>
            {error || "Strateji verisi bulunamadı."}
          </span>
        </div>

        <p className="mt-4 text-sm text-slate-500">
          Strateji motorunun açık olduğunu kontrol et.
        </p>

        <code className="mt-3 block rounded-lg bg-[#080c14] p-4 text-xs text-cyan-400">
          node scripts/strategy-monitor.mjs
        </code>

        <button
          onClick={() =>
            setRefreshKey((value) => value + 1)
          }
          className="mt-4 rounded-lg bg-slate-800 px-4 py-2 text-sm"
        >
          Tekrar Dene
        </button>
      </div>
    );
  }

  const metrics = data.metrics;
  const config = data.config;

  const age = now - data.updatedAt;

  const stale =
    Boolean(error) ||
    data.stale ||
    age < -1000 ||
    age >
      Math.max(
        20000,
        config.refreshIntervalMs * 3
      );

  const running =
    !stale && data.status === "running";

  const valuationAvailable =
    !stale &&
    data.sourceStatus === "fresh" &&
    metrics.valuationComplete === true;

  const equity =
    valuationAvailable ||
    data.positions.length === 0
      ? metrics.equity
      : null;

  const totalPnl =
    equity === null
      ? null
      : equity - data.initialBalance;

  const totalReturn =
    totalPnl === null ||
    !finite(data.initialBalance) ||
    data.initialBalance <= 0
      ? null
      : (totalPnl / data.initialBalance) * 100;

  const filteredTrades =
    data.closedTrades.filter((trade) => {
      if (tradeFilter === "wins") {
        return trade.pnl > 0;
      }

      if (tradeFilter === "losses") {
        return trade.pnl < 0;
      }

      if (tradeFilter === "stop_loss") {
        return trade.reason === "stop_loss";
      }

      if (tradeFilter === "take_profit") {
        return trade.reason === "take_profit";
      }

      return true;
    });

  const scoreGroups = [
    { label: "0–39", min: 0, max: 40 },
    { label: "40–59", min: 40, max: 60 },
    { label: "60–79", min: 60, max: 80 },
    { label: "80–100", min: 80, max: 101 },
  ].map((group) => {
    const trades = data.closedTrades.filter(
      (trade) =>
        finite(trade.entryOpportunityScore) &&
        trade.entryOpportunityScore >= group.min &&
        trade.entryOpportunityScore < group.max
    );

    const wins = trades.filter(
      (trade) => trade.pnl > 0
    ).length;

    const pnl = trades.reduce(
      (sum, trade) => sum + trade.pnl,
      0
    );

    const cost = trades.reduce(
      (sum, trade) => sum + trade.cost,
      0
    );

    return {
      ...group,
      count: trades.length,
      wins,
      pnl,
      winRate:
        trades.length > 0
          ? (wins / trades.length) * 100
          : null,
      returnPercent:
        cost > 0
          ? (pnl / cost) * 100
          : null,
    };
  });

  const settings = [
    {
      label: "Yeni Alımlar",
      value: config.enabled ? "Aktif" : "Pasif",
    },
    {
      label: "İşlem Bütçesi",
      value: money(config.tradeBudget),
    },
    {
      label: "Maksimum Pozisyon",
      value: numberText(config.maxPositions),
    },
    {
      label: "Minimum Fırsat Skoru",
      value: numberText(config.minOpportunityScore),
    },
    {
      label: "Minimum Veri Kalitesi",
      value: numberText(config.minDataQualityScore),
    },
    {
      label: "Stop-Loss",
      value: percent(config.stopLossPercent),
    },
    {
      label: "Take-Profit",
      value: percent(config.takeProfitPercent),
    },
    {
      label: "Komisyon",
      value: percent(config.feePercent),
    },
    {
      label: "Fiyat Kayması",
      value: percent(config.slippagePercent),
    },
    {
      label: "Maksimum Bekleme",
      value: `${config.maxHoldingMinutes} dk`,
    },
    {
      label: "Tekrar Alım Bekleme",
      value: `${config.cooldownMinutes} dk`,
    },
    {
      label: "Kontrol Aralığı",
      value: `${config.refreshIntervalMs / 1000} sn`,
    },
  ];

  return (
    <div className="space-y-6" translate="no">
      <DailyStrategyComparison />

      {/* HEADER */}

      <section className={PANEL}>

        <div className="flex flex-wrap items-center justify-between gap-4">

          <div className="flex items-center gap-4">

            <div className="rounded-xl bg-cyan-500/10 p-3">
              <Activity
                size={28}
                className="text-cyan-400"
              />
            </div>

            <div>
              <h2 className="text-xl font-bold text-white">
                Eski Strateji Portföyü
              </h2>

              <p className="mt-1 text-xs text-slate-500">
                AUTOMATED PAPER STRATEGY V1.4.1
              </p>
            </div>

          </div>

          <div className="flex items-center gap-3">

            <span
              className={`rounded-lg border px-4 py-2 text-xs ${
                running
                  ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                  : "border-amber-500/20 bg-amber-500/10 text-amber-400"
              }`}
            >
              {stale
                ? "ESKİ MOTOR VERİSİ"
                : statusLabel(data.status)}
            </span>

            <button
              onClick={() =>
                setRefreshKey((value) => value + 1)
              }
              className="rounded-lg border border-slate-800 p-3 text-slate-400 hover:text-white"
              aria-label="Verileri yenile"
            >
              <RefreshCw size={17} />
            </button>

          </div>

        </div>

        <div className="mt-5 flex flex-wrap gap-5 text-xs text-slate-500">

          <span>
            Motor: V{data.version}
          </span>

          <span>
            Tur: {data.round ?? 0}
          </span>

          <span>
            Uygun Aday: {data.candidateCount ?? 0}
          </span>

          <span>
            Son Güncelleme: {dateText(data.updatedAt)}
          </span>

          <span className="text-cyan-400">
            SANAL İŞLEM MODU
          </span>

        </div>

      </section>

      {/* WARNINGS */}

      {(stale || data.sourceStatus !== "fresh") && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-400">

          <AlertTriangle
            size={20}
            className="shrink-0"
          />

          <div>
            <p className="font-medium">
              {stale
                ? "Strateji motoru verisi güncel değil."
                : "Güncel fırsat verisi bekleniyor."}
            </p>

            <p className="mt-1 text-xs opacity-80">
              Görüntülenen kayıtlar son kaydedilen
              sonuçlardır. Güncel fiyat bulunmadan
              simüle edilmiş satış yapılmaz.
            </p>
          </div>

        </div>
      )}

      {data.lastError && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4 text-xs text-amber-400">
          Motor mesajı: {data.lastError}
        </div>
      )}

      {/* PORTFOLIO METRICS */}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-3 2xl:grid-cols-6">

        <MetricCard
          label="Başlangıç Sermayesi"
          value={money(data.initialBalance)}
        />

        <MetricCard
          label="Nakit Bakiye"
          value={money(data.cash)}
          color="text-emerald-400"
        />

        <MetricCard
          label="Portföy Değeri"
          value={money(equity)}
          color="text-cyan-400"
        />

        <MetricCard
          label="Toplam Net K/Z"
          value={money(totalPnl)}
          color={pnlColor(totalPnl)}
        />

        <MetricCard
          label="Toplam Getiri"
          value={percent(totalReturn)}
          color={pnlColor(totalReturn)}
        />

        <MetricCard
          label="Gerçekleşen Sanal K/Z"
          value={money(metrics.realizedPnl)}
          color={pnlColor(metrics.realizedPnl)}
        />

      </div>

      {/* PERFORMANCE METRICS */}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-3 2xl:grid-cols-6">

        <MetricCard
          label="Başarı Oranı"
          value={percent(metrics.winRate)}
          color="text-emerald-400"
          description={`${metrics.winningTrades ?? 0} kazanan işlem`}
        />

        <MetricCard
          label="Kapanan Pozisyon"
          value={numberText(metrics.totalClosedTrades)}
        />

        <MetricCard
          label="Açık Pozisyon"
          value={`${metrics.openPositions ?? 0} / ${config.maxPositions}`}
          color="text-cyan-400"
        />

        <MetricCard
          label="Maksimum Gözlenen Düşüş"
          value={percent(metrics.maxDrawdownPercent)}
          color="text-red-400"
        />

        <MetricCard
          label="Profit Factor"
          value={numberText(metrics.profitFactor)}
          description="Brüt kâr / brüt zarar"
        />

        <MetricCard
          label="Toplam Komisyon"
          value={money(metrics.totalFees)}
          color="text-amber-400"
        />

      </div>

      {/* EQUITY CHART */}

      <section className={PANEL}>

        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">

          <h3 className="flex items-center gap-3 font-semibold text-white">
            <TrendingUp
              size={21}
              className="text-emerald-400"
            />
            Portföy Performans Grafiği
          </h3>

          <div className="flex gap-2">

            {(
              [
                ["1h", "1 Saat"],
                ["24h", "24 Saat"],
                ["7d", "7 Gün"],
                ["all", "Tümü"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                onClick={() => setRange(value)}
                className={`rounded-lg px-3 py-2 text-xs ${
                  range === value
                    ? "bg-cyan-500/15 text-cyan-400"
                    : "bg-[#080c14] text-slate-500 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}

          </div>

        </div>

        <EquityChart
          history={data.equityHistory}
          initialBalance={data.initialBalance}
          range={range}
          now={now}
        />

        <p className="mt-3 text-xs text-slate-500">
          Grafik gözlenen sanal portföy değerlerini
          gösterir. Eksik değerleme kayıtları ve uzun
          veri kesintileri çizgide boşluk bırakır.
        </p>

      </section>

      {/* BEST / WORST TRADE */}

      <div className="grid gap-4 xl:grid-cols-3">

        <section className={PANEL}>

          <h3 className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
            <TrendingUp size={18} />
            En İyi İşlem
          </h3>

          <p className="mt-4 text-xl font-bold text-white">
            {metrics.bestTrade?.symbol || "—"}
          </p>

          <p className="mt-2 text-2xl font-bold text-emerald-400">
            {percent(metrics.bestTrade?.returnPercent)}
          </p>

          <p className="mt-2 text-sm text-slate-500">
            Net K/Z: {money(metrics.bestTrade?.pnl)}
          </p>

        </section>

        <section className={PANEL}>

          <h3 className="flex items-center gap-2 text-sm font-semibold text-red-400">
            <TrendingDown size={18} />
            En Kötü İşlem
          </h3>

          <p className="mt-4 text-xl font-bold text-white">
            {metrics.worstTrade?.symbol || "—"}
          </p>

          <p className="mt-2 text-2xl font-bold text-red-400">
            {percent(metrics.worstTrade?.returnPercent)}
          </p>

          <p className="mt-2 text-sm text-slate-500">
            Net K/Z: {money(metrics.worstTrade?.pnl)}
          </p>

        </section>

        <section className={PANEL}>

          <h3 className="flex items-center gap-2 text-sm font-semibold text-cyan-400">
            <Target size={18} />
            Ortalama İşlem
          </h3>

          <p
            className={`mt-4 text-2xl font-bold ${pnlColor(metrics.averageTradePnl)}`}
          >
            {money(metrics.averageTradePnl)}
          </p>

          <p className="mt-2 text-sm text-slate-400">
            Ortalama Getiri:{" "}
            {percent(metrics.averageReturnPercent)}
          </p>

          <p className="mt-2 text-xs text-slate-500">
            Yalnızca kapanan pozisyonlar
          </p>

        </section>

      </div>

      {/* OPEN POSITIONS */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <Wallet
            size={20}
            className="text-cyan-400"
          />
          Otomatik Açık Pozisyonlar
        </h3>

        <div className="overflow-x-auto">

          <table className="w-full whitespace-nowrap text-left text-sm">

            <thead className="bg-[#101725] text-xs text-slate-400">
              <tr>
                {[
                  "TOKEN",
                  "ALIM ZAMANI",
                  "MALİYET",
                  "GİRİŞ FİYATI",
                  "GÜNCEL FİYAT",
                  "TAHMİNİ ÇIKIŞ DEĞERİ",
                  "NET K/Z",
                  "GETİRİ",
                  "FIRSAT SKORU",
                  "DURUM",
                ].map((label) => (
                  <th
                    key={label}
                    className="p-4"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>

              {data.positions.map((position) => {
                const fresh =
                  !stale &&
                  data.sourceStatus === "fresh" &&
                  position.priceFresh === true;

                const pnl =
                  fresh
                    ? position.unrealizedPnl
                    : null;

                return (
                  <tr
                    key={position.id}
                    className="border-b border-slate-800"
                  >

                    <td className="p-4">
                      <a
                        href={`https://dexscreener.com/solana/${encodeURIComponent(position.mint)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-bold text-white hover:text-cyan-400"
                      >
                        {position.symbol}
                      </a>

                      <p className="mt-1 max-w-32 truncate text-xs text-slate-500">
                        {position.name}
                      </p>
                    </td>

                    <td className="p-4 text-xs text-slate-400">
                      {dateText(position.openedAt)}
                    </td>

                    <td className="p-4">
                      {money(position.cost)}
                    </td>

                    <td className="p-4">
                      {priceText(position.entryPrice)}
                    </td>

                    <td className="p-4">
                      {priceText(
                        fresh
                          ? position.currentPrice
                          : null
                      )}
                    </td>

                    <td className="p-4 text-cyan-400">
                      {money(
                        fresh
                          ? position.currentValue
                          : null
                      )}
                    </td>

                    <td className={`p-4 ${pnlColor(pnl)}`}>
                      {money(pnl)}
                    </td>

                    <td className={`p-4 ${pnlColor(pnl)}`}>
                      {percent(
                        fresh
                          ? position.returnPercent
                          : null
                      )}
                    </td>

                    <td className="p-4 text-cyan-400">
                      {numberText(position.entryOpportunityScore)}
                    </td>

                    <td className="p-4">

                      <span
                        className={`rounded-lg px-3 py-2 text-xs ${
                          fresh
                            ? "bg-emerald-500/10 text-emerald-400"
                            : "bg-amber-500/10 text-amber-400"
                        }`}
                      >
                        {fresh
                          ? "Takip Ediliyor"
                          : "Fiyat Bekleniyor"}
                      </span>

                    </td>

                  </tr>
                );
              })}

              {data.positions.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="py-16 text-center text-slate-500"
                  >
                    Henüz otomatik pozisyon açılmadı.
                  </td>
                </tr>
              )}

            </tbody>

          </table>

        </div>

      </section>

      {/* SCORE PERFORMANCE */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <BarChart3
            size={20}
            className="text-cyan-400"
          />
          Fırsat Skoru Performansı
        </h3>

        <div className="overflow-x-auto">

          <table className="w-full whitespace-nowrap text-left text-sm">

            <thead className="bg-[#101725] text-xs text-slate-400">
              <tr>
                <th className="p-4">SKOR ARALIĞI</th>
                <th className="p-4">İŞLEM</th>
                <th className="p-4">KAZANAN</th>
                <th className="p-4">BAŞARI ORANI</th>
                <th className="p-4">NET K/Z</th>
                <th className="p-4">GETİRİ</th>
              </tr>
            </thead>

            <tbody>

              {scoreGroups.map((group) => (
                <tr
                  key={group.label}
                  className="border-b border-slate-800"
                >

                  <td className="p-4 font-semibold text-cyan-400">
                    {group.label}
                  </td>

                  <td className="p-4">
                    {group.count}
                  </td>

                  <td className="p-4">
                    {group.wins}
                  </td>

                  <td className="p-4 text-emerald-400">
                    {percent(group.winRate)}
                  </td>

                  <td className={`p-4 ${pnlColor(group.pnl)}`}>
                    {money(group.pnl)}
                  </td>

                  <td className={`p-4 ${pnlColor(group.returnPercent)}`}>
                    {percent(group.returnPercent)}
                  </td>

                </tr>
              ))}

            </tbody>

          </table>

        </div>

        <p className="mt-4 text-xs text-slate-500">
          Sonuçlar yalnızca stratejinin açıp kapattığı
          pozisyonları kapsar. Düşük işlem sayısı
          güvenilir performans değerlendirmesi için
          yeterli değildir.
        </p>

      </section>

      {/* CLOSED TRADES */}

      <section className={PANEL}>

        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">

          <h3 className="flex items-center gap-3 font-semibold text-white">
            <Clock
              size={20}
              className="text-cyan-400"
            />
            Kapanan Strateji İşlemleri
          </h3>

          <select
            value={tradeFilter}
            onChange={(event) =>
              setTradeFilter(event.target.value)
            }
            className="rounded-lg border border-slate-800 bg-[#080c14] px-4 py-2 text-sm"
          >
            <option value="all">Tüm İşlemler</option>
            <option value="wins">Kazananlar</option>
            <option value="losses">Kaybedenler</option>
            <option value="stop_loss">Stop-Loss</option>
            <option value="take_profit">Take-Profit</option>
          </select>

        </div>

        <div className="max-h-[600px] overflow-auto">

          <table className="w-full whitespace-nowrap text-left text-sm">

            <thead className="sticky top-0 bg-[#101725] text-xs text-slate-400">
              <tr>
                {[
                  "TOKEN",
                  "KAPANIŞ",
                  "MALİYET",
                  "SATIŞ TUTARI",
                  "NET K/Z",
                  "GETİRİ",
                  "SÜRE",
                  "FIRSAT",
                  "ÇIKIŞ NEDENİ",
                ].map((label) => (
                  <th
                    key={label}
                    className="p-4"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>

              {filteredTrades.map((trade) => (
                <tr
                  key={trade.id}
                  className="border-b border-slate-800"
                >

                  <td className="p-4 font-bold text-white">
                    {trade.symbol}
                  </td>

                  <td className="p-4 text-xs text-slate-400">
                    {dateText(trade.closedAt)}
                  </td>

                  <td className="p-4">
                    {money(trade.cost)}
                  </td>

                  <td className="p-4">
                    {money(trade.proceeds)}
                  </td>

                  <td className={`p-4 ${pnlColor(trade.pnl)}`}>
                    {money(trade.pnl)}
                  </td>

                  <td className={`p-4 ${pnlColor(trade.returnPercent)}`}>
                    {percent(trade.returnPercent)}
                  </td>

                  <td className="p-4">
                    {numberText(trade.holdingMinutes)} dk
                  </td>

                  <td className="p-4 text-cyan-400">
                    {numberText(trade.entryOpportunityScore)}
                  </td>

                  <td className="p-4">
                    <span className="rounded-lg bg-slate-800 px-3 py-2 text-xs">
                      {reasonLabel(trade.reason)}
                    </span>
                  </td>

                </tr>
              ))}

              {filteredTrades.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="py-16 text-center text-slate-500"
                  >
                    Bu filtreye uygun kapanmış işlem yok.
                  </td>
                </tr>
              )}

            </tbody>

          </table>

        </div>

      </section>

      {/* EXIT REASONS */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <ShieldCheck
            size={20}
            className="text-emerald-400"
          />
          Pozisyon Çıkış Dağılımı
        </h3>

        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">

          {[
            "take_profit",
            "stop_loss",
            "risk_exit",
            "time_exit",
          ].map((reason) => {
            const count =
              metrics.exitReasons?.[reason] ?? 0;

            const ratio =
              metrics.totalClosedTrades > 0
                ? (
                    count /
                    metrics.totalClosedTrades
                  ) * 100
                : 0;

            return (
              <div
                key={reason}
                className="rounded-xl border border-slate-800 bg-[#080c14] p-4"
              >

                <p className="text-xs text-slate-400">
                  {reasonLabel(reason)}
                </p>

                <p className="mt-3 text-2xl font-bold text-white">
                  {count}
                </p>

                <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-800">

                  <div
                    className={`h-full rounded-full ${
                      reason === "take_profit"
                        ? "bg-emerald-500"
                        : reason === "stop_loss"
                          ? "bg-red-500"
                          : "bg-cyan-500"
                    }`}
                    style={{
                      width: `${Math.max(0, Math.min(100, ratio))}%`,
                    }}
                  />

                </div>

                <p className="mt-2 text-xs text-slate-500">
                  {percent(ratio)}
                </p>

              </div>
            );
          })}

        </div>

      </section>

      {/* SETTINGS */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <Settings
            size={20}
            className="text-cyan-400"
          />
          Aktif Strateji Ayarları
        </h3>

        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-4">

          {settings.map((setting) => (
            <div
              key={setting.label}
              className="rounded-lg border border-slate-800 bg-[#080c14] p-4"
            >

              <p className="text-xs text-slate-500">
                {setting.label}
              </p>

              <p className="mt-2 font-semibold text-white">
                {setting.value}
              </p>

            </div>
          ))}

        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Ayarlar şu anda salt okunur. Değişiklikler
          data/strategy-config.json dosyasından yapılır.
          Başlangıç bakiyesini değiştirmek mevcut
          portföyü sıfırlamaz.
        </p>

      </section>

      {/* FOOTER */}

      <section className={PANEL}>

        <div className="flex items-start gap-3">

          <AlertTriangle
            size={20}
            className="shrink-0 text-amber-400"
          />

          <div>
            <h4 className="text-sm font-semibold text-white">
              Simülasyon Bilgilendirmesi
            </h4>

            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              Bu strateji gerçek blockchain işlemi
              gerçekleştirmez. Sonuçlar referans fiyat
              ve tahmini işlem maliyetleri üzerinden
              hesaplanır. Gerçek likidite, işlem
              başarısızlıkları, fiyat etkisi ve
              satılabilirlik doğrulanmamıştır.
              Geçmiş simülasyon performansı gelecekteki
              kazancı garanti etmez.
            </p>
          </div>

        </div>

      </section>

    </div>
  );
}
