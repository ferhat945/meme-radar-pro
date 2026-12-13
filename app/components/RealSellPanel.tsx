
"use client";

import { useState, useRef } from "react";

import { signAndExecuteOrder } from "./realTradingExecution";
import { signJupiterTransaction } from "./realTradingSigner";

type Props = {
  address: string | null;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
};

type Holding = {
  mint: string;
  rawAmount: string;
  decimals: number;
  amount: string;
  tokenProgram: string;
  accountCount: number;
  frozen: boolean;
};

type WalletBalance = {
  success: boolean;
  address: string;
  holdings: Holding[];
  holdingsComplete: boolean;
  observedAt: number;
};

type SellOrder = {
  success: boolean;
  simulationOnly?: boolean;
  executionEnabled?: boolean;
  totalLatencyMs?: number;
  error?: string;
  orderId?: string;
  transaction?: string;
  preparationPassed?: boolean;
  simulationPassed?: boolean;
  simulation?: {
    passed?: boolean;
    reasons?: string[];
  };
  address?: string;
  mint?: string;
  side?: string;
  inAmount?: string;
  outAmount?: string;
  minimumOutAmount?: string;
  impactPercent?: number | null;
  expiresAt?: number;
  warnings?: string[];
};

const SOL_MINT =
  "So11111111111111111111111111111111111111112";

const ZERO = BigInt(0);

function getCurrentTime(): number {
  return Date.now();
}

function formatRaw(
  raw: string,
  decimals: number
) {
  if (!decimals) return raw;

  const value = raw.padStart(
    decimals + 1,
    "0"
  );

  const whole = value.slice(
    0,
    -decimals
  );

  const fraction = value
    .slice(-decimals)
    .replace(/0+$/, "");

  return fraction
    ? `${whole}.${fraction}`
    : whole;
}

function formatSol(raw?: string) {
  if (!raw || !/^\d+$/.test(raw)) {
    return "—";
  }

  return formatRaw(raw, 9) + " SOL";
}

function calculateAmount(
  holding: Holding,
  percent: number
) {
  if (
    ![25, 50, 75, 100].includes(percent) ||
    !/^\d+$/.test(holding.rawAmount)
  ) {
    return "0";
  }

  const balance = BigInt(holding.rawAmount);

  if (
    balance <= BigInt(0) ||
    balance > BigInt("18446744073709551615")
  ) {
    return "0";
  }

  return (
    balance *
    BigInt(percent) /
    BigInt(100)
  ).toString();
}

export default function RealSellPanel({
  address,
  disabled,
  onBusyChange,
}: Props) {
  const [balance, setBalance] =
    useState<WalletBalance | null>(null);

  const [selectedMint, setSelectedMint] =
    useState("");

  const [percent, setPercent] =
    useState(100);

  const [busy, setBusy] =
    useState(false);

  const [error, setError] =
    useState("");

  const [message, setMessage] =
    useState("");

  const [order, setOrder] =
    useState<SellOrder | null>(null);

  const [liveMode, setLiveMode] = useState(false);

  const [signedOrder, setSignedOrder] =
    useState<string | null>(null);

  const lock = useRef(false);

  const currentBalance =
    balance?.address === address
      ? balance
      : null;

  const holdings =
    currentBalance?.holdings.filter(
      (item) => item.mint !== SOL_MINT
    ) ?? [];

  const selected =
    holdings.find(
      (item) => item.mint === selectedMint
    ) ?? null;

  const rawAmount = selected
    ? calculateAmount(selected, percent)
    : "0";

  const currentOrder =
    order?.address === address &&
    order?.mint === selectedMint &&
    order?.inAmount === rawAmount &&
    order?.side === "sell"
      ? order
      : null;

  function resetOrder() {
    setOrder(null);
    setSignedOrder(null);
    setError("");
    setMessage("");
  }

  function begin() {
    lock.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    setMessage("");
  }

  function finish() {
    lock.current = false;
    setBusy(false);
    onBusyChange(false);
  }

  async function fetchBalance(
    wallet: string
  ): Promise<WalletBalance> {
    const response = await fetch(
      "/api/real-trading/balance?address=" +
      encodeURIComponent(wallet) +
      "&holdings=true",
      {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      }
    );

    const data = await response.json();

    if (
      !response.ok ||
      data.success !== true ||
      data.address !== wallet ||
      data.holdingsComplete !== true ||
      !Array.isArray(data.holdings)
    ) {
      throw new Error(
        "Cüzdan bakiyeleri tam olarak doğrulanamadı."
      );
    }

    for (const item of data.holdings) {
      if (
        typeof item.mint !== "string" ||
        typeof item.rawAmount !== "string" ||
        !/^\d+$/.test(item.rawAmount) ||
        !Number.isInteger(item.decimals) ||
        item.decimals < 0 ||
        item.decimals > 255 ||
        typeof item.frozen !== "boolean"
      ) {
        throw new Error(
          "Geçersiz token bakiyesi."
        );
      }
    }

    return data as WalletBalance;
  }

  async function checkHistory(
    wallet: string
  ) {
    const response = await fetch(
      "/api/real-trading/history?address=" +
      encodeURIComponent(wallet),
      {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }
    );

    const data = await response.json();

    if (
      !response.ok ||
      data.success !== true ||
      data.address !== wallet ||
      data.historyComplete !== true ||
      data.unresolvedCount !== 0
    ) {
      throw new Error(
        "İşlem geçmişi doğrulanamadı veya sonuçlanmamış işlem var."
      );
    }
  }

  async function refreshBalance() {
    if (
      !address ||
      disabled ||
      lock.current
    ) {
      return;
    }

    resetOrder();
    begin();

    try {
      const data = await fetchBalance(address);

      setBalance(data);

      setMessage(
        "Cüzdan bakiyeleri güncellendi."
      );

    } catch (error) {
      setBalance(null);

      setError(
        error instanceof Error
          ? error.message
          : "Bakiye alınamadı."
      );

    } finally {
      finish();
    }
  }

  async function prepareSell() {
    if (
      !address ||
      !selected ||
      selected.frozen ||
      disabled ||
      lock.current ||
      BigInt(rawAmount) <= ZERO
    ) {
      return;
    }

    resetOrder();
    begin();

    try {
      const [, latestBalance] =
        await Promise.all([
          checkHistory(address),
          fetchBalance(address),
        ]);

      setBalance(latestBalance);

      const latestHolding =
        latestBalance.holdings.find(
          (item) =>
            item.mint === selectedMint
        );

      if (
        !latestHolding ||
        latestHolding.frozen
      ) {
        throw new Error(
          "Token bakiyesi bulunamadı veya dondurulmuş."
        );
      }

      if (
        latestHolding.rawAmount !==
          selected.rawAmount ||
        latestHolding.decimals !==
          selected.decimals
      ) {
        throw new Error(
          "Token bakiyesi değişti. Satış miktarını yeniden kontrol et."
        );
      }

      const sellAmount =
        calculateAmount(
          latestHolding,
          percent
        );

      if (
        BigInt(sellAmount) <= ZERO ||
        BigInt(sellAmount) >
          BigInt(latestHolding.rawAmount) ||
        BigInt(sellAmount) >
          BigInt("18446744073709551615")
      ) {
        throw new Error(
          "Geçersiz satış miktarı."
        );
      }

      const response = await fetch(
        "/api/real-trading/order",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            address,
            mint: selectedMint,
            amount: sellAmount,
            side: "sell",
            mode: liveMode ? "live" : "signature-test",
          }),

          cache: "no-store",

          signal:
            AbortSignal.timeout(35000),
        }
      );

      if (response.status === 429) {
        throw new Error(
          "Jupiter istek sinirina ulasildi. Biraz bekleyip yeniden dene."
        );
      }

      const data =
        await response.json() as SellOrder;

      if (
        !response.ok ||
        data.success !== true
      ) {
        throw new Error(
          data.error ??
          "Jupiter satış işlemi hazırlanamadı."
        );
      }

      if (
        data.address !== address ||
        data.mint !== selectedMint ||
        data.side !== "sell" ||
        data.simulationOnly !== !liveMode ||
        data.executionEnabled !== liveMode ||
        data.inAmount !== sellAmount ||
        !data.orderId ||
        !data.transaction ||
        data.preparationPassed !== true ||
        data.simulationPassed !== true ||
        !data.expiresAt ||
        data.expiresAt <= getCurrentTime() ||
        !data.minimumOutAmount ||
        !/^\d+$/.test(data.minimumOutAmount) ||
        BigInt(data.minimumOutAmount) <= ZERO
      ) {
        throw new Error(
          "Satış işlemi doğrulanamadı."
        );
      }

      setOrder(data);

      if (getCurrentTime() >= data.expiresAt) {
        throw new Error("ORDER_EXPIRED");
      }

      setMessage(
        "Phantom imzasi bekleniyor..."
      );

      if (liveMode) {
        if (!window.confirm(
          "GERCEK SATIS: Tokenlar blockchain uzerinde satilsin mi?"
        )) {
          throw new Error("USER_CANCELLED");
        }

        const execution = await signAndExecuteOrder({
          orderId: data.orderId,
          address,
          transaction: data.transaction,
          expiresAt: data.expiresAt,
        });

        if (!execution.blockchainConfirmed) {
          throw new Error(
            execution.error ?? "EXECUTION_UNVERIFIED_DO_NOT_RETRY"
          );
        }
      } else {
        await signJupiterTransaction(
          data.transaction,
          address
        );
      }

      if (getCurrentTime() >= data.expiresAt) {
        throw new Error("ORDER_EXPIRED");
      }

      setSignedOrder(data.orderId);

      setMessage(
        "Phantom imzalama basarili. Satis blockchain agina gonderilmedi."
      );

    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Satış hazırlama başarısız."
      );

    } finally {
      finish();
    }
  }


  return (
    <div className="mt-5 space-y-4 rounded-xl border border-slate-800 bg-slate-950 p-5">

      <label className="flex items-center gap-2 text-xs text-amber-300">
        <input
          type="checkbox"
          checked={liveMode}
          disabled={busy}
          onChange={(event) => {
            setLiveMode(event.target.checked);
            resetOrder();
          }}
        />
        Gercek satis modu (varsayilan kapali)
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3">

        <div>
          <h2 className="text-lg font-semibold">
            Gerçek Satış
          </h2>

          <p className="mt-1 text-xs text-slate-400">
            Phantom cüzdanındaki gerçek token bakiyeleri
          </p>
        </div>

        <button
          type="button"
          disabled={
            busy ||
            disabled ||
            !address
          }
          onClick={() =>
            void refreshBalance()
          }
          className="rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-40"
        >
          {busy
            ? "Kontrol ediliyor..."
            : "Bakiyeleri Yenile"}
        </button>

      </div>

      {!address && (
        <p className="text-sm text-amber-400">
          Önce Phantom cüzdanını bağla.
        </p>
      )}

      {address && !currentBalance && (
        <p className="text-sm text-slate-400">
          Coinlerini görmek için Bakiyeleri Yenile butonuna bas.
        </p>
      )}

      {currentBalance &&
        holdings.length === 0 && (
          <p className="text-sm text-slate-400">
            Cüzdanında listelenebilir token bulunmuyor.
          </p>
        )}

      {holdings.length > 0 && (
        <div className="max-h-80 space-y-2 overflow-auto">

          {holdings.map((holding) => (
            <div
              key={holding.mint}
              className={
                "rounded-lg border p-3 " +
                (
                  selectedMint === holding.mint
                    ? "border-cyan-500 bg-cyan-500/5"
                    : "border-slate-800 bg-slate-900"
                )
              }
            >

              <div className="flex items-center justify-between gap-3">

                <div className="min-w-0">

                  <p className="font-mono text-sm">
                    {holding.mint.slice(0, 8)}
                    ...
                    {holding.mint.slice(-6)}
                  </p>

                  <p className="mt-1 break-all text-sm font-semibold">
                    {holding.amount}
                  </p>

                  {holding.frozen && (
                    <p className="text-xs text-red-400">
                      Dondurulmuş token hesabı
                    </p>
                  )}

                </div>

                <button
                  type="button"
                  disabled={
                    busy ||
                    disabled ||
                    holding.frozen
                  }
                  onClick={() => {
                    resetOrder();
                    setSelectedMint(
                      holding.mint
                    );
                    setPercent(100);
                  }}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs hover:bg-slate-700 disabled:opacity-40"
                >
                  {selectedMint === holding.mint
                    ? "Seçildi"
                    : "Sat"}
                </button>

              </div>

              <p className="mt-2 break-all font-mono text-xs text-slate-500">
                {holding.mint}
              </p>

            </div>
          ))}

        </div>
      )}

      {selected && (
        <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-900 p-4">

          <h3 className="font-semibold">
            Satış Miktarı
          </h3>

          <div className="flex justify-between text-sm">

            <span className="text-slate-400">
              Mevcut bakiye
            </span>

            <span>
              {selected.amount}
            </span>

          </div>

          <div className="grid grid-cols-4 gap-2">

            {[25, 50, 75, 100].map(
              (value) => (
                <button
                  key={value}
                  type="button"
                  disabled={
                    busy || disabled
                  }
                  onClick={() => {
                    resetOrder();
                    setPercent(value);
                  }}
                  className={
                    "rounded-lg py-2 text-sm font-semibold disabled:opacity-40 " +
                    (
                      percent === value
                        ? "bg-red-600 text-white"
                        : "bg-slate-800 text-slate-300"
                    )
                  }
                >
                  %{value}
                </button>
              )
            )}

          </div>

          <div className="rounded-lg bg-slate-950 p-3">

            <p className="text-xs text-slate-400">
              Satılacak token miktarı
            </p>

            <p className="mt-1 break-all text-xl font-semibold">
              {formatRaw(
                rawAmount,
                selected.decimals
              )}
            </p>

          </div>

          <p className="text-xs text-amber-400">
            Sadece imza testi. Gercek satis yapilmaz.
          </p>

          <button
            type="button"
            disabled={
              busy ||
              disabled ||
              selected.frozen ||
              BigInt(rawAmount) <= ZERO
            }
            onClick={() =>
              void prepareSell()
            }
            className="w-full rounded-lg bg-red-600 py-3 font-semibold text-white hover:bg-red-500 disabled:opacity-40"
          >
            {busy
              ? "İşlem kontrol ediliyor..."
              : "Hizli Sat (Imza Testi)"}
          </button>

        </div>
      )}

      {currentOrder && (
        <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-900 p-4">

          <h3 className="font-semibold text-emerald-400">
            Jupiter Satis Teklifi - Test
          </h3>

          <div className="flex justify-between text-sm">

            <span>
              Beklenen SOL
            </span>

            <span className="text-emerald-400">
              {formatSol(
                currentOrder.outAmount
              )}
            </span>

          </div>

          <div className="flex justify-between text-sm">

            <span>
              Minimum SOL teklifi
            </span>

            <span>
              {formatSol(
                currentOrder.minimumOutAmount
              )}
            </span>

          </div>

          <div className="flex justify-between text-sm">

            <span>
              Fiyat etkisi
            </span>

            <span className="text-amber-400">
              {typeof currentOrder.impactPercent
                === "number"
                ? "%" +
                  currentOrder.impactPercent
                    .toFixed(2)
                : "—"}
            </span>

          </div>

          <div className="flex justify-between text-sm">

            <span>
              Blockchain simülasyonu
            </span>

            <span className="text-emerald-400">
              Başarılı
            </span>

          </div>

          {currentOrder.warnings?.map(
            (warning, index) => (
              <p
                key={index}
                className="text-xs text-amber-400"
              >
                {warning}
              </p>
            )
          )}

          <p className="text-xs text-slate-400">
            Teklifin geçerlilik sonu:{" "}
            {currentOrder.expiresAt
              ? new Date(
                  currentOrder.expiresAt
                ).toLocaleTimeString("tr-TR")
              : "—"}
          </p>

          <p className="text-sm text-amber-400">
            {signedOrder === currentOrder.orderId
              ? "Phantom imzasi basarili - ag gonderimi yok"
              : "Yeni teklif icin Hizli Sat butonunu kullan."}
          </p>

        </div>
      )}

      {error && (
        <div className="break-words rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-400">
          {message}
        </div>
      )}

      <p className="text-xs text-amber-400">
        Test modu: Gerçek satış gönderimi kapalıdır.
        Jupiter teklifi kesinleşmiş satış anlamına gelmez.
        Ağ ücretleri net SOL tutarını değiştirebilir.
      </p>

    </div>
  );
}

