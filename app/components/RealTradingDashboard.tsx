
"use client";

import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { Search, ShieldCheck, RefreshCw } from "lucide-react";
import PhantomWallet from "./PhantomWallet";
import RealSellPanel from "./RealSellPanel";
import RealRecoveryPanel from "./RealRecoveryPanel";
import RealPnlPanel from "./RealPnlPanel";
import RealOrderPanel from "./RealOrderPanel";

type Token = {
  mint: string;
  name?: string;
  symbol?: string;
  price?: number | null;
  marketFresh?: boolean;
  opportunityScore?: number | null;
  realSolReserves?: number | null;
};

type MarketData = {
  success: boolean;
  updatedAt: number;
  stale?: boolean;
  tokenStats: Record<string, Token>;
};

type Quote = {
  impactPercent: number | null;
  outAmount: string;
  router: string | null;
  latencyMs: number;
};

type RoundTrip = {
  success: boolean;
  mint: string;
  inputSol: number;
  estimatedReturnSol: number;
  roundTripLossPercent: number;
  quoteChecksPassed: boolean;
  warnings: string[];
  totalLatencyMs: number;
  observedAt: number;
  buyQuote: Quote;
  sellQuote: Quote;
  error?: string;
};

const PANEL =
  "rounded-xl border border-slate-800 bg-slate-950 p-5";

const INPUT =
  "w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-white outline-none focus:border-cyan-500";

function priceText(value?: number | null) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "—";
  }

  return "$" + value.toLocaleString("en-US", {
    maximumSignificantDigits: 8,
  });
}

function scoreText(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(2)
    : "—";
}

function solToLamports(value: string): string | null {
  if (!/^\d+(\.\d{1,9})?$/.test(value.trim())) return null;

  const [whole, fraction = ""] = value.trim().split(".");

  const result =
    BigInt(whole) * BigInt(1000000000) +
    BigInt(fraction.padEnd(9, "0"));

  if (
    result <= BigInt(0) ||
    result > BigInt("18446744073709551615")
  ) return null;

  return result.toString();
}

function Stat({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className={PANEL}>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-3 text-2xl font-bold text-white">
        {value}
      </p>
    </div>
  );
}

export default function RealTradingDashboard() {
  const [address, setAddress] = useState<string | null>(null);
  const [market, setMarket] = useState<MarketData | null>(null);
  const [marketError, setMarketError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedMint, setSelectedMint] = useState("");
  const [amount, setAmount] = useState("0.5");
  const [quote, setQuote] = useState<RoundTrip | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);

  const quoteLock = useRef(false);

  const [preparingOrder, setPreparingOrder] =
    useState(false);

  const handleOrderBusy = useCallback(
    (value: boolean) => {
      quoteLock.current = value;
      setPreparingOrder(value);
    },
    []
  );

  const [jupiterPrices, setJupiterPrices] =
    useState<Record<string, number>>({});

  const [priceObservedAt, setPriceObservedAt] =
    useState(0);

  const [balance, setBalance] = useState<{
    address: string;
    sol: number;
    observedAt: number;
  } | null>(null);

  const SOL_MINT =
    "So11111111111111111111111111111111111111112";

  const balanceFresh =
    balance !== null &&
    balance.address === address &&
    now - balance.observedAt <= 35000;

  const pricesFresh =
    priceObservedAt > 0 &&
    now - priceObservedAt <= 12000;

  const solPrice = pricesFresh
    ? jupiterPrices[SOL_MINT]
    : undefined;

  const balanceSol = balanceFresh
    ? balance.sol
    : null;

  useEffect(() => {
    if (!address) return;

    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function loadBalance() {
      try {
        const response = await fetch(
          "/api/real-trading/balance?address=" +
          encodeURIComponent(address!),
          {
            cache: "no-store",
            signal: AbortSignal.timeout(7000),
          }
        );

        const data = await response.json();

        if (
          active &&
          response.ok &&
          data.success === true &&
          data.address === address &&
          Number.isFinite(data.sol)
        ) {
          setBalance(data);
        }
      } catch {
        // Old balances expire automatically.
      } finally {
        if (active) {
          timer = setTimeout(loadBalance, 30000);
        }
      }
    }

    void loadBalance();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | null = null;

    async function load() {
      controller = new AbortController();

      const timeout = setTimeout(() => {
        controller?.abort();
      }, 8000);

      try {
        const response = await fetch("/api/opportunities", {
          cache: "no-store",
          signal: controller.signal,
        });

        const data = await response.json();

        if (
          !response.ok ||
          data.success !== true ||
          !Number.isFinite(data.updatedAt) ||
          !data.tokenStats ||
          typeof data.tokenStats !== "object" ||
          Array.isArray(data.tokenStats)
        ) {
          throw new Error("Fırsat verisi alınamadı.");
        }

        if (!stopped) {
          setMarket(data);
          setMarketError("");
          setNow(Date.now());
        }
      } catch {
        if (!stopped) {
          setMarketError("Fırsat motoru bağlantısı başarısız.");
        }
      } finally {
        clearTimeout(timeout);

        if (!stopped) {
          timer = setTimeout(load, 1000);
        }
      }
    }

    void load();

    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 500);

    return () => clearInterval(timer);
  }, []);

  const stale =
    !market ||
    Boolean(market.stale) ||
    Boolean(marketError) ||
    now - market.updatedAt > 5000 ||
    market.updatedAt > now + 1000;

  const tokens = useMemo(() => {
    const search = query.trim().toLowerCase();

    return Object.values(market?.tokenStats ?? {})
      .filter((token) => {
        if (
          !token ||
          typeof token.mint !== "string" ||
          !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(token.mint)
        ) return false;

        return (
          `${token.symbol ?? ""} ${token.name ?? ""} ${token.mint}`
            .toLowerCase()
            .includes(search)
        );
      })
      .sort(
        (a, b) =>
          (b.opportunityScore ?? -1) -
          (a.opportunityScore ?? -1)
      )
      .slice(0, 100);
  }, [market, query]);

  const selected = market?.tokenStats[selectedMint];

  const priceMintsRef = useRef<string[]>([]);

  useEffect(() => {
    priceMintsRef.current = [
      ...new Set([
        ...(selectedMint ? [selectedMint] : []),
        ...tokens.slice(0, 49).map((token) => token.mint),
      ]),
    ].slice(0, 49);
  }, [tokens, selectedMint]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function loadPrices() {
      try {
        if (
          quoteLock.current ||
          priceMintsRef.current.length === 0
        ) return;

        const response = await fetch(
          "/api/real-trading/prices",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              mints: priceMintsRef.current,
            }),
            cache: "no-store",
            signal: AbortSignal.timeout(7000),
          }
        );

        const data = await response.json();

        if (
          active &&
          response.ok &&
          data.success === true &&
          data.prices
        ) {
          setJupiterPrices(data.prices);
          setPriceObservedAt(data.observedAt);
        }
      } catch {
        // Do not replace missing prices with zero.
      } finally {
        if (active) {
          timer = setTimeout(loadPrices, 4000);
        }
      }
    }

    void loadPrices();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  const quoteAge = quote
    ? Math.max(0, now - quote.observedAt)
    : null;

  const quoteFresh =
    quoteAge !== null && quoteAge <= 3000;

  function selectToken(mint: string) {
    setSelectedMint(mint);
    setQuote(null);
    setQuoteError("");
  }

  function changeAmount(value: string) {
    setAmount(value);
    setQuote(null);
    setQuoteError("");
  }

  const checkQuote = useCallback(async () => {
    if (quoteLock.current) return;

    setQuote(null);
    setQuoteError("");

    const lamports = solToLamports(amount);

    if (!selectedMint || !lamports) {
      setQuoteError("Geçerli bir token ve SOL tutarı seç.");
      return;
    }

    if (stale) {
      setQuoteError("Fırsat verisi güncel değil.");
      return;
    }

    quoteLock.current = true;
    setBusy(true);

    try {
      const response = await fetch("/api/real-trading/quote", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(22000),
        body: JSON.stringify({
          mint: selectedMint,
          amount: lamports,
          side: "roundtrip",
        }),
      });

      const result = await response.json();

      if (
        !response.ok ||
        result.success !== true ||
        result.mint !== selectedMint ||
        !result.buyQuote ||
        !result.sellQuote
      ) {
        throw new Error(
          result.error ?? "Jupiter teklifi alınamadı."
        );
      }

      setQuote(result);
      setNow(Date.now());
    } catch (error) {
      setQuoteError(
        error instanceof Error
          ? error.message
          : "Jupiter bağlantı hatası."
      );
    } finally {
      quoteLock.current = false;
      setBusy(false);
    }
  }, [amount, selectedMint, stale]);

  useEffect(() => {
    if (!selectedMint || stale) return;

    const timer = setTimeout(() => {
      void checkQuote();
    }, 350);

    return () => clearTimeout(timer);
  }, [selectedMint, amount, stale, checkQuote]);

  return (
    <div className="space-y-5 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">
            Gerçek İşlemler
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Meme Radar Pro V2.1.9 · Jupiter + Phantom
          </p>
        </div>

        <span className="rounded-full bg-amber-500/10 px-3 py-1 text-xs text-amber-400">
          İşlem öncesi test modu
        </span>
      </div>

      <PhantomWallet onAddressChange={setAddress} />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat
          label="SOL Bakiyesi"
          value={
            balanceSol === null
              ? "—"
              : balanceSol.toFixed(6) + " SOL"
          }
        />
        <Stat
          label="SOL Bakiyesi (USD)"
          value={
            balanceSol !== null && solPrice
              ? "$" + (balanceSol * solPrice).toFixed(2)
              : "—"
          }
        />
        <Stat label="Net Kâr / Zarar" value="—" />
        <Stat label="Cüzdan Durumu" value={address ? "Bağlı" : "Bağlı değil"} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <div className={PANEL}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Token Seç</h2>

            <span className={`text-xs ${stale ? "text-amber-400" : "text-emerald-400"}`}>
              {stale ? "Veri bekleniyor" : "Canlı"}
            </span>
          </div>

          <div className="relative mb-4">
            <Search className="absolute left-3 top-3.5 h-4 w-4 text-slate-500" />

            <input
              className={`${INPUT} pl-10`}
              placeholder="Token adı, sembol veya CA..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          <div className="max-h-112.5 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-950 text-xs text-slate-500">
                <tr>
                  <th className="p-3">TOKEN</th>
                  <th className="p-3">FİYAT</th>
                  <th className="p-3">FIRSAT</th>
                  <th className="p-3">İŞLEM</th>
                </tr>
              </thead>

              <tbody>
                {tokens.map((token) => (
                  <tr
                    key={token.mint}
                    className={`border-t border-slate-800 ${
                      selectedMint === token.mint
                        ? "bg-cyan-500/10"
                        : "hover:bg-slate-900"
                    }`}
                  >
                    <td className="p-3">
                      <p className="font-medium">
                        {token.symbol || token.name || "Token"}
                      </p>
                      <p className="mt-1 font-mono text-xs text-slate-500">
                        {token.mint.slice(0, 6)}...
                        {token.mint.slice(-4)}
                      </p>
                    </td>

                    <td className="p-3 text-slate-300">
                      {pricesFresh
                        ? priceText(jupiterPrices[token.mint])
                        : "—"}
                    </td>

                    <td className="p-3 font-semibold text-cyan-400">
                      {stale ? "—" : scoreText(token.opportunityScore)}
                    </td>

                    <td className="p-3">
                      <button
                        type="button"
                        disabled={busy || preparingOrder}
                        onClick={() => selectToken(token.mint)}
                        className="rounded-lg border border-slate-700 px-3 py-2 hover:bg-slate-800 disabled:opacity-50"
                      >
                        Seç
                      </button>
                    </td>
                  </tr>
                ))}

                {tokens.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-8 text-center text-slate-500">
                      Token verisi bekleniyor.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p className="mt-3 text-xs text-slate-500">
            Liste fiyatı Jupiter Price V3 referansıdır. İlk 49 token sorgulanır.
            Fırsat puanları mevcut motorumuzdan gelir.
          </p>
        </div>

        <div className={PANEL}>
          <h2 className="font-semibold">Gerçek Alım</h2>

          <div className="mt-4 rounded-lg border border-slate-800 bg-slate-900 p-4">
            <p className="text-xs text-slate-500">Seçili token</p>
            <p className="mt-2 font-bold">
              {selected?.symbol || selected?.name || "Token seçilmedi"}
            </p>

            {selectedMint && (
              <p className="mt-2 break-all font-mono text-xs text-slate-500">
                {selectedMint}
              </p>
            )}
          </div>

          <label className="mt-5 block text-sm text-slate-400">
            Alım tutarı (SOL)
          </label>

          <input
            className={`${INPUT} mt-2`}
            inputMode="decimal"
            value={amount}
            disabled={busy || preparingOrder}
            onChange={(event) => changeAmount(event.target.value)}
          />

          <div className="mt-3 grid grid-cols-4 gap-2">
            {["0.1", "0.25", "0.5", "1"].map((value) => (
              <button
                key={value}
                type="button"
                disabled={busy || preparingOrder}
                onClick={() => changeAmount(value)}
                className="rounded-lg border border-slate-700 py-2 text-sm hover:bg-slate-800 disabled:opacity-50"
              >
                {value} SOL
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={busy || preparingOrder || !selectedMint || stale}
            onClick={checkQuote}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 py-3 font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
          >
            <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
            {busy ? "Jupiter kontrol ediliyor..." : "Alış ve Satış Teklifini Kontrol Et"}
          </button>

          {quoteError && (
            <div className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
              {quoteError}
            </div>
          )}

          {quote && (
            <div className="mt-4 space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-400">Alış tutarı</span>
                <span>{quote.inputSol.toFixed(6)} SOL</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-400">Geri satış teklifi</span>
                <span>{quote.estimatedReturnSol.toFixed(6)} SOL</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-400">Al-sat kaybı</span>
                <span className="text-amber-400">
                  %{quote.roundTripLossPercent.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-400">Alış fiyat etkisi</span>
                <span>%{quote.buyQuote.impactPercent?.toFixed(2) ?? "—"}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-400">Satış fiyat etkisi</span>
                <span>%{quote.sellQuote.impactPercent?.toFixed(2) ?? "—"}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-400">Kontrol süresi</span>
                <span>{quote.totalLatencyMs} ms</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-400">Teklif yaşı</span>
                <span>{((quoteAge ?? 0) / 1000).toFixed(1)} sn</span>
              </div>

              <div className={`flex items-center gap-2 rounded-lg p-3 text-sm ${
                quote.quoteChecksPassed && quoteFresh
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "bg-amber-500/10 text-amber-400"
              }`}>
                <ShieldCheck className="h-5 w-5 shrink-0" />

                {!quoteFresh
                  ? "Teklif eskidi. Yeniden kontrol et."
                  : quote.quoteChecksPassed
                    ? "Alış ve satış teklif kontrolleri geçti."
                    : "Teklif risk sınırlarını aşıyor."}
              </div>

              {quote.warnings.map((warning) => (
                <p key={warning} className="text-xs text-red-400">
                  {warning}
                </p>
              ))}

              <p className="text-xs text-slate-500">
                Ağ maliyetleri ve token güvenliği henüz
                tam doğrulanmadı. Satış garantisi değildir.
              </p>
            </div>
          )}

          <RealOrderPanel
            address={address}
            mint={selectedMint}
            amount={amount}
            stale={stale}
            disabled={busy}
            onBusyChange={handleOrderBusy}
          />

          <RealSellPanel
            address={address}
            disabled={busy || preparingOrder}
            onBusyChange={handleOrderBusy}
          />

<RealRecoveryPanel
  address={address}
  disabled={busy || preparingOrder}
  onBusyChange={handleOrderBusy}
/>

<RealPnlPanel
  address={address}
  disabled={busy || preparingOrder}
  onBusyChange={handleOrderBusy}
/>
        </div>
      </div>

      <div className={PANEL}>
        <h2 className="font-semibold">Açık Pozisyonlar</h2>
        <p className="mt-5 text-sm text-slate-500">
          Gerçek cüzdan pozisyonları henüz bağlanmadı.
        </p>
      </div>

      <div className={PANEL}>
        <h2 className="font-semibold">Gerçek İşlem Geçmişi</h2>
        <p className="mt-5 text-sm text-slate-500">
          Blockchain işlem doğrulaması henüz etkin değil.
        </p>
      </div>
    </div>
  );
}
