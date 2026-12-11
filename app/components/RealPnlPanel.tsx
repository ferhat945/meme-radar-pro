"use client";

import { useState, useRef } from "react";

import RealPositionPanel, {
  type PositionReconciliation,
} from "./RealPositionPanel";

type Props = {
  address: string | null;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
};

type Position = {
  mint: string;
  balance: string;
  knownCostSol: string;
  costBasisKnown: boolean;
  realizedCashFlowPnlSol: string;
  unknownSales: number;
  open: boolean;
};

type Trade = {
  orderId: string;
  mint: string;
  side: "buy" | "sell";
  signature: string;
  walletCashFlowSol: string;
  costBasisSol: string | null;
  realizedCashFlowPnlSol: string | null;
};

type Pnl = {
  reconciliation?: PositionReconciliation | null;
  reconciliationError?: string | null;
  success: boolean;
  address: string;
  verifiedCount: number;
  skippedCount: number;
  unknownSaleCount: number;
  unresolvedCount: number;
  totalNetworkFeesSol: string;
  failedTransactionFeesSol: string;
  knownRealizedCashFlowPnlSol: string;
  knownNetCashFlowPnlAfterFailedFeesSol: string;
  recordedHistoryComplete: boolean;
  positions: Position[];
  trades: Trade[];
  warnings: string[];
  updatedAt: number;
};

function formatSol(
  value: string | null | undefined
) {
  if (
    value === null ||
    value === undefined
  ) {
    return "Bilinmiyor";
  }

  const number = Number(value);

  if (!Number.isFinite(number)) {
    return "—";
  }

  return number.toLocaleString(
    "tr-TR",
    {
      maximumFractionDigits: 9,
    }
  ) + " SOL";
}

function pnlColor(
  value: string | null
) {
  if (value === null) {
    return "text-slate-400";
  }

  const number = Number(value);

  return number > 0
    ? "text-emerald-400"
    : number < 0
      ? "text-red-400"
      : "text-slate-300";
}

export default function RealPnlPanel({
  address,
  disabled,
  onBusyChange,
}: Props) {
  const [data, setData] =
    useState<Pnl | null>(null);

  const [busy, setBusy] =
    useState(false);

  const [error, setError] =
    useState("");

  const lock = useRef(false);

  const current =
    data?.address === address
      ? data
      : null;

  async function refresh() {
    if (
      !address ||
      disabled ||
      lock.current
    ) {
      return;
    }

    lock.current = true;

    setBusy(true);
    onBusyChange(true);

    setError("");
    setData(null);

    try {
      const response = await fetch(
        "/api/real-trading/pnl?address=" +
        encodeURIComponent(address),
        {
          cache: "no-store",

          signal:
            AbortSignal.timeout(180000),
        }
      );

      const result =
        await response.json();

      if (
        !response.ok ||
        result.success !== true ||
        result.address !== address ||
        !Array.isArray(result.positions) ||
        !Array.isArray(result.trades)
      ) {
        throw new Error(
          result.error ??
          "Kâr/zarar hesaplanamadı."
        );
      }

      setData(result);

    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Kâr/zarar bağlantısı başarısız."
      );

    } finally {
      lock.current = false;

      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <div className="mt-5 space-y-5 rounded-xl border border-slate-800 bg-slate-950 p-5">

      <div className="flex flex-wrap items-center justify-between gap-3">

        <div>
          <h2 className="text-lg font-semibold">
            Gerçek İşlem Performansı
          </h2>

          <p className="mt-1 text-xs text-slate-400">
            Kesinleşmiş işlemlerden FIFO nakit akışı hesabı
          </p>
        </div>

        <button
          type="button"
          disabled={
            busy ||
            disabled ||
            !address
          }
          onClick={() => void refresh()}
          className="rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-40"
        >
          {busy
            ? "Hesaplanıyor..."
            : "Performansı Hesapla"}
        </button>

      </div>

      {!address && (
        <p className="text-sm text-amber-400">
          Önce Phantom cüzdanını bağla.
        </p>
      )}

      {error && (
        <div className="break-words rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {current && (
        <>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">

            <div className="rounded-lg bg-slate-900 p-4">

              <p className="text-xs text-slate-400">
                Bilinen Gerçekleşmiş K/Z
              </p>

              <p className={
                "mt-2 text-xl font-bold " +
                pnlColor(
                  current.knownRealizedCashFlowPnlSol
                )
              }>
                {formatSol(
                  current.knownRealizedCashFlowPnlSol
                )}
              </p>

            </div>

            <div className="rounded-lg bg-slate-900 p-4">

              <p className="text-xs text-slate-400">
                Başarısız İşlem Ücretleri Sonrası
              </p>

              <p className={
                "mt-2 text-xl font-bold " +
                pnlColor(
                  current.knownNetCashFlowPnlAfterFailedFeesSol
                )
              }>
                {formatSol(
                  current.knownNetCashFlowPnlAfterFailedFeesSol
                )}
              </p>

            </div>

            <div className="rounded-lg bg-slate-900 p-4">

              <p className="text-xs text-slate-400">
                Toplam Ağ Ücreti
              </p>

              <p className="mt-2 text-xl font-bold text-amber-400">
                {formatSol(
                  current.totalNetworkFeesSol
                )}
              </p>

            </div>

            <div className="rounded-lg bg-slate-900 p-4">

              <p className="text-xs text-slate-400">
                Doğrulanmış İşlem
              </p>

              <p className="mt-2 text-xl font-bold">
                {current.verifiedCount}
              </p>

            </div>

          </div>

          {(
            current.unknownSaleCount > 0 ||
            current.skippedCount > 0 ||
            current.unresolvedCount > 0 ||
            !current.recordedHistoryComplete
          ) && (
            <div className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-400">
              Eksik veya maliyeti bilinmeyen işlemler
              bulunuyor. Gösterilen K/Z toplam
              portföy kârı değildir.
            </div>
          )}

          <RealPositionPanel
            reconciliation={current.reconciliation}
            error={current.reconciliationError}
          />

<h3 className="font-semibold">
            Kayıtlı Açık Pozisyonlar
          </h3>

          {current.positions.filter(
            (position) => position.open
          ).length === 0 && (
            <p className="text-sm text-slate-400">
              Kayıtlı açık pozisyon yok.
            </p>
          )}

          <div className="space-y-2">

            {current.positions
              .filter(
                (position) => position.open
              )
              .map((position) => (
                <div
                  key={position.mint}
                  className="space-y-2 rounded-lg bg-slate-900 p-4"
                >

                  <p className="break-all font-mono text-xs text-slate-400">
                    {position.mint}
                  </p>

                  <div className="flex justify-between text-sm">

                    <span>
                      Kayıtlı token miktarı
                    </span>

                    <span>
                      {position.balance}
                    </span>

                  </div>

                  <div className="flex justify-between text-sm">

                    <span>
                      Alış maliyeti
                    </span>

                    <span>
                      {position.costBasisKnown
                        ? formatSol(
                            position.knownCostSol
                          )
                        : "Bilinmiyor"}
                    </span>

                  </div>

                  <div className="flex justify-between text-sm">

                    <span>
                      Gerçekleşmiş K/Z
                    </span>

                    <span className={
                      pnlColor(
                        position.realizedCashFlowPnlSol
                      )
                    }>
                      {formatSol(
                        position.realizedCashFlowPnlSol
                      )}
                    </span>

                  </div>

                </div>
              ))}

          </div>

          <h3 className="font-semibold">
            Gerçekleşmiş İşlem Geçmişi
          </h3>

          <div className="max-h-96 space-y-2 overflow-auto">

            {current.trades.map((trade) => (
              <div
                key={trade.orderId}
                className="space-y-2 rounded-lg bg-slate-900 p-4 text-sm"
              >

                <div className="flex justify-between">

                  <span className={
                    trade.side === "buy"
                      ? "font-semibold text-emerald-400"
                      : "font-semibold text-red-400"
                  }>
                    {trade.side === "buy"
                      ? "ALIM"
                      : "SATIŞ"}
                  </span>

                  <span>
                    {formatSol(
                      trade.walletCashFlowSol
                    )}
                  </span>

                </div>

                <p className="break-all font-mono text-xs text-slate-400">
                  {trade.mint}
                </p>

                {trade.side === "sell" && (
                  <div className="flex justify-between">

                    <span>
                      Gerçekleşmiş K/Z
                    </span>

                    <span className={
                      pnlColor(
                        trade.realizedCashFlowPnlSol
                      )
                    }>
                      {formatSol(
                        trade.realizedCashFlowPnlSol
                      )}
                    </span>

                  </div>
                )}

                <a
                  href={
                    "https://solscan.io/tx/" +
                    encodeURIComponent(
                      trade.signature
                    )
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block text-xs text-cyan-400"
                >
                  Solscan İşlem Kaydı
                </a>

              </div>
            ))}

            {current.trades.length === 0 && (
              <p className="text-sm text-slate-400">
                Henüz gerçekleşmiş işlem yok.
              </p>
            )}

          </div>

          {current.warnings.map(
            (warning) => (
              <p
                key={warning}
                className="break-all text-xs text-amber-400"
              >
                {warning}
              </p>
            )
          )}

          <p className="text-xs text-slate-500">
            Son hesaplama:{" "}
            {new Date(
              current.updatedAt
            ).toLocaleString("tr-TR")}
          </p>

        </>
      )}

      <p className="text-xs text-amber-400">
        Hesaplama SOL cinsindendir. Hesap kiraları
        nakit akışına dahil olabilir. Dış transferler,
        güncel piyasa değeri ve gerçekleşmemiş kâr
        henüz doğrulanmamıştır.
      </p>

    </div>
  );
}