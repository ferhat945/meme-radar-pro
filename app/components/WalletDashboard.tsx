"use client";

import { useEffect, useState } from "react";
import {
  Wallet,
  Activity,
  ArrowUpRight,
  ArrowDownRight,
  Users,
  Clock,
  AlertTriangle,
  ExternalLink,
  Search,
  RefreshCw,
  Radio,
  Gauge,
} from "lucide-react";

// MEME RADAR PRO V0.9.2
// WALLET INTELLIGENCE DASHBOARD

type Trade = {
  id: string;
  mint: string;
  name?: string | null;
  symbol?: string | null;
  wallet: string;
  signature: string;
  side: "buy" | "sell";
  solAmount?: number | null;
  tokenAmount?: number | null;
  quoteStatus?: string;
  isWhale?: boolean | null;
  isCreator?: boolean | null;
  timestamp: number;
  detectedAt: number;
  commitment: "processed" | "confirmed";
  processedDelayMs?: number | null;
  confirmedDelayMs?: number | null;
};

type WindowStats = {
  observedTrades: number;
  buys: number;
  sells: number;
  uniqueBuyers: number;
  uniqueSellers: number;
  uniqueWallets: number;
  buyRatio: number | null;
  buySol: number | null;
  sellSol: number | null;
  netSol: number | null;
  knownSolTrades: number;
  unknownQuoteTrades: number;
  nonSolTrades: number;
  whaleBuys: number;
  whaleSells: number;
  creatorBuys: number;
  creatorSells: number;
  creatorUnknownTrades: number;
  solFlowPartial: boolean;
};

type LatencyStats = {
  count: number;
  average: number | null;
  min: number | null;
  max: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
};

type WhaleWallet = WindowStats & {
  wallet: string;
  observedTokenCount: number;
  lastTradeAt: number;
};

type WalletToken = {
  mint: string;
  name: string;
  symbol: string;
  walletStatus?: string;
  walletObserved?: boolean;
  walletStats1m?: WindowStats | null;
  walletStats5m?: WindowStats | null;
  walletStats15m?: WindowStats | null;
};

type WalletEngine = {
  version: string | null;
  status: string;
  available: boolean;
  stale: boolean;
  processedConnected: boolean;
  confirmedConnected: boolean;
  updatedAt: number | null;
  lastTradeAt: number | null;
  trackedTokenCount: number | null;
  retainedEventCount: number | null;
  pendingEventCount: number | null;
  whaleThresholdSol: number | null;
  observedStats5m: WindowStats | null;
  latency: {
    processed?: LatencyStats;
    confirmed?: LatencyStats;
    confirmation?: LatencyStats;
  } | null;
  counters: Record<string, number> | null;
  invalidReasons: Record<string, number> | null;
  coverage: {
    connectionGapDetected?: boolean;
    continuousConnectionWindow?: boolean;
    fullObservationWindow?: boolean;
  } | null;
  recentTrades: Trade[];
  recentPendingTrades: Trade[];
  recentWhaleTrades: Trade[];
  recentCreatorTrades: Trade[];
  whaleWallets: WhaleWallet[];
};

type ApiResponse = {
  success: boolean;
  walletEngine: WalletEngine;
  tokens: WalletToken[];
};

type TradeFilter =
  | "all"
  | "buy"
  | "sell"
  | "whale"
  | "creator"
  | "pending";

type TimeWindow = "1m" | "5m" | "15m";

const panelClass =
  "rounded-xl border border-slate-800 bg-[#0c111c]";

const inputClass =
  "rounded-lg border border-slate-800 bg-[#080c14] px-4 py-3 text-sm text-slate-200 outline-none focus:border-emerald-500";

// ==========================================
// FORMAT HELPERS
// ==========================================

function numberText(
  value: number | null | undefined,
  digits = 2
) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value)
  ) {
    return "—";
  }

  return value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}

function solText(
  value: number | null | undefined
) {
  return value == null ||
    !Number.isFinite(value)
    ? "—"
    : `${numberText(value, 4)} SOL`;
}

function delayText(
  value: number | null | undefined
) {
  return value == null ||
    !Number.isFinite(value)
    ? "—"
    : `${numberText(value / 1000, 3)} sn`;
}

function shortAddress(
  value: string | null | undefined
) {
  if (!value) return "—";

  return (
    value.slice(0, 6) +
    "..." +
    value.slice(-4)
  );
}

function ageText(
  timestamp: number | null | undefined,
  now: number
) {
  if (!timestamp || !now) return "—";

  const seconds = Math.max(
    0,
    Math.floor((now - timestamp) / 1000)
  );

  if (seconds < 60) return `${seconds} sn`;

  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} dk`;
  }

  return `${Math.floor(seconds / 3600)} sa`;
}

function netColor(
  value: number | null | undefined
) {
  if (value == null) return "text-slate-400";

  if (value > 0) return "text-emerald-400";
  if (value < 0) return "text-red-400";

  return "text-slate-300";
}

function getTokenStats(
  token: WalletToken,
  window: TimeWindow
) {
  if (window === "1m") {
    return token.walletStats1m;
  }

  if (window === "15m") {
    return token.walletStats15m;
  }

  return token.walletStats5m;
}

// ==========================================
// COMPONENT
// ==========================================

export default function WalletDashboard() {
  const [engine, setEngine] =
    useState<WalletEngine | null>(null);

  const [tokens, setTokens] =
    useState<WalletToken[]>([]);

  const [now, setNow] = useState(0);

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    useState<string | null>(null);

  const [paused, setPaused] =
    useState(false);

  const [search, setSearch] =
    useState("");

  const [filter, setFilter] =
    useState<TradeFilter>("all");

  const [timeWindow, setTimeWindow] =
    useState<TimeWindow>("5m");

  const [selectedMint, setSelectedMint] =
    useState("");

  // ========================================
  // CLOCK
  // ========================================

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // ========================================
  // LIVE API
  // ========================================

  useEffect(() => {
    if (paused) return;

    let cancelled = false;

    let timer: ReturnType<typeof setTimeout>;

    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(
          "/api/tokens",
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error("API bağlantı hatası.");
        }

        const data =
          (await response.json()) as ApiResponse;

        if (!data.success || !data.walletEngine) {
          throw new Error(
            "Cüzdan motoru verisi bulunamadı."
          );
        }

        if (cancelled) return;

        setEngine(data.walletEngine);

        setTokens(
          Array.isArray(data.tokens)
            ? data.tokens
            : []
        );

        setNow(Date.now());
        setError(null);
      } catch (err) {
        if (cancelled) return;

        setError(
          err instanceof Error
            ? err.message
            : "Veri bağlantısı kurulamadı."
        );
      } finally {
        if (!cancelled) {
          setLoading(false);

          timer = setTimeout(load, 2000);
        }
      }
    }

    void load();

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [paused]);

  // ========================================
  // DATA QUALITY
  // ========================================

  const stale =
    !engine?.updatedAt ||
    engine.stale ||
    now - engine.updatedAt > 10000;

  const live =
    !paused &&
    !error &&
    !stale &&
    engine?.confirmedConnected === true;

  const globalStats =
    engine?.observedStats5m ?? null;

  const observedTokens = tokens.filter(
    (token) => token.walletObserved === true
  );

  const selectedToken = tokens.find(
    (token) => token.mint === selectedMint
  );

  const selectedStats = selectedToken
    ? getTokenStats(selectedToken, timeWindow)
    : null;

  // ========================================
  // TRADE FILTERS
  // ========================================

  const tradeFilters: {
    id: TradeFilter;
    label: string;
  }[] = [
    { id: "all", label: "Tüm İşlemler" },
    { id: "buy", label: "Alımlar" },
    { id: "sell", label: "Satımlar" },
    { id: "whale", label: "Büyük İşlemler" },
    { id: "creator", label: "Kurucu İşlemleri" },
    { id: "pending", label: "Onay Bekleyenler" },
  ];

  const tradeSource =
    filter === "pending"
      ? engine?.recentPendingTrades ?? []
      : filter === "whale"
        ? engine?.recentWhaleTrades ?? []
        : filter === "creator"
          ? engine?.recentCreatorTrades ?? []
          : engine?.recentTrades ?? [];

  const searchValue =
    search.trim().toLowerCase();

  const filteredTrades = tradeSource
    .filter((trade) => {
      if (
        filter === "buy" &&
        trade.side !== "buy"
      ) {
        return false;
      }

      if (
        filter === "sell" &&
        trade.side !== "sell"
      ) {
        return false;
      }

      if (
        selectedMint &&
        trade.mint !== selectedMint
      ) {
        return false;
      }

      if (!searchValue) return true;

      return [
        trade.symbol,
        trade.name,
        trade.mint,
        trade.wallet,
        trade.signature,
      ].some((value) =>
        value?.toLowerCase().includes(searchValue)
      );
    })
    .slice(0, 100);

  // ========================================
  // TOKEN RANKING
  // ========================================

  const rankedTokens = [...observedTokens]
    .filter((token) => {
      const stats = getTokenStats(
        token,
        timeWindow
      );

      return (
        stats != null &&
        stats.observedTrades > 0
      );
    })
    .sort((a, b) => {
      const aStats = getTokenStats(
        a,
        timeWindow
      );

      const bStats = getTokenStats(
        b,
        timeWindow
      );

      return (
        (bStats?.netSol ?? -Infinity) -
          (aStats?.netSol ?? -Infinity) ||
        (bStats?.observedTrades ?? 0) -
          (aStats?.observedTrades ?? 0)
      );
    })
    .slice(0, 50);

  // ========================================
  // SUMMARY CARDS
  // ========================================

  const cards = [
    {
      label: "Gözlemlenen SOL Girişi",
      value: solText(globalStats?.buySol),
      icon: ArrowUpRight,
      color: "text-emerald-400",
    },
    {
      label: "Gözlemlenen SOL Çıkışı",
      value: solText(globalStats?.sellSol),
      icon: ArrowDownRight,
      color: "text-red-400",
    },
    {
      label: "Net SOL Akışı",
      value: solText(globalStats?.netSol),
      icon: Activity,
      color: netColor(globalStats?.netSol),
    },
    {
      label: "Benzersiz Alıcı",
      value: numberText(
        globalStats?.uniqueBuyers,
        0
      ),
      icon: Users,
      color: "text-cyan-400",
    },
    {
      label: "Benzersiz Satıcı",
      value: numberText(
        globalStats?.uniqueSellers,
        0
      ),
      icon: Users,
      color: "text-orange-400",
    },
    {
      label: "Gözlemlenen İşlem",
      value: numberText(
        globalStats?.observedTrades,
        0
      ),
      icon: Activity,
      color: "text-blue-400",
    },
    {
      label: "Büyük Alımlar",
      value: numberText(
        globalStats?.whaleBuys,
        0
      ),
      icon: Wallet,
      color: "text-purple-400",
    },
    {
      label: "Büyük Satımlar",
      value: numberText(
        globalStats?.whaleSells,
        0
      ),
      icon: Wallet,
      color: "text-pink-400",
    },
    {
      label: "Kurucu Alımları",
      value: numberText(
        globalStats?.creatorBuys,
        0
      ),
      icon: ArrowUpRight,
      color: "text-emerald-400",
    },
    {
      label: "Kurucu Satımları",
      value: numberText(
        globalStats?.creatorSells,
        0
      ),
      icon: AlertTriangle,
      color: "text-red-400",
    },
  ];

  // ========================================
  // RENDER
  // ========================================

  return (
    <div
      translate="no"
      className="space-y-6"
    >
      {/* HEADER */}

      <section
        className={`${panelClass} p-5`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="rounded-xl bg-purple-500/10 p-4">
              <Wallet
                size={28}
                className="text-purple-400"
              />
            </div>

            <div>
              <h2 className="text-xl font-bold text-white">
                Wallet Intelligence
              </h2>

              <p className="mt-1 text-sm text-slate-400">
                Solana canlı cüzdan ve işlem analizi
              </p>

              <p className="mt-1 text-xs text-slate-500">
                Engine V{engine?.version ?? "—"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`rounded-lg px-3 py-2 text-xs ${
                live
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "bg-amber-500/10 text-amber-400"
              }`}
            >
              {paused
                ? "DURAKLATILDI"
                : live
                  ? "CANLI"
                  : "GÜNCEL VERİ BEKLENİYOR"}
            </span>

            <button
              onClick={() => setPaused(!paused)}
              className="flex items-center gap-2 rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              <RefreshCw size={15} />

              <span>
                {paused
                  ? "Devam Et"
                  : "Duraklat"}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* CONNECTION */}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          {
            label: "Processed",
            value:
              !stale && engine?.processedConnected
                ? "Aktif"
                : "Kapalı / Eski",
            active:
              !stale && engine?.processedConnected,
          },
          {
            label: "Confirmed",
            value:
              !stale && engine?.confirmedConnected
                ? "Aktif"
                : "Kapalı / Eski",
            active:
              !stale && engine?.confirmedConnected,
          },
          {
            label: "Son Veri Güncellemesi",
            value: ageText(
              engine?.updatedAt,
              now
            ),
            active: live,
          },
          {
            label: "Saklanan İşlemler",
            value: numberText(
              engine?.retainedEventCount,
              0
            ),
            active: live,
          },
        ].map((item) => (
          <div
            key={item.label}
            className={`${panelClass} p-4`}
          >
            <div className="flex items-center gap-2">
              <Radio
                size={15}
                className={
                  item.active
                    ? "text-emerald-400"
                    : "text-amber-400"
                }
              />

              <span className="text-xs text-slate-400">
                {item.label}
              </span>
            </div>

            <p className="mt-3 text-lg font-bold text-white">
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {/* WARNINGS */}

      <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle
            size={20}
            className="shrink-0 text-amber-400"
          />

          <div className="space-y-1 text-xs leading-6 text-amber-200/80">
            <p>
              Veriler gözlemlenen Pump.fun işlemlerini
              kapsar. Tüm Solana işlemlerini kapsamaz.
            </p>

            <p>
              SOL miktarları ve kurucu eşleşmeleri
              ön analiz niteliğindedir. Event formatı
              bağımsız olarak doğrulanmamıştır.
            </p>

            <p>
              Processed işlemler kesinleşmiş değildir.
              Confirmed işlemler de finalized değildir.
            </p>

            {stale && (
              <p className="font-bold text-amber-400">
                Gösterilen veriler eski veya henüz
                alınmamış olabilir.
              </p>
            )}

            {paused && (
              <p className="font-bold">
                Panel duraklatıldı. Rakamlar son
                alınan veri görüntüsüne aittir.
              </p>
            )}

            {error && (
              <p className="font-bold text-red-400">
                {error}
              </p>
            )}

            {engine?.coverage?.connectionGapDetected && (
              <p>
                Son gözlem aralığında bağlantı
                kesintisi tespit edildi.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* GLOBAL SUMMARY */}

      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-white">
          Son 5 Dakika — Confirmed
        </h3>

        <span className="text-xs text-slate-500">
          Kısmi gözlem
        </span>
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-3 2xl:grid-cols-5">
        {cards.map((card) => (
          <div
            key={card.label}
            className={`${panelClass} p-4`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400">
                {card.label}
              </span>

              <card.icon
                size={18}
                className={card.color}
              />
            </div>

            <p
              className={`mt-4 text-xl font-bold ${card.color}`}
            >
              {card.value}
            </p>
          </div>
        ))}
      </div>

      {/* BUY SELL DISTRIBUTION */}

      <section className={`${panelClass} p-5`}>
        <h3 className="font-semibold text-white">
          Alım / Satım Dağılımı
        </h3>

        <div className="mt-5 flex items-center justify-between text-sm">
          <span className="text-emerald-400">
            Alım: {numberText(globalStats?.buys, 0)}
          </span>

          <span className="text-red-400">
            Satım: {numberText(globalStats?.sells, 0)}
          </span>
        </div>

        <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-slate-800">
          {globalStats?.buyRatio != null && (
            <>
              <div
                className="bg-emerald-500"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(0, globalStats.buyRatio)
                  )}%`,
                }}
              />

              <div
                className="bg-red-500"
                style={{
                  width: `${100 - Math.min(
                    100,
                    Math.max(0, globalStats.buyRatio)
                  )}%`,
                }}
              />
            </>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
          <div>
            <p className="text-slate-500">
              Alım oranı
            </p>

            <p className="mt-1 text-emerald-400">
              {globalStats?.buyRatio == null
                ? "—"
                : `${numberText(globalStats.buyRatio)}%`}
            </p>
          </div>

          <div>
            <p className="text-slate-500">
              SOL olarak sınıflanan
            </p>

            <p className="mt-1 text-white">
              {numberText(
                globalStats?.knownSolTrades,
                0
              )}
            </p>
          </div>

          <div>
            <p className="text-slate-500">
              Belirsiz quote
            </p>

            <p className="mt-1 text-amber-400">
              {numberText(
                globalStats?.unknownQuoteTrades,
                0
              )}
            </p>
          </div>

          <div>
            <p className="text-slate-500">
              SOL dışı işlemler
            </p>

            <p className="mt-1 text-cyan-400">
              {numberText(
                globalStats?.nonSolTrades,
                0
              )}
            </p>
          </div>
        </div>
      </section>

      {/* TOKEN ANALYSIS */}

      <section className={`${panelClass} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-semibold text-white">
              Token Bazlı SOL Akışı
            </h3>

            <p className="mt-1 text-xs text-slate-500">
              Gözlemlenen net SOL miktarına göre
              ilk 50 token
            </p>
          </div>

          <div className="flex gap-2">
            {(
              ["1m", "5m", "15m"] as TimeWindow[]
            ).map((window) => (
              <button
                key={window}
                onClick={() => setTimeWindow(window)}
                className={`rounded-lg px-4 py-2 text-xs ${
                  timeWindow === window
                    ? "bg-emerald-500/10 text-emerald-400"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {window === "1m"
                  ? "1 DK"
                  : window === "5m"
                    ? "5 DK"
                    : "15 DK"}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 max-h-[550px] overflow-auto">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="sticky top-0 bg-[#111827] text-xs text-slate-400">
              <tr>
                {[
                  "TOKEN",
                  "SOL GİRİŞİ",
                  "SOL ÇIKIŞI",
                  "NET SOL",
                  "ALIM / SATIM",
                  "ALICILAR",
                  "BÜYÜK ALIM",
                  "KURUCU SATIŞ",
                  "İŞLEMLER",
                ].map((header) => (
                  <th
                    key={header}
                    className="px-4 py-4 font-medium"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {rankedTokens.map((token) => {
                const stats = getTokenStats(
                  token,
                  timeWindow
                );

                return (
                  <tr
                    key={token.mint}
                    className={`border-b border-slate-800/70 ${
                      selectedMint === token.mint
                        ? "bg-emerald-500/5"
                        : "hover:bg-slate-800/30"
                    }`}
                  >
                    <td className="px-4 py-4">
                      <a
                        href={`https://pump.fun/coin/${token.mint}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-bold text-white hover:text-emerald-400"
                      >
                        {token.symbol ||
                          shortAddress(token.mint)}
                      </a>

                      <p className="mt-1 text-xs text-slate-500">
                        {shortAddress(token.mint)}
                      </p>
                    </td>

                    <td className="px-4 py-4 text-emerald-400">
                      {solText(stats?.buySol)}
                    </td>

                    <td className="px-4 py-4 text-red-400">
                      {solText(stats?.sellSol)}
                    </td>

                    <td
                      className={`px-4 py-4 font-bold ${netColor(
                        stats?.netSol
                      )}`}
                    >
                      {solText(stats?.netSol)}
                    </td>

                    <td className="px-4 py-4">
                      <span className="text-emerald-400">
                        {numberText(stats?.buys, 0)}
                      </span>

                      <span className="text-slate-600">
                        {" / "}
                      </span>

                      <span className="text-red-400">
                        {numberText(stats?.sells, 0)}
                      </span>
                    </td>

                    <td className="px-4 py-4 text-cyan-400">
                      {numberText(
                        stats?.uniqueBuyers,
                        0
                      )}
                    </td>

                    <td className="px-4 py-4 text-purple-400">
                      {numberText(stats?.whaleBuys, 0)}
                    </td>

                    <td className="px-4 py-4 text-red-400">
                      {numberText(stats?.creatorSells, 0)}
                    </td>

                    <td className="px-4 py-4">
                      <button
                        onClick={() =>
                          setSelectedMint(
                            selectedMint === token.mint
                              ? ""
                              : token.mint
                          )
                        }
                        className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-cyan-400 hover:bg-slate-800"
                      >
                        {selectedMint === token.mint
                          ? "Seçimi Kaldır"
                          : "İncele"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {rankedTokens.length === 0 && (
            <p className="p-8 text-center text-sm text-slate-500">
              Token işlem verisi bekleniyor.
            </p>
          )}
        </div>
      </section>

      {/* SELECTED TOKEN */}

      {selectedToken && (
        <section className={`${panelClass} p-5`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-white">
                {selectedToken.symbol} — Cüzdan Analizi
              </h3>

              <p className="mt-1 break-all text-xs text-slate-500">
                {selectedToken.mint}
              </p>
            </div>

            <button
              onClick={() => setSelectedMint("")}
              className="text-xs text-slate-400 hover:text-white"
            >
              Kapat
            </button>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              {
                label: "SOL Girişi",
                value: solText(selectedStats?.buySol),
                color: "text-emerald-400",
              },
              {
                label: "SOL Çıkışı",
                value: solText(selectedStats?.sellSol),
                color: "text-red-400",
              },
              {
                label: "Net SOL",
                value: solText(selectedStats?.netSol),
                color: netColor(selectedStats?.netSol),
              },
              {
                label: "Benzersiz Cüzdan",
                value: numberText(
                  selectedStats?.uniqueWallets,
                  0
                ),
                color: "text-cyan-400",
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-slate-800 bg-[#080c14] p-4"
              >
                <p className="text-xs text-slate-400">
                  {item.label}
                </p>

                <p
                  className={`mt-2 text-xl font-bold ${item.color}`}
                >
                  {item.value}
                </p>
              </div>
            ))}
          </div>

          <p className="mt-4 text-xs text-slate-500">
            Zaman aralığı: {timeWindow}. İşlem listesi
            aşağıda seçili tokena göre filtrelenmiştir.
          </p>
        </section>
      )}

      {/* LIVE TRADE STREAM */}

      <section className={`${panelClass} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-semibold text-white">
              Canlı İşlem Akışı
            </h3>

            <p className="mt-1 text-xs text-slate-500">
              Büyük işlem sınırı:{" "}
              {solText(engine?.whaleThresholdSol)}
            </p>
          </div>

          <div className="relative">
            <Search
              size={17}
              className="absolute left-3 top-3.5 text-slate-500"
            />

            <input
              value={search}
              onChange={(event) =>
                setSearch(event.target.value)
              }
              placeholder="Token, mint veya cüzdan..."
              className={`${inputClass} w-full pl-10 md:w-72`}
            />
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {tradeFilters.map((item) => (
            <button
              key={item.id}
              onClick={() => setFilter(item.id)}
              className={`rounded-lg px-4 py-2 text-xs ${
                filter === item.id
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "bg-slate-800 text-slate-400 hover:text-white"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {selectedMint && (
          <div className="mt-4 flex items-center gap-3 text-xs text-cyan-400">
            <span>
              Token filtresi:{" "}
              {selectedToken?.symbol ||
                shortAddress(selectedMint)}
            </span>

            <button
              onClick={() => setSelectedMint("")}
              className="text-slate-400 underline"
            >
              Temizle
            </button>
          </div>
        )}

        <div className="mt-5 max-h-[650px] overflow-auto">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="sticky top-0 bg-[#111827] text-xs text-slate-400">
              <tr>
                {[
                  "YAŞ",
                  "TOKEN",
                  "İŞLEM",
                  "MİKTAR",
                  "CÜZDAN",
                  "TÜR",
                  "DURUM",
                  "GECİKME",
                  "SOLSCAN",
                ].map((header) => (
                  <th
                    key={header}
                    className="px-4 py-4 font-medium"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {filteredTrades.map((trade) => (
                <tr
                  key={trade.id}
                  className="border-b border-slate-800/70 hover:bg-slate-800/30"
                >
                  <td className="px-4 py-4 text-slate-400">
                    {ageText(trade.timestamp, now)}
                  </td>

                  <td className="px-4 py-4">
                    <a
                      href={`https://pump.fun/coin/${trade.mint}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-bold text-white hover:text-emerald-400"
                    >
                      {trade.symbol ||
                        shortAddress(trade.mint)}
                    </a>
                  </td>

                  <td className="px-4 py-4">
                    <span
                      className={`rounded-md px-2 py-1 text-xs font-bold ${
                        trade.side === "buy"
                          ? "bg-emerald-500/10 text-emerald-400"
                          : "bg-red-500/10 text-red-400"
                      }`}
                    >
                      {trade.side === "buy"
                        ? "ALIM"
                        : "SATIM"}
                    </span>
                  </td>

                  <td className="px-4 py-4 font-semibold text-white">
                    {trade.quoteStatus === "sol"
                      ? solText(trade.solAmount)
                      : trade.quoteStatus === "non_sol"
                        ? "SOL dışı"
                        : "Belirsiz"}
                  </td>

                  <td className="px-4 py-4">
                    <a
                      href={`https://solscan.io/account/${trade.wallet}`}
                      target="_blank"
                      rel="noreferrer"
                      title={trade.wallet}
                      className="font-mono text-xs text-cyan-400"
                    >
                      {shortAddress(trade.wallet)}
                    </a>
                  </td>

                  <td className="px-4 py-4">
                    <div className="flex gap-2">
                      {trade.isWhale === true && (
                        <span className="rounded-md bg-purple-500/10 px-2 py-1 text-xs text-purple-400">
                          BÜYÜK
                        </span>
                      )}

                      {trade.isCreator === true && (
                        <span className="rounded-md bg-orange-500/10 px-2 py-1 text-xs text-orange-400">
                          CREATOR
                        </span>
                      )}

                      {trade.isWhale !== true &&
                        trade.isCreator !== true && (
                          <span className="text-xs text-slate-500">
                            —
                          </span>
                        )}
                    </div>
                  </td>

                  <td className="px-4 py-4">
                    <span
                      className={
                        trade.commitment === "confirmed"
                          ? "text-xs text-emerald-400"
                          : "text-xs text-amber-400"
                      }
                    >
                      {trade.commitment === "confirmed"
                        ? "Confirmed"
                        : "Processed"}
                    </span>
                  </td>

                  <td className="px-4 py-4 text-xs text-slate-400">
                    {delayText(
                      trade.commitment === "confirmed"
                        ? trade.confirmedDelayMs
                        : trade.detectedAt -
                            trade.timestamp
                    )}
                  </td>

                  <td className="px-4 py-4">
                    <a
                      href={`https://solscan.io/tx/${trade.signature}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 text-xs text-blue-400 hover:text-blue-300"
                    >
                      İşlem
                      <ExternalLink size={13} />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {filteredTrades.length === 0 && (
            <div className="p-10 text-center text-sm text-slate-500">
              {loading
                ? "İşlemler yükleniyor..."
                : "Bu filtreye uygun işlem bulunamadı."}
            </div>
          )}
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Son alınan işlem listesinden en fazla 100
          kayıt gösterilir. Tam işlem geçmişi değildir.
        </p>
      </section>

      {/* WHALE WALLETS */}

      <section className={`${panelClass} p-5`}>
        <div className="flex items-center gap-3">
          <Wallet
            size={21}
            className="text-purple-400"
          />

          <div>
            <h3 className="font-semibold text-white">
              Büyük İşlem Yapan Cüzdanlar
            </h3>

            <p className="mt-1 text-xs text-slate-500">
              Son 15 dakika — Confirmed
            </p>
          </div>
        </div>

        <div className="mt-5 max-h-[500px] overflow-auto">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="sticky top-0 bg-[#111827] text-xs text-slate-400">
              <tr>
                {[
                  "CÜZDAN",
                  "TOKEN SAYISI",
                  "SOL ALIM",
                  "SOL SATIM",
                  "NET SOL",
                  "BÜYÜK ALIM",
                  "BÜYÜK SATIM",
                  "SON İŞLEM",
                ].map((header) => (
                  <th
                    key={header}
                    className="px-4 py-4 font-medium"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {(engine?.whaleWallets ?? []).map(
                (wallet) => (
                  <tr
                    key={wallet.wallet}
                    className="border-b border-slate-800/70 hover:bg-slate-800/30"
                  >
                    <td className="px-4 py-4">
                      <a
                        href={`https://solscan.io/account/${wallet.wallet}`}
                        target="_blank"
                        rel="noreferrer"
                        title={wallet.wallet}
                        className="font-mono text-cyan-400"
                      >
                        {shortAddress(wallet.wallet)}
                      </a>
                    </td>

                    <td className="px-4 py-4 text-white">
                      {numberText(
                        wallet.observedTokenCount,
                        0
                      )}
                    </td>

                    <td className="px-4 py-4 text-emerald-400">
                      {solText(wallet.buySol)}
                    </td>

                    <td className="px-4 py-4 text-red-400">
                      {solText(wallet.sellSol)}
                    </td>

                    <td
                      className={`px-4 py-4 font-bold ${netColor(
                        wallet.netSol
                      )}`}
                    >
                      {solText(wallet.netSol)}
                    </td>

                    <td className="px-4 py-4 text-purple-400">
                      {numberText(wallet.whaleBuys, 0)}
                    </td>

                    <td className="px-4 py-4 text-pink-400">
                      {numberText(wallet.whaleSells, 0)}
                    </td>

                    <td className="px-4 py-4 text-slate-400">
                      {ageText(wallet.lastTradeAt, now)}
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>

          {!engine?.whaleWallets?.length && (
            <p className="p-8 text-center text-sm text-slate-500">
              Büyük cüzdan işlemi bekleniyor.
            </p>
          )}
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Büyük işlem yapmak, cüzdanın başarılı veya
          kârlı bir yatırımcı olduğunu kanıtlamaz.
        </p>
      </section>

      {/* PERFORMANCE */}

      <section className={`${panelClass} p-5`}>
        <div className="flex items-center gap-3">
          <Gauge
            size={21}
            className="text-cyan-400"
          />

          <h3 className="font-semibold text-white">
            Motor Performansı
          </h3>
        </div>

        <div className="mt-5 grid gap-4 xl:grid-cols-3">
          {[
            {
              label: "Processed",
              data: engine?.latency?.processed,
            },
            {
              label: "Confirmed",
              data: engine?.latency?.confirmed,
            },
            {
              label: "Ek Onay Süresi",
              data: engine?.latency?.confirmation,
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-slate-800 bg-[#080c14] p-4"
            >
              <div className="flex items-center gap-2">
                <Clock
                  size={16}
                  className="text-cyan-400"
                />

                <h4 className="text-sm font-semibold text-white">
                  {item.label}
                </h4>
              </div>

              <p className="mt-4 text-2xl font-bold text-cyan-400">
                {delayText(item.data?.average)}
              </p>

              <p className="mt-1 text-xs text-slate-500">
                Ortalama gecikme
              </p>

              <div className="mt-5 space-y-3 text-xs">
                {[
                  {
                    label: "P50",
                    value: delayText(item.data?.p50),
                  },
                  {
                    label: "P95",
                    value: delayText(item.data?.p95),
                  },
                  {
                    label: "P99",
                    value: delayText(item.data?.p99),
                  },
                  {
                    label: "Maksimum",
                    value: delayText(item.data?.max),
                  },
                  {
                    label: "Örnek sayısı",
                    value: numberText(
                      item.data?.count,
                      0
                    ),
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex justify-between gap-3"
                  >
                    <span className="text-slate-500">
                      {row.label}
                    </span>

                    <span className="text-slate-200">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Gecikme ölçümleri işlem zaman damgası ve
          yerel bilgisayar saatine dayanır. Saf ağ
          gecikmesi değildir.
        </p>
      </section>

      {/* DATA QUALITY */}

      <section className={`${panelClass} p-5`}>
        <div className="flex items-center gap-3">
          <AlertTriangle
            size={21}
            className="text-amber-400"
          />

          <h3 className="font-semibold text-white">
            Veri Kalitesi ve Motor Sayaçları
          </h3>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 xl:grid-cols-4">
          {[
            {
              label: "Reddedilen Event",
              value: engine?.counters?.invalid,
            },
            {
              label: "Sıfır Quote",
              value:
                engine?.invalidReasons?.zeroQuoteAmount,
            },
            {
              label: "Bağlantı Yenileme",
              value: engine?.counters?.reconnects,
            },
            {
              label: "Kayıt Hatası",
              value: engine?.counters?.saveErrors,
            },
            {
              label: "Kapasite Nedeniyle Silinen",
              value: engine?.counters?.droppedEvents,
            },
            {
              label: "Sonradan Yakalanan",
              value:
                engine?.counters?.recoveredCandidates,
            },
            {
              label: "Eşleşen Onay",
              value:
                engine?.counters?.matchedConfirmations,
            },
            {
              label: "Yeniden Sınıflandırılan",
              value:
                engine?.counters?.reclassifiedEvents,
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-lg border border-slate-800 bg-[#080c14] p-4"
            >
              <p className="text-xs text-slate-500">
                {item.label}
              </p>

              <p className="mt-2 text-xl font-bold text-slate-200">
                {numberText(item.value, 0)}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-4 text-xs leading-6 text-slate-500">
          Sayaçlar motor oturumuna aittir.
          Processed ve confirmed abonelikleri aynı
          event için ayrı kayıtlar üretebilir.
          Sıfır quote nedeniyle reddedilen eventler
          henüz bağımsız olarak doğrulanmamıştır.
        </p>
      </section>
    </div>
  );
}