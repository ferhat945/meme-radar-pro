
"use client";

import { useEffect, useMemo, useState } from "react";

import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  TrendingUp,
  Wallet,
} from "lucide-react";

type Mode = "analysis" | "watchlist";

type Token = {
  mint: string;
  name?: string;
  symbol?: string;
  price?: number | null;
  marketCap?: number | null;
  liquidity?: number | null;
  volume5m?: number | null;
  priceChange5m?: number | null;
  curveProgress?: number | null;
  realSolReserves?: number | null;
  curveStatus?: string;
  opportunityScore?: number | null;
  momentumScore?: number | null;
  dataQualityScore?: number | null;
  dataQualityMaximum?: number;
  opportunityCategory?: string;
  opportunityBlocked?: boolean;
  requiresSecurityReview?: boolean;
  opportunityUpdatedAt?: number;
  detectedAt?: number;
  walletFresh?: boolean;
  curveFresh?: boolean;
  marketFresh?: boolean;
  securityFresh?: boolean;
  positiveSignals?: string[];
  warnings?: string[];
  opportunityBlockReasons?: string[];

  solFlow?: {
    buySol?: number | null;
    sellSol?: number | null;
    netSol?: number | null;
    observedTrades?: number | null;
    knownSolRatio?: number | null;
  };

  buyerGrowth?: {
    uniqueBuyers1m?: number | null;
    uniqueBuyers5m?: number | null;
  };

  tradingPressure?: {
    buyRatio5m?: number | null;
    trades5m?: number | null;
  };

  whaleActivity?: {
    whaleBuys?: number | null;
    whaleSells?: number | null;
    creatorBuys?: number | null;
    creatorSells?: number | null;
  };

  securityAnalysis?: {
    riskScore?: number | null;
    riskLevel?: string;
    creatorPercent?: number | null;
    mintAuthorityActive?: boolean | null;
    freezeAuthorityActive?: boolean | null;
  };
};

type WatchItem = {
  mint: string;
  name: string;
  symbol: string;
  addedAt: number;
  note: string;
};

type ApiData = {
  success: boolean;
  updatedAt: number;
  stale: boolean;
  tokenStats: Record<string, Token>;
  sourceStatus?: {
    walletConfirmedConnected?: boolean;
  };
};

const STORAGE_KEY = "meme-radar-watchlist-v1";
const REFRESH_MS = 5000;
const STALE_MS = 20000;

const PANEL =
  "rounded-xl border border-slate-800 bg-[#0c111c]";

const INPUT =
  "rounded-lg border border-slate-800 bg-[#080c14] px-3 py-2.5 text-sm text-slate-200 outline-none focus:border-emerald-500";

const BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs transition hover:border-emerald-500/40 hover:text-emerald-400";

function validMint(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
  );
}

function isNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  );
}

function number(
  value: unknown,
  digits = 2
): string {
  if (!isNumber(value)) return "—";

  return value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}

function money(value: unknown): string {
  if (!isNumber(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function price(value: unknown): string {
  if (!isNumber(value)) return "—";

  if (value > 0 && value < 0.000001) {
    return `$${value.toExponential(5)}`;
  }

  return `$${number(value, 10)}`;
}

function percent(value: unknown): string {
  return isNumber(value)
    ? `${number(value)}%`
    : "—";
}

function sol(value: unknown): string {
  return isNumber(value)
    ? `${number(value, 4)} SOL`
    : "—";
}

function age(value: unknown, now: number): string {
  if (!isNumber(value)) return "—";

  const seconds = Math.max(
    0,
    Math.floor((now - value) / 1000)
  );

  if (seconds < 60) return `${seconds} sn`;
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} dk`;
  }

  if (seconds < 86400) {
    return `${Math.floor(seconds / 3600)} sa`;
  }

  return `${Math.floor(seconds / 86400)} gün`;
}

function authority(value: unknown): string {
  if (value === true) return "Açık";
  if (value === false) return "Kapalı";

  return "Belirsiz";
}

function signedColor(value: unknown): string {
  if (!isNumber(value)) return "text-slate-500";
  if (value > 0) return "text-emerald-400";
  if (value < 0) return "text-red-400";

  return "text-slate-200";
}

function readWatchlist(): WatchItem[] {
  const raw = localStorage.getItem(STORAGE_KEY);

  if (!raw) return [];

  const parsed: unknown = JSON.parse(raw);

  if (!Array.isArray(parsed)) {
    throw new Error("Takip listesi formatı geçersiz.");
  }

  const unique = new Map<string, WatchItem>();

  for (const item of parsed) {
    if (
      !item ||
      !validMint(item.mint) ||
      typeof item.name !== "string" ||
      typeof item.symbol !== "string" ||
      !isNumber(item.addedAt)
    ) {
      continue;
    }

    unique.set(item.mint, {
      mint: item.mint,
      name: item.name,
      symbol: item.symbol,
      addedAt: item.addedAt,
      note:
        typeof item.note === "string"
          ? item.note
          : "",
    });
  }

  return Array.from(unique.values());
}

function Metric({
  label,
  value,
  color = "text-slate-100",
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-[#080c14] p-3">
      <p className="text-xs text-slate-500">
        {label}
      </p>

      <p
        className={`mt-2 break-words text-sm font-semibold ${color}`}
      >
        {value}
      </p>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`${PANEL} p-4`}>
      <h3 className="mb-4 text-sm font-semibold text-slate-200">
        {title}
      </h3>

      {children}
    </section>
  );
}

function Score({
  label,
  value,
  maximum = 100,
}: {
  label: string;
  value: unknown;
  maximum?: number;
}) {
  const available =
    isNumber(value) &&
    isNumber(maximum) &&
    maximum > 0;

  const width = available
    ? Math.max(
        0,
        Math.min(100, (value / maximum) * 100)
      )
    : 0;

  return (
    <div className="rounded-lg border border-slate-800 bg-[#080c14] p-4">
      <p className="text-xs text-slate-400">
        {label}
      </p>

      <p className="my-3 text-xl font-bold text-cyan-400">
        {available
          ? `${number(value)}/${maximum}`
          : "—"}
      </p>

      <div className="h-2 overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full bg-cyan-500"
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}

function Links({ mint }: { mint: string }) {
  const address = encodeURIComponent(mint);

  const links = [
    {
      label: "Pump.fun",
      url: `https://pump.fun/coin/${address}`,
    },
    {
      label: "DexScreener",
      url: `https://dexscreener.com/solana/${address}`,
    },
    {
      label: "Solscan",
      url: `https://solscan.io/token/${address}`,
    },
    {
      label: "Jupiter",
      url: `https://jup.ag/swap/SOL-${address}`,
    },
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {links.map((link) => (
        <a
          key={link.label}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className={BUTTON}
        >
          {link.label}
          <ExternalLink size={12} />
        </a>
      ))}
    </div>
  );
}

export default function TokenAnalysisDashboard({
  mode = "analysis",
}: {
  mode?: Mode;
}) {
  const [data, setData] = useState<ApiData | null>(
    null
  );

  const [watchlist, setWatchlist] = useState<
    WatchItem[]
  >([]);

  const [storageReady, setStorageReady] =
    useState(false);

  const [storageError, setStorageError] =
    useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedMint, setSelectedMint] =
    useState("");

  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [copyStatus, setCopyStatus] = useState("");
  const [noteDraft, setNoteDraft] = useState("");

  // LOAD PERSISTENT WATCHLIST

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Load persisted watchlist after mounting.
      setWatchlist(readWatchlist());
      setStorageReady(true);
    } catch {
      setStorageError(
        "Takip listesi okunamadı. Mevcut kayıtların üzerine yazılmayacak."
      );
    }

    function syncStorage(event: StorageEvent) {
      if (
        event.key !== STORAGE_KEY &&
        event.key !== null
      ) {
        return;
      }

      try {
        setWatchlist(readWatchlist());
        setStorageReady(true);
        setStorageError("");
      } catch {
        setStorageReady(false);
        setStorageError(
          "Takip listesi senkronizasyon hatası."
        );
      }
    }

    window.addEventListener("storage", syncStorage);

    return () => {
      window.removeEventListener(
        "storage",
        syncStorage
      );
    };
  }, []);

  // CLOCK

  useEffect(() => {
    const timer = setInterval(
      () => setNow(Date.now()),
      1000
    );

    return () => clearInterval(timer);
  }, []);

  // LOCAL API POLLING

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | null = null;

    async function load() {
      if (stopped) return;

      controller = new AbortController();

      const timeout = setTimeout(
        () => controller?.abort(),
        12000
      );

      try {
        const response = await fetch(
          "/api/opportunities",
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const result = await response.json();

        if (
          !response.ok ||
          result.success !== true ||
          !isNumber(result.updatedAt) ||
          !result.tokenStats ||
          typeof result.tokenStats !== "object" ||
          Array.isArray(result.tokenStats)
        ) {
          throw new Error(
            result.message ||
              "Analiz verileri alınamadı."
          );
        }

        if (!stopped) {
          setData(result as ApiData);
          setError("");
          setNow(Date.now());
        }
      } catch (err) {
        if (!stopped) {
          setError(
            err instanceof Error
              ? err.name === "AbortError"
                ? "API zaman aşımı."
                : err.message
              : "API bağlantı hatası."
          );
        }
      } finally {
        clearTimeout(timeout);

        if (!stopped) {
          setLoading(false);
          timer = setTimeout(load, REFRESH_MS);
        }
      }
    }

    void load();

    return () => {
      stopped = true;
      controller?.abort();
      clearTimeout(timer);
    };
  }, [refresh]);

  const stale =
    !data ||
    data.stale ||
    Boolean(error) ||
    now - data.updatedAt > STALE_MS ||
    data.updatedAt > now + 1000;

  const walletConnected =
    data?.sourceStatus?.walletConfirmedConnected ===
    true;

  const allTokens = useMemo(() => {
    return Object.values(
      data?.tokenStats ?? {}
    ).filter(
      (item) => item && validMint(item.mint)
    );
  }, [data]);

  const savedMints = useMemo(
    () =>
      new Set(
        watchlist.map((item) => item.mint)
      ),
    [watchlist]
  );

  const results = useMemo(() => {
    const search = query.trim().toLowerCase();

    const source: Token[] =
      mode === "watchlist"
        ? watchlist.map(
            (item) =>
              data?.tokenStats?.[item.mint] ?? {
                mint: item.mint,
                name: item.name,
                symbol: item.symbol,
              }
          )
        : allTokens;

    return source
      .filter((item) => {
        if (!search) return true;

        return `${item.name ?? ""} ${item.symbol ?? ""} ${item.mint}`
          .toLowerCase()
          .includes(search);
      })
      .sort((a, b) => {
        const first = isNumber(a.opportunityScore)
          ? a.opportunityScore
          : -1;

        const second = isNumber(b.opportunityScore)
          ? b.opportunityScore
          : -1;

        return (
          second - first ||
          a.mint.localeCompare(b.mint)
        );
      });
  }, [
    allTokens,
    data,
    mode,
    query,
    watchlist,
  ]);

  const selectedSaved = watchlist.find(
    (item) => item.mint === selectedMint
  );

  const selected =
    data?.tokenStats?.[selectedMint] ??
    (selectedSaved
      ? {
          mint: selectedSaved.mint,
          name: selectedSaved.name,
          symbol: selectedSaved.symbol,
        }
      : null);

  const token: Token | null = selected;

  const available =
    Boolean(selectedMint) &&
    Boolean(data?.tokenStats?.[selectedMint]);

  function saveWatchlist(next: WatchItem[]) {
    if (!storageReady) return false;

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(next)
      );

      setWatchlist(next);
      setStorageError("");

      return true;
    } catch {
      setStorageError(
        "Takip listesi kaydedilemedi."
      );

      return false;
    }
  }

  function toggleWatch(item: Token) {
    if (!storageReady) return;

    try {
      const current = readWatchlist();

      const exists = current.some(
        (entry) => entry.mint === item.mint
      );

      const next = exists
        ? current.filter(
            (entry) => entry.mint !== item.mint
          )
        : [
            ...current,
            {
              mint: item.mint,
              name: item.name ?? "Bilinmiyor",
              symbol: item.symbol ?? "?",
              addedAt: Date.now(),
              note: "",
            },
          ];

      saveWatchlist(next);
    } catch {
      setStorageError(
        "Mevcut takip listesi okunamadı."
      );
    }
  }

  function selectToken(item: Token) {
    setSelectedMint(item.mint);
    setCopyStatus("");

    setNoteDraft(
      watchlist.find(
        (entry) => entry.mint === item.mint
      )?.note ?? ""
    );
  }

  function saveNote() {
    if (!selectedMint || !storageReady) return;

    try {
      const current = readWatchlist();

      saveWatchlist(
        current.map((item) =>
          item.mint === selectedMint
            ? {
                ...item,
                note: noteDraft.slice(0, 2000),
              }
            : item
        )
      );
    } catch {
      setStorageError("Not kaydedilemedi.");
    }
  }

  async function copyAddress() {
    if (!token) return;

    try {
      await navigator.clipboard.writeText(
        token.mint
      );

      setCopyStatus("Kopyalandı");
    } catch {
      setCopyStatus("Kopyalanamadı");
    }
  }

  const categoryLabels: Record<string, string> = {
    qualified: "Uygun araştırma adayı",
    early: "Erken araştırma adayı",
    watching: "İzleniyor",
    blocked: "Engellendi",
  };

  return (
    <div
      translate="no"
      className="space-y-5 text-slate-200"
    >
      {/* HEADER */}

      <div className={`${PANEL} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {mode === "watchlist" ? (
              <Star
                size={26}
                className="text-amber-400"
              />
            ) : (
              <TrendingUp
                size={26}
                className="text-cyan-400"
              />
            )}

            <div>
              <h2 className="text-xl font-bold text-white">
                {mode === "watchlist"
                  ? "Takip Listem"
                  : "Token Analiz Merkezi"}
              </h2>

              <p className="mt-1 text-xs text-slate-500">
                MEME RADAR PRO V1.2.0
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`text-xs ${
                stale || !walletConnected
                  ? "text-amber-400"
                  : "text-emerald-400"
              }`}
            >
              {loading
                ? "Yükleniyor"
                : stale
                  ? "Eski veya eksik veri"
                  : !walletConnected
                    ? "Cüzdan bağlantısı kapalı"
                    : "Veri akışı aktif"}
            </span>

            <button
              className={BUTTON}
              onClick={() =>
                setRefresh((value) => value + 1)
              }
            >
              <RefreshCw size={14} />
              Yenile
            </button>
          </div>
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Son analiz: {age(data?.updatedAt, now)}
          {" • "}
          Panel RPC isteği: 0
        </p>
      </div>

      {/* WARNINGS */}

      {(stale || !walletConnected) && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs text-amber-300">
          <AlertTriangle
            size={17}
            className="shrink-0"
          />

          <div>
            <p>
              Canlı veri doğrulanamıyor. Mevcut
              kayıtlar araştırma amaçlı gösteriliyor.
            </p>

            {error && (
              <p className="mt-2">{error}</p>
            )}
          </div>
        </div>
      )}

      {storageError && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300">
          {storageError}
        </div>
      )}

      {/* SUMMARY */}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric
          label="Analiz edilen token"
          value={number(allTokens.length, 0)}
        />

        <Metric
          label="Takip edilen token"
          value={
            storageReady
              ? number(watchlist.length, 0)
              : "—"
          }
          color="text-amber-400"
        />

        <Metric
          label="Güncel cüzdan kaydı"
          value={
            stale || !walletConnected
              ? "—"
              : number(
                  allTokens.filter(
                    (item) => item.walletFresh
                  ).length,
                  0
                )
          }
        />

        <Metric
          label="Güvenlik engeli"
          value={number(
            allTokens.filter(
              (item) => item.opportunityBlocked
            ).length,
            0
          )}
          color="text-red-400"
        />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
        {/* TOKEN SELECTOR */}

        <section className={`${PANEL} overflow-hidden`}>
          <div className="border-b border-slate-800 p-4">
            <div className="relative">
              <Search
                size={16}
                className="absolute left-3 top-3 text-slate-500"
              />

              <input
                className={`${INPUT} w-full pl-9`}
                placeholder="Token veya contract ara"
                value={query}
                onChange={(event) =>
                  setQuery(event.target.value)
                }
              />
            </div>

            <p className="mt-3 text-xs text-slate-500">
              {results.length} token
            </p>
          </div>

          <div className="max-h-[750px] overflow-y-auto">
            {results.map((item) => (
              <div
                key={item.mint}
                className={`flex items-center gap-2 border-b border-slate-800/60 p-3 ${
                  selectedMint === item.mint
                    ? "bg-cyan-500/5"
                    : "hover:bg-slate-800/30"
                }`}
              >
                <button
                  onClick={() => selectToken(item)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs font-bold text-cyan-400">
                    {(item.symbol ?? "?")
                      .slice(0, 2)
                      .toUpperCase()}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">
                      {item.symbol ?? "?"}
                    </p>

                    <p className="truncate text-xs text-slate-500">
                      {item.name ?? "Bilinmiyor"}
                    </p>

                    <p className="mt-1 font-mono text-[10px] text-slate-600">
                      {item.mint.slice(0, 7)}
                      ...
                      {item.mint.slice(-5)}
                    </p>
                  </div>

                  <span className="text-xs text-cyan-400">
                    {number(
                      item.opportunityScore,
                      1
                    )}
                  </span>
                </button>

                <button
                  disabled={!storageReady}
                  onClick={() => toggleWatch(item)}
                  aria-label={
                    savedMints.has(item.mint)
                      ? "Takipten çıkar"
                      : "Takip listesine ekle"
                  }
                  className="shrink-0 p-1 disabled:opacity-30"
                >
                  <Star
                    size={17}
                    className={
                      savedMints.has(item.mint)
                        ? "fill-amber-400 text-amber-400"
                        : "text-slate-600 hover:text-amber-400"
                    }
                  />
                </button>
              </div>
            ))}

            {results.length === 0 && (
              <div className="p-8 text-center text-xs text-slate-500">
                {loading
                  ? "Veriler yükleniyor..."
                  : mode === "watchlist"
                    ? "Takip listenizde eşleşen token yok."
                    : "Eşleşen token bulunamadı."}
              </div>
            )}
          </div>
        </section>

        {/* TOKEN DETAIL */}

        {!token ? (
          <div className={`${PANEL} p-16 text-center`}>
            <Search
              size={40}
              className="mx-auto mb-4 text-slate-600"
            />

            <p className="text-sm text-slate-400">
              İncelemek istediğin tokeni seç.
            </p>
          </div>
        ) : (
          <div className="min-w-0 space-y-4">
            <Section title="Token kimliği">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="break-all text-2xl font-bold text-white">
                    {token.symbol ?? "?"}
                  </h2>

                  <p className="mt-1 break-all text-sm text-slate-400">
                    {token.name ?? "Bilinmiyor"}
                  </p>

                  <p className="mt-2 text-xs text-cyan-400">
                    {categoryLabels[
                      token.opportunityCategory ?? ""
                    ] ?? "Analiz belirsiz"}
                  </p>
                </div>

                <button
                  disabled={!storageReady}
                  onClick={() => toggleWatch(token)}
                  className={`${BUTTON} disabled:opacity-30`}
                >
                  <Star
                    size={15}
                    className={
                      savedMints.has(token.mint)
                        ? "fill-amber-400 text-amber-400"
                        : ""
                    }
                  />

                  {savedMints.has(token.mint)
                    ? "Takipten çıkar"
                    : "Takibe al"}
                </button>
              </div>

              <button
                onClick={copyAddress}
                className="my-4 flex max-w-full items-center gap-2 text-xs text-slate-400 hover:text-white"
              >
                <span className="break-all text-left">
                  {token.mint}
                </span>

                {copyStatus === "Kopyalandı" ? (
                  <Check
                    size={14}
                    className="shrink-0 text-emerald-400"
                  />
                ) : (
                  <Copy
                    size={14}
                    className="shrink-0"
                  />
                )}
              </button>

              {copyStatus && (
                <p className="mb-3 text-xs text-slate-500">
                  {copyStatus}
                </p>
              )}

              <Links mint={token.mint} />

              {!available && (
                <p className="mt-4 text-xs text-amber-400">
                  Token güncel radar kapsamı dışında.
                  Takip kaydı korunuyor ancak canlı
                  analiz verisi mevcut değil.
                </p>
              )}
            </Section>

            {/* SCORES */}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <Score
                label="Fırsat puanı"
                value={token.opportunityScore}
              />

              <Score
                label="Momentum"
                value={token.momentumScore}
              />

              <Score
                label="Veri kalitesi"
                value={token.dataQualityScore}
                maximum={
                  token.dataQualityMaximum ?? 70
                }
              />
            </div>

            {/* MARKET */}

            <Section title="Piyasa analizi">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Metric
                  label="Fiyat"
                  value={price(token.price)}
                />

                <Metric
                  label="Market Cap"
                  value={money(token.marketCap)}
                />

                <Metric
                  label="Likidite"
                  value={money(token.liquidity)}
                />

                <Metric
                  label="Hacim — 5 dk"
                  value={money(token.volume5m)}
                />

                <Metric
                  label="Değişim — 5 dk"
                  value={percent(
                    token.priceChange5m
                  )}
                  color={signedColor(
                    token.priceChange5m
                  )}
                />

                <Metric
                  label="Tespit yaşı"
                  value={age(token.detectedAt, now)}
                />

                <Metric
                  label="Market verisi"
                  value={
                    !stale && token.marketFresh
                      ? "Güncel"
                      : "Eski veya eksik"
                  }
                />

                <Metric
                  label="Son fırsat analizi"
                  value={age(
                    token.opportunityUpdatedAt,
                    now
                  )}
                />
              </div>
            </Section>

            {/* CURVE */}

            <Section title="Bonding Curve">
              <Score
                label="Curve ilerlemesi"
                value={token.curveProgress}
              />

              <div className="mt-3 grid grid-cols-2 gap-3">
                <Metric
                  label="Gerçek SOL rezervi"
                  value={sol(
                    token.realSolReserves
                  )}
                />

                <Metric
                  label="Curve durumu"
                  value={
                    token.curveStatus === "active"
                      ? "Aktif"
                      : token.curveStatus ===
                          "completed"
                        ? "Tamamlandı"
                        : "Belirsiz"
                  }
                />

                <Metric
                  label="Veri güncelliği"
                  value={
                    !stale && token.curveFresh
                      ? "Güncel"
                      : "Eski veya eksik"
                  }
                />
              </div>
            </Section>

            {/* SOL FLOW */}

            <Section title="Cüzdan hareketleri — Son 5 dakika">
              <div className="mb-3 flex items-center gap-2 text-xs text-slate-500">
                <Wallet size={15} />

                Gözlemlenen işlem kapsamı
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Metric
                  label="SOL alım"
                  value={sol(
                    token.solFlow?.buySol
                  )}
                  color="text-emerald-400"
                />

                <Metric
                  label="SOL satış"
                  value={sol(
                    token.solFlow?.sellSol
                  )}
                  color="text-red-400"
                />

                <Metric
                  label="Net SOL"
                  value={sol(
                    token.solFlow?.netSol
                  )}
                  color={signedColor(
                    token.solFlow?.netSol
                  )}
                />

                <Metric
                  label="Benzersiz alıcı"
                  value={number(
                    token.buyerGrowth
                      ?.uniqueBuyers5m,
                    0
                  )}
                />

                <Metric
                  label="Alım oranı"
                  value={percent(
                    token.tradingPressure
                      ?.buyRatio5m
                  )}
                />

                <Metric
                  label="Gözlemlenen işlem"
                  value={number(
                    token.solFlow?.observedTrades,
                    0
                  )}
                />

                <Metric
                  label="Balina alımı"
                  value={number(
                    token.whaleActivity?.whaleBuys,
                    0
                  )}
                />

                <Metric
                  label="Balina satışı"
                  value={number(
                    token.whaleActivity?.whaleSells,
                    0
                  )}
                />

                <Metric
                  label="Kurucu alımı"
                  value={number(
                    token.whaleActivity
                      ?.creatorBuys,
                    0
                  )}
                />

                <Metric
                  label="Kurucu satışı"
                  value={number(
                    token.whaleActivity
                      ?.creatorSells,
                    0
                  )}
                  color={
                    isNumber(
                      token.whaleActivity
                        ?.creatorSells
                    ) &&
                    token.whaleActivity
                      .creatorSells > 0
                      ? "text-red-400"
                      : "text-slate-200"
                  }
                />
              </div>

              <p className="mt-3 text-xs text-amber-400">
                İşlem kapsamı kısmidir. Tüm
                blockchain hareketlerini içermez.
              </p>
            </Section>

            {/* SECURITY */}

            <Section title="Güvenlik analizi">
              <div className="mb-4 flex items-center gap-2 text-xs text-slate-400">
                <ShieldCheck size={16} />

                Geçici risk değerlendirmesi
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Metric
                  label="Risk puanı"
                  value={number(
                    token.securityAnalysis
                      ?.riskScore
                  )}
                />

                <Metric
                  label="Risk seviyesi"
                  value={
                    token.securityAnalysis
                      ?.riskLevel ?? "Belirsiz"
                  }
                />

                <Metric
                  label="Kurucu payı"
                  value={percent(
                    token.securityAnalysis
                      ?.creatorPercent
                  )}
                />

                <Metric
                  label="Mint Authority"
                  value={authority(
                    token.securityAnalysis
                      ?.mintAuthorityActive
                  )}
                />

                <Metric
                  label="Freeze Authority"
                  value={authority(
                    token.securityAnalysis
                      ?.freezeAuthorityActive
                  )}
                />

                <Metric
                  label="Güvenlik verisi"
                  value={
                    !stale && token.securityFresh
                      ? "Güncel"
                      : "Eski veya eksik"
                  }
                />

                <Metric
                  label="İnceleme önceliği"
                  value={
                    token.requiresSecurityReview ===
                    true
                      ? "İnceleme bekliyor"
                      : token.requiresSecurityReview ===
                          false
                        ? "Öncelik yok"
                        : "Belirsiz"
                  }
                />
              </div>

              <p className="mt-3 text-xs text-amber-400">
                Düşük risk puanı güvenlik veya
                satılabilirlik garantisi değildir.
              </p>
            </Section>

            {/* SIGNALS */}

            <Section title="Pozitif sinyaller">
              <div className="space-y-3">
                {(token.positiveSignals ?? []).map(
                  (signal, index) => (
                    <div
                      key={`${index}-${signal}`}
                      className="flex items-start gap-2 text-xs text-emerald-400"
                    >
                      <Activity
                        size={15}
                        className="shrink-0"
                      />

                      {signal}
                    </div>
                  )
                )}

                {!token.positiveSignals?.length && (
                  <p className="text-xs text-slate-500">
                    Pozitif sinyal kaydı yok.
                  </p>
                )}
              </div>
            </Section>

            <Section title="Riskler ve veri uyarıları">
              <div className="space-y-3">
                {[
                  ...(token.opportunityBlockReasons ??
                    []),
                  ...(token.warnings ?? []),
                ].map((warning, index) => (
                  <div
                    key={`${index}-${warning}`}
                    className="flex items-start gap-2 text-xs text-amber-400"
                  >
                    <AlertTriangle
                      size={15}
                      className="shrink-0"
                    />

                    {warning}
                  </div>
                ))}

                {!token.warnings?.length &&
                  !token.opportunityBlockReasons
                    ?.length && (
                    <p className="text-xs text-slate-500">
                      Uyarı kaydı yok. Bu durum
                      risksiz olduğu anlamına gelmez.
                    </p>
                  )}
              </div>
            </Section>

            {/* PERSONAL NOTES */}

            {selectedSaved && (
              <Section title="Kişisel araştırma notlarım">
                <p className="mb-3 text-xs text-slate-500">
                  Takibe alınma:{" "}
                  {new Date(
                    selectedSaved.addedAt
                  ).toLocaleString("tr-TR")}
                </p>

                <textarea
                  className={`${INPUT} min-h-28 w-full resize-y`}
                  value={noteDraft}
                  maxLength={2000}
                  placeholder="Bu tokeni neden takip ediyorum?"
                  onChange={(event) =>
                    setNoteDraft(event.target.value)
                  }
                />

                <div className="mt-3 flex items-center justify-between">
                  <span className="text-xs text-slate-500">
                    {noteDraft.length}/2000
                  </span>

                  <button
                    className={BUTTON}
                    disabled={!storageReady}
                    onClick={saveNote}
                  >
                    Notu kaydet
                  </button>
                </div>
              </Section>
            )}
          </div>
        )}
      </div>

      <p className="border-t border-slate-800 pt-4 text-xs text-slate-600">
        Araştırma amaçlı analiz. Puanlama modeli
        geçmiş performans testinden geçmemiştir.
      </p>
    </div>
  );
}
