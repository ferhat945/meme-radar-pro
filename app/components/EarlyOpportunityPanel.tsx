
"use client";

import { useEffect, useState, useRef } from "react";

type Quote = {
  observedAt?: number;
  impactPercent?: number;
  latencyMs?: number;
};

type Opportunity = {
  id: string;
  mint: string;
  symbol?: string;
  name?: string;
  detectedAt: number;
  lastSignalAt?: number;
  initialStage?: string;
  latestStage?: string;
  initialScore?: number;
  initialNetSol?: number;
  initialBuyers?: number;
  initialReserve?: number;
  initialWarnings?: string[];
  entryPriceUsd?: number | null;
  latestPriceUsd?: number | null;
  latestPriceAt?: number | null;
  returnPercent?: number | null;
  maxReturnPercent?: number | null;
  minReturnPercent?: number | null;
  quoteStatus?: string;
  quoteReason?: string | null;
  quoteDelayMs?: number;
  roundTripReturnPercent?: number | null;
  paperReturnPercent?: number | null;
  paperPnlSol?: number | null;
  paperMaxReturnPercent?: number | null;
  paperLastExitQuoteAt?: number;
  sellRouteVerified?: boolean;
  exitQuoteError?: string | null;
  buyQuote?: Quote;
  initialSellQuote?: Quote;
  latestSellQuote?: Quote;
  status?: string;
};

type Payload = {
  available: boolean;
  version?: string;
  updatedAt?: number;
  totalDetected?: number;
  measuredCount?: number;
  completedCount?: number;
  quoteDiagnostics?: {
    accepted?: number;
    rejected?: number;
    failed?: number;
    expired?: number;
    requests?: number;
    errors?: number;
    rateLimits?: number;
  };
  records: Opportunity[];
};

function numeric(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isFinite(value);
}

function numberText(value: unknown, digits = 2) {
  return numeric(value)
    ? value.toFixed(digits)
    : "—";
}

function priceText(value: unknown) {
  return numeric(value) && value > 0
    ? "$" + value.toPrecision(7)
    : "—";
}

function percentText(value: unknown) {
  if (!numeric(value)) return "—";

  return (value > 0 ? "+" : "") +
    value.toFixed(2) + "%";
}

function signedColor(value: unknown) {
  if (!numeric(value)) return "text-slate-500";

  return value > 0
    ? "text-emerald-400"
    : value < 0
      ? "text-red-400"
      : "text-slate-300";
}

function ageText(timestamp: unknown, now: number) {
  if (!numeric(timestamp) || !now) return "—";

  const seconds = Math.max(
    0,
    Math.floor((now - timestamp) / 1000)
  );

  if (seconds < 60) return seconds + " sn";

  if (seconds < 3600) {
    return Math.floor(seconds / 60) + " dk";
  }

  return Math.floor(seconds / 3600) + " sa";
}

function quoteLabel(status?: string) {
  switch (status) {
    case "accepted":
      return "Teklif kontrolü geçti";
    case "rejected":
      return "Reddedildi";
    case "checking":
      return "Kontrol ediliyor";
    case "failed":
      return "Teklif alınamadı";
    case "expired":
      return "Süre doldu";
    default:
      return "Bekleniyor";
  }
}

function warningLabel(value: string) {
  const labels: Record<string, string> = {
    LOW_REAL_SOL_RESERVE: "Düşük SOL rezervi",
    BUYER_CONCENTRATION: "Alıcı yoğunlaşması",
    CREATOR_SELLING: "Kurucu satışı",
    SELL_PRESSURE: "Satış baskısı",
    ALREADY_PUMPED: "Yükseliş gerçekleşmiş",
    COVERAGE_GAP: "Veri boşluğu",
    PRICE_HISTORY_INCOMPLETE: "Fiyat geçmişi eksik",
    JUPITER_PRICE_UNAVAILABLE: "Jupiter fiyatı yok"
  };

  return labels[value] ?? value;
}

function Stat({
  label,
  value
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="text-xs text-slate-400">
        {label}
      </div>
      <div className="mt-1 text-xl font-bold text-white">
        {value}
      </div>
    </div>
  );
}

function TokenDetailModal({
  token,
  now,
  stale,
  onClose
}: {
  token: Opportunity;
  now: number;
  stale: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) dialog.close();

      if (copyTimer.current) {
        clearTimeout(copyTimer.current);
      }
    };
  }, []);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(token.mint);

      setCopied(true);
      setCopyError(false);

      if (copyTimer.current) {
        clearTimeout(copyTimer.current);
      }

      copyTimer.current = setTimeout(
        () => setCopied(false),
        2000
      );

    } catch {
      setCopyError(true);
    }
  }

  const priceFresh =
    !stale &&
    numeric(token.latestPriceAt) &&
    now - token.latestPriceAt >= 0 &&
    now - token.latestPriceAt <= 5000;

  const exitFresh =
    !stale &&
    token.sellRouteVerified === true &&
    !token.exitQuoteError &&
    numeric(token.paperLastExitQuoteAt) &&
    now - token.paperLastExitQuoteAt >= 0 &&
    now - token.paperLastExitQuoteAt <= 8000;

  const signalActive =
    !stale &&
    numeric(token.lastSignalAt) &&
    now - token.lastSignalAt >= 0 &&
    now - token.lastSignalAt <= 3000;

  const validMint =
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(
      token.mint
    );

  const details = [
    {
      label: "Fırsat puanı",
      value: numberText(token.initialScore, 0) + " / 100"
    },
    {
      label: "İlk tespit",
      value: ageText(token.detectedAt, now) + " önce"
    },
    {
      label: "Net SOL girişi (ilk)",
      value: numberText(token.initialNetSol, 4) + " SOL"
    },
    {
      label: "Farklı alıcı (ilk)",
      value: numberText(token.initialBuyers, 0)
    },
    {
      label: "Gerçek rezerv (ilk)",
      value: numberText(token.initialReserve, 3) + " SOL"
    },
    {
      label: "İlk Jupiter fiyatı",
      value: priceText(token.entryPriceUsd)
    },
    {
      label: priceFresh
        ? "Güncel Jupiter fiyatı"
        : "Son fiyat (eski / yok)",
      value: priceText(token.latestPriceUsd)
    },
    {
      label: "Fiyat değişimi",
      value: percentText(token.returnPercent),
      color: priceFresh
        ? signedColor(token.returnPercent)
        : "text-slate-500"
    },
    {
      label: "Gözlemlenen zirve",
      value: percentText(token.maxReturnPercent),
      color: signedColor(token.maxReturnPercent)
    },
    {
      label: "Gözlemlenen dip",
      value: percentText(token.minReturnPercent),
      color: signedColor(token.minReturnPercent)
    },
    {
      label: "İlk al-sat getirisi",
      value: percentText(token.roundTripReturnPercent),
      color: signedColor(token.roundTripReturnPercent)
    },
    {
      label: exitFresh
        ? "Tahmini net getiri"
        : "Son net getiri (eski / yok)",
      value: percentText(token.paperReturnPercent),
      color: exitFresh
        ? signedColor(token.paperReturnPercent)
        : "text-slate-500"
    },
    {
      label: "Alım fiyat etkisi",
      value: percentText(token.buyQuote?.impactPercent)
    },
    {
      label: "İlk satış fiyat etkisi",
      value: percentText(token.initialSellQuote?.impactPercent)
    },
    {
      label: "Teklif kontrol süresi",
      value: numeric(token.quoteDelayMs)
        ? numberText(token.quoteDelayMs, 0) + " ms"
        : "—"
    },
    {
      label: "Son satış teklifi",
      value: ageText(token.paperLastExitQuoteAt, now)
    }
  ];

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 m-auto max-h-[90vh] w-[95vw] max-w-3xl overflow-y-auto rounded-2xl border border-cyan-800 bg-slate-900 p-0 text-slate-200 shadow-2xl backdrop:bg-black/75"
    >
      <div className="p-5">

        <div className="flex items-start justify-between gap-4">

          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
              Erken Fırsat Analizi
            </div>

            <h2 className="mt-2 text-3xl font-bold text-white">
              {token.symbol || "Bilinmiyor"}
            </h2>

            <p className="mt-1 text-sm text-slate-400">
              {token.name}
            </p>

            <div className="mt-2 text-sm text-cyan-400">
              {signalActive
                ? token.latestStage === "STRENGTHENING"
                  ? "Güçlenen fırsat"
                  : "Aktif erken hareket"
                : "Geçmiş sinyal"}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Pencereyi kapat"
            className="rounded-lg border border-slate-700 px-4 py-2 text-xl hover:bg-slate-800"
          >
            ×
          </button>
        </div>

        <div className="mt-5 rounded-xl border border-cyan-800/60 bg-slate-950 p-4">

          <div className="mb-2 text-xs font-semibold text-cyan-400">
            TOKEN KONTRAT ADRESİ
          </div>

          <input
            readOnly
            value={token.mint}
            onFocus={(event) => event.target.select()}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 font-mono text-sm text-white outline-none"
          />

          <div className="mt-3 flex flex-wrap gap-2">

            <button
              type="button"
              onClick={copyAddress}
              className={
                "flex-1 rounded-lg px-4 py-3 text-sm font-bold text-white " +
                (copied
                  ? "bg-emerald-700"
                  : "bg-cyan-700 hover:bg-cyan-600")
              }
            >
              {copied
                ? "✓ Adres kopyalandı"
                : "Kontrat adresini kopyala"}
            </button>

            {validMint && (
              <a
                href={"https://jup.ag/swap/SOL-" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 rounded-lg bg-violet-700 px-4 py-3 text-center text-sm font-bold text-white hover:bg-violet-600"
              >
                Jupiter'de Aç ↗
              </a>
            )}

          </div>

          {copyError && (
            <p className="mt-2 text-xs text-amber-400">
              Otomatik kopyalama başarısız.
              Adres alanına tıklayıp Ctrl+C kullanabilirsin.
            </p>
          )}

        </div>

        <div className="mt-4 flex flex-wrap gap-2">

          {validMint && (
            <>
              <a
                href={"https://dexscreener.com/solana/" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs hover:bg-slate-800"
              >
                DexScreener ↗
              </a>

              <a
                href={"https://solscan.io/token/" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs hover:bg-slate-800"
              >
                Solscan ↗
              </a>

              <a
                href={"https://pump.fun/coin/" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs hover:bg-slate-800"
              >
                Pump.fun ↗
              </a>
            </>
          )}

        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">

          {details.map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-3"
            >
              <div className="text-[11px] text-slate-400">
                {item.label}
              </div>

              <div className={
                "mt-2 break-all text-base font-bold " +
                (item.color || "text-white")
              }>
                {item.value}
              </div>
            </div>
          ))}

        </div>

        <div className="mt-4 rounded-xl border border-slate-700 bg-slate-950/60 p-4">

          <div className="text-sm font-semibold text-white">
            Jupiter teklif durumu
          </div>

          <div className="mt-2 text-sm text-cyan-400">
            {quoteLabel(token.quoteStatus)}
          </div>

          {token.quoteReason && (
            <div className="mt-2 text-xs text-amber-400">
              {token.quoteReason}
            </div>
          )}

          <div className="mt-2 text-xs text-slate-400">
            {exitFresh
              ? "Güncel satış teklifi mevcut."
              : "Güncel satış teklifi doğrulanmadı."}
          </div>

          {token.exitQuoteError && (
            <div className="mt-2 text-xs text-amber-400">
              {token.exitQuoteError}
            </div>
          )}

        </div>

        <div className="mt-4 rounded-xl border border-amber-900/60 bg-amber-950/20 p-4">

          <div className="text-sm font-semibold text-amber-400">
            İlk tespit anındaki risk uyarıları
          </div>

          {(token.initialWarnings ?? []).length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {(token.initialWarnings ?? []).map(
                (warning, index) => (
                  <span
                    key={warning + index}
                    className="rounded-lg border border-amber-800/50 px-3 py-2 text-xs text-amber-300"
                  >
                    {warningLabel(warning)}
                  </span>
                )
              )}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-400">
              İlk tespitte kayıtlı uyarı yok.
              Bu, risksiz olduğu anlamına gelmez.
            </p>
          )}

        </div>

        <div className="mt-4 text-[11px] leading-relaxed text-slate-500">
          {stale && (
            <p className="mb-2 text-amber-400">
              Dikkat: Motor verisi güncel değil.
            </p>
          )}

          Fiyatlar Jupiter referans fiyatlarıdır.
          Net getiri 0,5 SOL tutarındaki teklif testine
          ve tahmini işlem ücretine dayanır.
          Gerçekleşmiş işlem veya satış garantisi değildir.
        </div>

      </div>
    </dialog>
  );
}

export default function EarlyOpportunityPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState("recent");
  const [expanded, setExpanded] = useState(true);

  const [selectedToken, setSelectedToken] =
    useState<Opportunity | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();

    async function refresh() {
      try {
        const response = await fetch(
          "/api/early-opportunities",
          {
            cache: "no-store",
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error("API unavailable");
        }

        const next: Payload = await response.json();

        if (!next.available) {
          throw new Error("Data unavailable");
        }

        if (active) {
          setData(next);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      } finally {
        if (active) {
          setNow(Date.now());
          timer = setTimeout(refresh, 1000);
        }
      }
    }

    void refresh();

    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const stale =
    error ||
    !data ||
    !numeric(data.updatedAt) ||
    now - data.updatedAt > 5000 ||
    data.updatedAt > now + 1000;

  const records = data?.records ?? [];

  const detailToken = selectedToken
    ? records.find(
        (record) => record.id === selectedToken.id
      ) ?? selectedToken
    : null;

  const detailStale =
    stale ||
    (
      selectedToken !== null &&
      !records.some(
        (record) => record.id === selectedToken.id
      )
    );

  const recent = records.filter(
    (r) =>
      now >= r.detectedAt &&
      now - r.detectedAt <= 60000
  );

  const visible = (
    filter === "recent"
      ? recent
      : filter === "accepted"
        ? records.filter(
            (r) => r.quoteStatus === "accepted"
          )
        : records
  ).slice(0, 30);

  return (
    <section className="mb-6 rounded-2xl border border-cyan-800/60 bg-slate-900 p-4 text-slate-200">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-cyan-400">
            ⚡ Erken Fırsatlar
          </h2>

          <p className="mt-1 text-xs text-slate-400">
            Jupiter fiyatları · 0,5 SOL teklif testi · Manuel işlem
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className={
            stale
              ? "text-xs text-amber-400"
              : "text-xs text-emerald-400"
          }>
            {stale ? "● Veri bekleniyor / eski" : "● Veri güncel"}
          </span>

          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="rounded-lg border border-slate-700 px-3 py-2 text-xs"
          >
            {expanded ? "Gizle" : "Göster"}
          </button>
        </div>
      </div>

      {expanded && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-5">
            <Stat
              label="Son 60 sn"
              value={recent.length}
            />

            <Stat
              label="Kayıtlı fırsat"
              value={data?.totalDetected ?? "—"}
            />

            <Stat
              label="Teklif kontrolü geçen"
              value={data?.quoteDiagnostics?.accepted ?? "—"}
            />

            <Stat
              label="Süresi dolan"
              value={data?.quoteDiagnostics?.expired ?? "—"}
            />

            <Stat
              label="Tamamlanan takip"
              value={data?.completedCount ?? "—"}
            />
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {[
              ["recent", "Son 60 saniye"],
              ["accepted", "Teklif kontrolü geçenler"],
              ["all", "Fırsat geçmişi"]
            ].map(([key, label]) => (
              <button
                type="button"
                key={key}
                onClick={() => setFilter(key)}
                className={
                  "rounded-lg px-3 py-2 text-xs " +
                  (filter === key
                    ? "bg-cyan-700 text-white"
                    : "bg-slate-800 text-slate-300")
                }
              >
                {label}
              </button>
            ))}
          </div>

          {stale && (
            <div className="mt-3 rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-xs text-amber-300">
              Veri güncel değil. Gösterilen eski kayıtları canlı işlem teklifi olarak kullanma.
            </div>
          )}

          {visible.length === 0 && (
            <div className="py-10 text-center text-sm text-slate-400">
              {stale
                ? "Erken fırsat motorundan veri bekleniyor."
                : "Bu filtreye uygun fırsat bulunmuyor."}
            </div>
          )}

          {visible.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[1450px] text-left text-xs">
                <thead className="border-b border-slate-700 text-slate-400">
                  <tr>
                    {[
                      "Coin",
                      "Durum",
                      "Puan",
                      "Tespit",
                      "Net SOL (ilk)",
                      "Alıcı (ilk)",
                      "Rezerv (ilk)",
                      "İlk fiyat",
                      "Son Jupiter fiyatı",
                      "Fiyat getirisi",
                      "İlk al-sat",
                      "Tahmini net getiri",
                      "Jupiter"
                    ].map((label) => (
                      <th key={label} className="p-3 font-medium">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {visible.map((r) => {
                    const signalActive =
                      !stale &&
                      numeric(r.lastSignalAt) &&
                      now - r.lastSignalAt <= 3000;

                    const priceFresh =
                      !stale &&
                      numeric(r.latestPriceAt) &&
                      now - r.latestPriceAt <= 5000;

                    const exitFresh =
                      !stale &&
                      r.sellRouteVerified === true &&
                      !r.exitQuoteError &&
                      numeric(r.paperLastExitQuoteAt) &&
                      now - r.paperLastExitQuoteAt <= 8000;

                    const validMint =
                      /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(
                        r.mint
                      );

                    return (
                      <tr
                        key={r.id}
                        className="border-b border-slate-800 hover:bg-slate-800/50"
                      >
                        <td className="p-3">
                          <button
                            type="button"
                            onClick={() => setSelectedToken(r)}
                            className="text-left font-bold text-cyan-400 underline-offset-4 hover:text-cyan-300 hover:underline"
                            title="Token ayrıntılarını aç"
                          >
                            {r.symbol || r.name || "Bilinmiyor"}
                            {" ↗"}
                          </button>

                          <button
                            type="button"
                            onClick={() => setSelectedToken(r)}
                            className="mt-1 block font-mono text-slate-500 hover:text-cyan-400"
                            title="Tam kontrat adresini göster"
                          >
                            {r.mint.slice(0, 8)}...
                          </button>

                          <div className="mt-1 max-w-[180px] text-[10px] text-amber-400">
                            {(r.initialWarnings ?? [])
                              .map(warningLabel)
                              .join(" · ")}
                          </div>
                        </td>

                        <td className="p-3">
                          <div className={
                            signalActive
                              ? "font-semibold text-cyan-400"
                              : "text-slate-400"
                          }>
                            {signalActive
                              ? r.latestStage === "STRENGTHENING"
                                ? "Güçleniyor"
                                : "Erken hareket"
                              : r.status === "completed"
                                ? "Takip tamamlandı"
                                : "Geçmiş sinyal"}
                          </div>

                          <div className="mt-1 text-slate-300">
                            {quoteLabel(r.quoteStatus)}
                          </div>

                          {r.quoteReason && (
                            <div className="mt-1 max-w-[150px] break-all text-[10px] text-amber-400">
                              {r.quoteReason}
                            </div>
                          )}
                        </td>

                        <td className="p-3 font-bold text-cyan-400">
                          {numberText(r.initialScore, 0)}
                        </td>

                        <td className="p-3">
                          {ageText(r.detectedAt, now)}
                        </td>

                        <td className={
                          "p-3 " + signedColor(r.initialNetSol)
                        }>
                          {numberText(r.initialNetSol, 3)}
                        </td>

                        <td className="p-3">
                          {numberText(r.initialBuyers, 0)}
                        </td>

                        <td className="p-3">
                          {numberText(r.initialReserve, 2)} SOL
                        </td>

                        <td className="p-3">
                          {priceText(r.entryPriceUsd)}
                        </td>

                        <td className="p-3">
                          <div className={
                            priceFresh
                              ? "text-white"
                              : "text-slate-500"
                          }>
                            {priceText(r.latestPriceUsd)}
                          </div>

                          <div className="mt-1 text-[10px] text-slate-500">
                            {priceFresh ? "Güncel gözlem" : "Eski / yok"}
                            {" · "}
                            {ageText(r.latestPriceAt, now)}
                          </div>
                        </td>

                        <td className={
                          "p-3 " + signedColor(r.returnPercent)
                        }>
                          {percentText(r.returnPercent)}

                          <div className="mt-1 text-[10px] text-slate-400">
                            Zirve: {percentText(r.maxReturnPercent)}
                          </div>
                        </td>

                        <td className={
                          "p-3 " +
                          signedColor(r.roundTripReturnPercent)
                        }>
                          {percentText(r.roundTripReturnPercent)}

                          <div className="mt-1 text-[10px] text-slate-500">
                            {numberText(r.quoteDelayMs, 0)} ms
                          </div>
                        </td>

                        <td className="p-3">
                          <div className={
                            exitFresh
                              ? signedColor(r.paperReturnPercent)
                              : "text-slate-500"
                          }>
                            {percentText(r.paperReturnPercent)}
                          </div>

                          <div className="mt-1 text-[10px] text-slate-400">
                            {numberText(r.paperPnlSol, 5)} SOL
                          </div>

                          <div className="mt-1 text-[10px] text-slate-500">
                            {exitFresh
                              ? "Son satış teklifi"
                              : "Eski / doğrulanmamış"}
                          </div>
                        </td>

                        <td className="p-3">
                          {validMint && (
                            <a
                              href={
                                "https://jup.ag/swap/SOL-" +
                                r.mint
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-block rounded-lg bg-cyan-700 px-3 py-2 font-semibold text-white hover:bg-cyan-600"
                            >
                              Jupiter ↗
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4 border-t border-slate-800 pt-3 text-[11px] text-slate-500">
            Fiyat getirisi referans fiyata dayanır.
            Tahmini net getiri Jupiter teklifleri ve tahmini
            ücret üzerinden hesaplanır.
            Gerçekleşmiş işlem veya kesin satış garantisi değildir.
            Sürüm: {data?.version ?? "—"}
          </div>
        </>
      )}
      {detailToken && (
        <TokenDetailModal
          key={detailToken.id}
          token={detailToken}
          now={now}
          stale={detailStale}
          onClose={() => setSelectedToken(null)}
        />
      )}
    </section>
  );
}
