
"use client";

import { useEffect, useState } from "react";
import {
  Wallet,
  TrendingUp,
  TrendingDown,
  Search,
  AlertTriangle,
  History,
  RefreshCw,
} from "lucide-react";

type Token = {
  mint: string;
  name?: string;
  symbol?: string;
  price?: number | null;
  marketFresh?: boolean;
  opportunityScore?: number | null;
};

type Position = {
  mint: string;
  symbol: string;
  quantity: number;
  cost: number;
  openedAt: number;
};

type Trade = {
  id: string;
  mint: string;
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  amount: number;
  fee: number;
  pnl: number | null;
  timestamp: number;
};

type Portfolio = {
  initialBalance: number;
  cash: number;
  positions: Position[];
  trades: Trade[];
};

type MarketData = {
  updatedAt: number;
  tokenStats: Record<string, Token>;
  stale?: boolean;
};

const STORAGE_KEY = "meme-radar-paper-v130";

const PANEL =
  "rounded-xl border border-slate-800 bg-[#0c111c] p-5";

const INPUT =
  "w-full rounded-lg border border-slate-800 bg-[#080c14] px-4 py-3 text-sm outline-none focus:border-emerald-500";

function finite(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isFinite(value);
}

function positive(value: unknown): value is number {
  return finite(value) && value > 0;
}

function money(value: number | null | undefined) {
  if (!finite(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

function priceText(value: number | null | undefined) {
  if (!positive(value)) return "—";

  return "$" + value.toLocaleString("en-US", {
    maximumSignificantDigits: 8,
  });
}

function quantityText(value: number) {
  return value.toLocaleString("en-US", {
    maximumFractionDigits: 6,
  });
}

function newPortfolio(balance = 5000): Portfolio {
  return {
    initialBalance: balance,
    cash: balance,
    positions: [],
    trades: [],
  };
}

function readPortfolio(): Portfolio {
  const raw = localStorage.getItem(STORAGE_KEY);

  if (!raw) return newPortfolio();

  const data = JSON.parse(raw) as Portfolio;

  if (
    !positive(data.initialBalance) ||
    !finite(data.cash) ||
    data.cash < 0 ||
    !Array.isArray(data.positions) ||
    !Array.isArray(data.trades)
  ) {
    throw new Error("Portföy kaydı geçersiz.");
  }

  for (const position of data.positions) {
    if (
      typeof position.mint !== "string" ||
      typeof position.symbol !== "string" ||
      !positive(position.quantity) ||
      !positive(position.cost) ||
      !finite(position.openedAt)
    ) {
      throw new Error("Pozisyon kaydı geçersiz.");
    }
  }

  for (const trade of data.trades) {
    if (
      typeof trade.id !== "string" ||
      typeof trade.mint !== "string" ||
      typeof trade.symbol !== "string" ||
      !["buy", "sell"].includes(trade.side) ||
      !positive(trade.quantity) ||
      !positive(trade.price) ||
      !positive(trade.amount) ||
      !finite(trade.fee) ||
      trade.fee < 0 ||
      !finite(trade.timestamp) ||
      (trade.pnl !== null && !finite(trade.pnl))
    ) {
      throw new Error("İşlem geçmişi geçersiz.");
    }
  }

  return data;
}

function Stat({
  label,
  value,
  color = "text-white",
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className={PANEL}>
      <p className="text-xs text-slate-500">
        {label}
      </p>
      <p className={`mt-3 text-2xl font-bold ${color}`}>
        {value}
      </p>
    </div>
  );
}

export default function PaperTradingDashboard() {
  const [portfolio, setPortfolio] =
    useState<Portfolio>(newPortfolio);

  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [market, setMarket] = useState<MarketData | null>(null);
  const [marketError, setMarketError] = useState("");
  const [now, setNow] = useState(0);

  const [query, setQuery] = useState("");
  const [selectedMint, setSelectedMint] = useState("");
  const [amount, setAmount] = useState("100");
  const [feePercent, setFeePercent] = useState("1");
  const [slippagePercent, setSlippagePercent] = useState("1");
  const [startingBalance, setStartingBalance] = useState("5000");

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    function load() {
      try {
        setPortfolio(readPortfolio());
        setStorageError("");
        setReady(true);
      } catch {
        setStorageError(
          "Portföy okunamadı. Mevcut kayıt korunuyor."
        );
        setReady(false);
      }
    }

    load();

    function sync(event: StorageEvent) {
      if (event.key === STORAGE_KEY) load();
    }

    window.addEventListener("storage", sync);

    return () => {
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;

    async function loadMarket() {
      controller = new AbortController();

      const timeout = setTimeout(() => {
        controller?.abort();
      }, 10000);

      try {
        const response = await fetch("/api/opportunities", {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("API bağlantısı başarısız.");
        }

        const data = await response.json();

        if (
          !data.success ||
          !finite(data.updatedAt) ||
          !data.tokenStats ||
          typeof data.tokenStats !== "object" ||
          Array.isArray(data.tokenStats)
        ) {
          throw new Error("Geçersiz piyasa verisi.");
        }

        if (!stopped) {
          setMarket(data);
          setMarketError("");
          setNow(Date.now());
        }
      } catch {
        if (!stopped) {
          setMarketError("Piyasa verisi alınamadı.");
        }
      } finally {
        clearTimeout(timeout);

        if (!stopped) {
          timer = setTimeout(loadMarket, 5000);
        }
      }
    }

    void loadMarket();

    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  function marketAvailable(time: number) {
    return Boolean(
      market &&
      !marketError &&
      !market.stale &&
      time > 0 &&
      market.updatedAt <= time + 1000 &&
      time - market.updatedAt <= 20000
    );
  }

  function getFreshPrice(mint: string, time: number) {
    if (!marketAvailable(time)) return null;

    const token = market?.tokenStats[mint];

    if (
      !token ||
      token.marketFresh !== true ||
      !positive(token.price)
    ) {
      return null;
    }

    return token.price;
  }

  function persist(next: Portfolio) {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(next)
    );

    setPortfolio(next);
  }

  function fail(text: string) {
    setError(text);
    setMessage("");
  }

  function success(text: string) {
    setError("");
    setMessage(text);
  }

  function getCosts() {
    const fee = Number(feePercent);
    const slippage = Number(slippagePercent);

    if (
      feePercent.trim() === "" ||
      slippagePercent.trim() === "" ||
      !finite(fee) ||
      !finite(slippage) ||
      fee < 0 ||
      fee > 10 ||
      slippage < 0 ||
      slippage > 25
    ) {
      throw new Error(
        "Komisyon %0–10, fiyat kayması %0–25 arasında olmalıdır."
      );
    }

    return {
      fee: fee / 100,
      slippage: slippage / 100,
    };
  }

  function buy() {
    if (!ready) {
      fail("Portföy kullanıma hazır değil.");
      return;
    }

    try {
      const current = readPortfolio();
      const time = Date.now();
      const token = market?.tokenStats[selectedMint];
      const price = getFreshPrice(selectedMint, time);
      const budget = Number(amount);

      if (!token || price === null) {
        throw new Error(
          "Token için güncel fiyat bulunamadı."
        );
      }

      if (!positive(budget) || budget < 1) {
        throw new Error("Minimum işlem tutarı $1.");
      }

      if (budget > current.cash) {
        throw new Error("Yetersiz sanal bakiye.");
      }

      const costs = getCosts();

      const executionPrice =
        price * (1 + costs.slippage);

      const notional =
        budget / (1 + costs.fee);

      const fee = budget - notional;
      const quantity = notional / executionPrice;

      if (
        !positive(executionPrice) ||
        !positive(quantity)
      ) {
        throw new Error("İşlem hesaplanamadı.");
      }

      const existing = current.positions.find(
        (position) => position.mint === token.mint
      );

      const symbol = token.symbol || "UNKNOWN";

      const positions = existing
        ? current.positions.map((position) =>
            position.mint === token.mint
              ? {
                  ...position,
                  quantity: position.quantity + quantity,
                  cost: position.cost + budget,
                }
              : position
          )
        : [
            ...current.positions,
            {
              mint: token.mint,
              symbol,
              quantity,
              cost: budget,
              openedAt: time,
            },
          ];

      const trade: Trade = {
        id: crypto.randomUUID(),
        mint: token.mint,
        symbol,
        side: "buy",
        quantity,
        price: executionPrice,
        amount: budget,
        fee,
        pnl: null,
        timestamp: time,
      };

      persist({
        ...current,
        cash: current.cash - budget,
        positions,
        trades: [trade, ...current.trades],
      });

      success(
        `${symbol} için ${money(budget)} sanal alım yapıldı.`
      );
    } catch (err) {
      fail(
        err instanceof Error
          ? err.message
          : "Alım gerçekleştirilemedi."
      );
    }
  }

  function sell(mint: string, fraction: number) {
    if (!ready) {
      fail("Portföy kullanıma hazır değil.");
      return;
    }

    try {
      const current = readPortfolio();
      // eslint-disable-next-line react-hooks/purity -- Timestamp captured on sell click.
      const time = Date.now();

      const position = current.positions.find(
        (item) => item.mint === mint
      );

      const price = getFreshPrice(mint, time);

      if (!position) {
        throw new Error("Pozisyon bulunamadı.");
      }

      if (price === null) {
        throw new Error(
          "Güncel fiyat yok. Sanal satış engellendi."
        );
      }

      if (!positive(fraction) || fraction > 1) {
        throw new Error("Geçersiz satış oranı.");
      }

      const costs = getCosts();

      const quantity = position.quantity * fraction;
      const allocatedCost = position.cost * fraction;

      const executionPrice =
        price * (1 - costs.slippage);

      const gross = quantity * executionPrice;
      const fee = gross * costs.fee;
      const net = gross - fee;
      const pnl = net - allocatedCost;

      if (
        !positive(executionPrice) ||
        !positive(net) ||
        !finite(pnl)
      ) {
        throw new Error("Satış hesaplanamadı.");
      }

      const positions = fraction === 1
        ? current.positions.filter(
            (item) => item.mint !== mint
          )
        : current.positions.map((item) =>
            item.mint === mint
              ? {
                  ...item,
                  quantity: item.quantity - quantity,
                  cost: item.cost - allocatedCost,
                }
              : item
          );

      const trade: Trade = {
        id: crypto.randomUUID(),
        mint,
        symbol: position.symbol,
        side: "sell",
        quantity,
        price: executionPrice,
        amount: net,
        fee,
        pnl,
        timestamp: time,
      };

      persist({
        ...current,
        cash: current.cash + net,
        positions,
        trades: [trade, ...current.trades],
      });

      success(
        `${position.symbol} satıldı. Kâr/zarar: ${money(pnl)}`
      );
    } catch (err) {
      fail(
        err instanceof Error
          ? err.message
          : "Satış gerçekleştirilemedi."
      );
    }
  }

  function resetPortfolio() {
    const balance = Number(startingBalance);

    if (!positive(balance) || balance < 1) {
      fail("Geçerli başlangıç bakiyesi gir.");
      return;
    }

    if (
      !window.confirm(
        "Tüm sanal pozisyonlar ve işlem geçmişi silinecek. Emin misin?"
      )
    ) {
      return;
    }

    try {
      persist(newPortfolio(balance));
      setReady(true);
      setStorageError("");
      success("Sanal portföy sıfırlandı.");
    } catch {
      fail("Portföy kaydedilemedi.");
    }
  }

  const available = marketAvailable(now);

  const tokens = Object.values(
    market?.tokenStats ?? {}
  )
    .filter((token) =>
      typeof token.mint === "string" &&
      token.marketFresh === true &&
      positive(token.price)
    )
    .filter((token) => {
      const text = [
        token.symbol,
        token.name,
        token.mint,
      ].join(" ").toLowerCase();

      return text.includes(
        query.trim().toLowerCase()
      );
    })
    .sort(
      (a, b) =>
        (b.opportunityScore ?? 0) -
        (a.opportunityScore ?? 0)
    )
    .slice(0, 100);

  const selected = market?.tokenStats[selectedMint];

  const selectedPrice =
    getFreshPrice(selectedMint, now);

  const valuedPositions = portfolio.positions.map(
    (position) => {
      const price = getFreshPrice(position.mint, now);

      const value =
        price === null
          ? null
          : price * position.quantity;

      const pnl =
        value === null
          ? null
          : value - position.cost;

      return {
        ...position,
        price,
        value,
        pnl,
        returnPercent:
          pnl === null
            ? null
            : (pnl / position.cost) * 100,
      };
    }
  );

  const unknownCount = valuedPositions.filter(
    (position) => position.value === null
  ).length;

  const positionsValue = valuedPositions.reduce(
    (sum, position) => sum + (position.value ?? 0),
    0
  );

  const totalValue =
    unknownCount > 0
      ? null
      : portfolio.cash + positionsValue;

  const totalPnl =
    totalValue === null
      ? null
      : totalValue - portfolio.initialBalance;

  const realizedPnl = portfolio.trades.reduce(
    (sum, trade) => sum + (trade.pnl ?? 0),
    0
  );

  const totalFees = portfolio.trades.reduce(
    (sum, trade) => sum + trade.fee,
    0
  );

  const pnlColor = (value: number | null) =>
    value === null
      ? "text-slate-500"
      : value >= 0
        ? "text-emerald-400"
        : "text-red-400";

  return (
    <div className="space-y-6" translate="no">

      <section className={PANEL}>
        <div className="flex flex-wrap items-center justify-between gap-4">

          <div className="flex items-center gap-4">
            <div className="rounded-xl bg-emerald-500/10 p-3">
              <Wallet
                size={28}
                className="text-emerald-400"
              />
            </div>

            <div>
              <h2 className="text-xl font-bold text-white">
                Sanal İşlem Terminali
              </h2>

              <p className="mt-1 text-xs text-slate-500">
                PAPER TRADING ENGINE V1.3.0
              </p>
            </div>
          </div>

          <span className="rounded-lg border border-cyan-500/20 bg-cyan-500/10 px-4 py-2 text-xs text-cyan-400">
            SİMÜLASYON MODU
          </span>

        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Gerçek para kullanılmaz. İşlemler referans fiyat,
          tahmini fiyat kayması ve komisyon üzerinden
          simüle edilir. Gerçek emir veya blockchain
          işlemi oluşturulmaz.
        </p>
      </section>

      {!available && (
        <div className="flex items-center gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-400">
          <AlertTriangle size={20} className="shrink-0" />
          <span>
            Güncel piyasa verisi yok. Yeni alım ve satış
            işlemleri engellendi.
          </span>
        </div>
      )}

      {storageError && (
        <div className="rounded-lg bg-red-500/10 p-4 text-sm text-red-400">
          {storageError}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-3 2xl:grid-cols-6">

        <Stat
          label="Başlangıç Bakiyesi"
          value={money(portfolio.initialBalance)}
        />

        <Stat
          label="Kullanılabilir Bakiye"
          value={money(portfolio.cash)}
          color="text-emerald-400"
        />

        <Stat
          label="Portföy Değeri"
          value={money(totalValue)}
          color="text-cyan-400"
        />

        <Stat
          label="Toplam Kâr / Zarar"
          value={money(totalPnl)}
          color={pnlColor(totalPnl)}
        />

        <Stat
          label="Gerçekleşen Sanal K/Z"
          value={money(realizedPnl)}
          color={pnlColor(realizedPnl)}
        />

        <Stat
          label="Toplam Komisyon"
          value={money(totalFees)}
          color="text-amber-400"
        />

      </div>

      <div className="grid gap-6 xl:grid-cols-3">

        <section className={`${PANEL} xl:col-span-2`}>

          <h3 className="mb-4 font-semibold text-white">
            Token Seç
          </h3>

          <div className="mb-4 flex items-center gap-3 rounded-lg border border-slate-800 bg-[#080c14] px-4">

            <Search
              size={18}
              className="text-slate-500"
            />

            <input
              value={query}
              onChange={(event) =>
                setQuery(event.target.value)
              }
              placeholder="Token adı, sembol veya CA..."
              className="w-full bg-transparent py-3 text-sm outline-none"
            />

          </div>

          <div className="max-h-96 overflow-auto">

            <table className="w-full text-left text-sm">

              <thead className="sticky top-0 bg-[#101725] text-xs text-slate-500">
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
                    className={`border-b border-slate-800 ${
                      selectedMint === token.mint
                        ? "bg-emerald-500/5"
                        : ""
                    }`}
                  >
                    <td className="p-3">
                      <p className="font-semibold text-white">
                        {token.symbol || "UNKNOWN"}
                      </p>

                      <p className="max-w-40 truncate text-xs text-slate-500">
                        {token.name || token.mint}
                      </p>
                    </td>

                    <td className="p-3">
                      {priceText(token.price)}
                    </td>

                    <td className="p-3 text-cyan-400">
                      {finite(token.opportunityScore)
                        ? token.opportunityScore.toFixed(2)
                        : "—"}
                    </td>

                    <td className="p-3">
                      <button
                        onClick={() =>
                          setSelectedMint(token.mint)
                        }
                        className="rounded-lg bg-emerald-500/10 px-4 py-2 text-xs text-emerald-400 hover:bg-emerald-500/20"
                      >
                        Seç
                      </button>
                    </td>

                  </tr>
                ))}

                {tokens.length === 0 && (
                  <tr>
                    <td
                      colSpan={4}
                      className="p-10 text-center text-slate-500"
                    >
                      Uygun fiyat verisi bulunamadı.
                    </td>
                  </tr>
                )}
              </tbody>

            </table>

          </div>

        </section>

        <section className={PANEL}>

          <h3 className="mb-5 flex items-center gap-2 font-semibold text-emerald-400">
            <TrendingUp size={20} />
            Sanal Alım
          </h3>

          <div className="space-y-4">

            <div className="rounded-lg border border-slate-800 bg-[#080c14] p-4">
              <p className="text-xs text-slate-500">
                Seçilen Token
              </p>

              <p className="mt-2 font-bold text-white">
                {selected?.symbol || "Token seçilmedi"}
              </p>

              <p className="mt-1 text-sm text-cyan-400">
                {priceText(selectedPrice)}
              </p>

              {selectedMint && (
                <p className="mt-2 break-all font-mono text-[10px] text-slate-500">
                  {selectedMint}
                </p>
              )}
            </div>

            <label className="block">
              <span className="mb-2 block text-xs text-slate-400">
                Toplam İşlem Bütçesi ($)
              </span>

              <input
                type="number"
                min="1"
                value={amount}
                onChange={(event) =>
                  setAmount(event.target.value)
                }
                className={INPUT}
              />
            </label>

            <div className="grid grid-cols-4 gap-2">
              {[25, 50, 100, 250].map((value) => (
                <button
                  key={value}
                  onClick={() => setAmount(String(value))}
                  className="rounded-lg border border-slate-800 py-2 text-xs hover:bg-slate-800"
                >
                  ${value}
                </button>
              ))}
            </div>

            <label className="block">
              <span className="mb-2 block text-xs text-slate-400">
                Tahmini Komisyon (%)
              </span>

              <input
                type="number"
                min="0"
                max="10"
                step="0.1"
                value={feePercent}
                onChange={(event) =>
                  setFeePercent(event.target.value)
                }
                className={INPUT}
              />
            </label>

            <label className="block">
              <span className="mb-2 block text-xs text-slate-400">
                Tahmini Fiyat Kayması (%)
              </span>

              <input
                type="number"
                min="0"
                max="25"
                step="0.1"
                value={slippagePercent}
                onChange={(event) =>
                  setSlippagePercent(event.target.value)
                }
                className={INPUT}
              />
            </label>

            <button
              onClick={buy}
              disabled={
                !ready ||
                !available ||
                selectedPrice === null
              }
              className="w-full rounded-lg bg-emerald-500 py-3 text-sm font-bold text-black hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-30"
            >
              SANAL ALIM YAP
            </button>

          </div>

        </section>

      </div>

      {error && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-400">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-4 text-sm text-emerald-400">
          {message}
        </div>
      )}

      <section className={PANEL}>

        <div className="mb-5 flex items-center justify-between gap-3">

          <h3 className="font-semibold text-white">
            Açık Pozisyonlar
          </h3>

          <span className="text-xs text-slate-500">
            {portfolio.positions.length} pozisyon
          </span>

        </div>

        {unknownCount > 0 && (
          <p className="mb-4 text-xs text-amber-400">
            {unknownCount} pozisyonun güncel fiyatı
            bilinmediği için toplam portföy değeri
            hesaplanamıyor.
          </p>
        )}

        <div className="overflow-x-auto">

          <table className="w-full whitespace-nowrap text-left text-sm">

            <thead className="bg-[#101725] text-xs text-slate-400">
              <tr>
                {[
                  "TOKEN",
                  "MİKTAR",
                  "MALİYET",
                  "ORT. MALİYET",
                  "GÜNCEL FİYAT",
                  "DEĞER",
                  "KÂR / ZARAR",
                  "GETİRİ",
                  "SATIŞ",
                ].map((label) => (
                  <th key={label} className="p-4">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>

              {valuedPositions.map((position) => (
                <tr
                  key={position.mint}
                  className="border-b border-slate-800"
                >

                  <td className="p-4 font-bold text-white">
                    {position.symbol}
                  </td>

                  <td className="p-4">
                    {quantityText(position.quantity)}
                  </td>

                  <td className="p-4">
                    {money(position.cost)}
                  </td>

                  <td className="p-4">
                    {priceText(
                      position.cost / position.quantity
                    )}
                  </td>

                  <td className="p-4">
                    {priceText(position.price)}
                  </td>

                  <td className="p-4 text-cyan-400">
                    {money(position.value)}
                  </td>

                  <td className={`p-4 ${pnlColor(position.pnl)}`}>
                    {money(position.pnl)}
                  </td>

                  <td className={`p-4 ${pnlColor(position.pnl)}`}>
                    {position.returnPercent === null
                      ? "—"
                      : `${position.returnPercent.toFixed(2)}%`}
                  </td>

                  <td className="p-4">
                    <div className="flex gap-2">

                      {[0.25, 0.5, 1].map((fraction) => (
                        <button
                          key={fraction}
                          disabled={
                            !ready ||
                            position.price === null
                          }
                          onClick={() =>
                            sell(position.mint, fraction)
                          }
                          className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-400 hover:bg-red-500/20 disabled:opacity-30"
                        >
                          %{fraction * 100}
                        </button>
                      ))}

                    </div>
                  </td>

                </tr>
              ))}

              {valuedPositions.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="py-16 text-center text-slate-500"
                  >
                    Henüz açık pozisyon bulunmuyor.
                  </td>
                </tr>
              )}

            </tbody>

          </table>

        </div>

        <p className="mt-4 text-xs text-slate-500">
          Açık pozisyon değerleri referans fiyat üzerinden
          hesaplanır. Henüz gerçekleşmemiş satış maliyetleri
          bu değerlere dahil değildir.
        </p>

      </section>

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <History size={20} className="text-cyan-400" />
          İşlem Geçmişi
        </h3>

        <div className="max-h-[500px] overflow-auto">

          <table className="w-full whitespace-nowrap text-left text-sm">

            <thead className="sticky top-0 bg-[#101725] text-xs text-slate-400">
              <tr>
                {[
                  "TARİH",
                  "TOKEN",
                  "İŞLEM",
                  "MİKTAR",
                  "İŞLEM FİYATI",
                  "TUTAR",
                  "KOMİSYON",
                  "KÂR / ZARAR",
                ].map((label) => (
                  <th key={label} className="p-4">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>

              {portfolio.trades.map((trade) => (
                <tr
                  key={trade.id}
                  className="border-b border-slate-800"
                >

                  <td className="p-4 text-xs text-slate-400">
                    {new Date(trade.timestamp).toLocaleString("tr-TR")}
                  </td>

                  <td className="p-4 font-bold">
                    {trade.symbol}
                  </td>

                  <td className="p-4">
                    <span className={`flex items-center gap-2 ${
                      trade.side === "buy"
                        ? "text-emerald-400"
                        : "text-red-400"
                    }`}>
                      {trade.side === "buy"
                        ? <TrendingUp size={16} />
                        : <TrendingDown size={16} />}

                      {trade.side === "buy"
                        ? "ALIM"
                        : "SATIM"}
                    </span>
                  </td>

                  <td className="p-4">
                    {quantityText(trade.quantity)}
                  </td>

                  <td className="p-4">
                    {priceText(trade.price)}
                  </td>

                  <td className="p-4">
                    {money(trade.amount)}
                  </td>

                  <td className="p-4 text-amber-400">
                    {money(trade.fee)}
                  </td>

                  <td className={`p-4 ${pnlColor(trade.pnl)}`}>
                    {money(trade.pnl)}
                  </td>

                </tr>
              ))}

              {portfolio.trades.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="py-16 text-center text-slate-500"
                  >
                    Henüz sanal işlem yapılmadı.
                  </td>
                </tr>
              )}

            </tbody>

          </table>

        </div>

      </section>

      <section className={PANEL}>

        <h3 className="mb-4 font-semibold text-white">
          Portföy Ayarları
        </h3>

        <div className="flex flex-wrap items-end gap-4">

          <label className="block">
            <span className="mb-2 block text-xs text-slate-400">
              Yeni Başlangıç Bakiyesi ($)
            </span>

            <input
              type="number"
              min="1"
              value={startingBalance}
              onChange={(event) =>
                setStartingBalance(event.target.value)
              }
              className={INPUT}
            />
          </label>

          <button
            onClick={resetPortfolio}
            className="flex items-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-5 py-3 text-sm text-red-400"
          >
            <RefreshCw size={16} />
            Portföyü Sıfırla
          </button>

        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Portföy bu tarayıcının yerel depolama alanında
          saklanır. Tarayıcı verilerini silmek kayıtları
          kaldırabilir. İşlemleri tek sekmeden yönet.
          Simülasyon gerçek likiditeyi, işlem
          başarısızlıklarını veya satılabilirliği
          doğrulamaz.
        </p>

      </section>

    </div>
  );
}
