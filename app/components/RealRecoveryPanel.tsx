"use client";

import { useState, useRef } from "react";

type Props = {
  address: string | null;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
};

type Order = {
  id: string;
  mint: string;
  side: "buy" | "sell";
  status: string;
  signature: string | null;
  createdAt: number;
};

const UNRESOLVED = new Set([
  "submitting",
  "pending",
  "unknown",
]);

const STATUS: Record<string, string> = {
  submitting: "Gönderiliyor",
  pending: "Onay bekleniyor",
  unknown: "Sonuç belirsiz",
  confirmed: "Kesinleşti",
  failed: "Başarısız",
};

const ERRORS: Record<string, string> = {
  SUBMISSION_STILL_IN_PROGRESS:
    "İşlem hâlâ gönderim aşamasında. Bir süre sonra tekrar kontrol et.",

  SIGNATURE_UNAVAILABLE:
    "İşlem imzası bulunamadı. Manuel inceleme gerekiyor.",

  RECOVERY_IN_PROGRESS:
    "Bu işlem zaten kontrol ediliyor.",

  RECOVERY_FAILED:
    "Blockchain sorgusu başarısız. İşlem kilidi korunuyor.",

  ORDER_NOT_FOUND:
    "İşlem kaydı bulunamadı.",

  ORDER_NOT_SUBMITTED:
    "Bu işlem henüz blockchain ağına gönderilmemiş.",
};

async function readOrders(
  address: string
): Promise<Order[]> {
  const response = await fetch(
    "/api/real-trading/history?address=" +
    encodeURIComponent(address),
    {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    }
  );

  const data = await response.json();

  if (
    !response.ok ||
    data.success !== true ||
    data.address !== address ||
    data.historyComplete !== true ||
    !Array.isArray(data.orders)
  ) {
    throw new Error(
      "İşlem geçmişi tam olarak doğrulanamadı."
    );
  }

  const source = Array.isArray(
    data.unresolvedOrders
  )
    ? data.unresolvedOrders
    : data.orders;

  const orders = source.filter(
    (order: Order) =>
      UNRESOLVED.has(order.status)
  ) as Order[];

  if (
    !Number.isInteger(data.unresolvedCount) ||
    orders.length !== data.unresolvedCount
  ) {
    throw new Error(
      "Sonuçlanmamış işlem listesi eksik."
    );
  }

  return orders;
}

export default function RealRecoveryPanel({
  address,
  disabled,
  onBusyChange,
}: Props) {
  const [snapshot, setSnapshot] =
    useState<{
      address: string;
      orders: Order[];
    } | null>(null);

  const [busy, setBusy] =
    useState(false);

  const [error, setError] =
    useState("");

  const [message, setMessage] =
    useState("");

  const lock = useRef(false);

  const currentSnapshot =
    snapshot?.address === address
      ? snapshot
      : null;

  const orders =
    currentSnapshot?.orders ?? [];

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

  async function refresh() {
    if (
      !address ||
      disabled ||
      lock.current
    ) {
      return;
    }

    begin();

    try {
      const records =
        await readOrders(address);

      setSnapshot({
        address,
        orders: records,
      });

      setMessage(
        records.length === 0
          ? "Sonucu belirsiz işlem bulunmuyor."
          : `${records.length} işlem kontrol bekliyor.`
      );

    } catch (error) {
      setSnapshot(null);

      setError(
        error instanceof Error
          ? error.message
          : "İşlem kayıtları alınamadı."
      );

    } finally {
      finish();
    }
  }

  async function recover(order: Order) {
    if (
      !address ||
      disabled ||
      lock.current ||
      !UNRESOLVED.has(order.status)
    ) {
      return;
    }

    begin();

    try {
      const response = await fetch(
        "/api/real-trading/recover",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            address,
            orderId: order.id,
          }),

          cache: "no-store",

          signal:
            AbortSignal.timeout(20000),
        }
      );

      const data = await response.json();

      if (
        !response.ok ||
        data.success !== true
      ) {
        throw new Error(
          ERRORS[data.error] ??
          data.error ??
          "İşlem doğrulanamadı."
        );
      }

      const records =
        await readOrders(address);

      setSnapshot({
        address,
        orders: records,
      });

      if (data.status === "confirmed") {
        setMessage(
          "İşlem blockchain üzerinde kesinleşti."
        );

      } else if (data.status === "failed") {
        setMessage(
          "Blockchain işlemin başarısız olduğunu doğruladı. Ağ ücreti kesilmiş olabilir."
        );

      } else {
        setMessage(
          "İşlem henüz kesinleşmedi. Yeniden gönderim yapılmadı."
        );
      }

      if (
        (
          data.status === "confirmed" ||
          data.status === "failed"
        ) &&
        data.walletLockReleased === false
      ) {
        setError(
          "İşlem sonuçlandı ancak cüzdan kilidi kaldırılamadı. Manuel inceleme gerekiyor."
        );
      }

    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Blockchain sorgusu başarısız."
      );

    } finally {
      finish();
    }
  }

  return (
    <div className="mt-5 space-y-4 rounded-xl border border-slate-800 bg-slate-950 p-5">

      <div className="flex flex-wrap items-center justify-between gap-3">

        <div>
          <h2 className="text-lg font-semibold">
            İşlem Kurtarma
          </h2>

          <p className="mt-1 text-xs text-slate-400">
            Sonuçlanmamış blockchain işlemlerini doğrula.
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
            ? "Kontrol ediliyor..."
            : "İşlemleri Kontrol Et"}
        </button>

      </div>

      {!address && (
        <p className="text-sm text-amber-400">
          Önce Phantom cüzdanını bağla.
        </p>
      )}

      {address && !currentSnapshot && (
        <p className="text-sm text-slate-400">
          İşlem durumunu görmek için kontrol butonuna bas.
        </p>
      )}

      {currentSnapshot &&
        orders.length === 0 && (
          <div className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-400">
            Sonucu belirsiz işlem bulunmuyor.
          </div>
        )}

      {orders.length > 0 && (
        <div className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-400">
          {orders.length} işlem kesinleşme bekliyor.
          Yeni işlem göndermeden önce mevcut işlemleri doğrula.
        </div>
      )}

      <div className="space-y-3">

        {orders.map((order) => (
          <div
            key={order.id}
            className="space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-4"
          >

            <div className="flex justify-between text-sm">

              <span className={
                order.side === "buy"
                  ? "font-semibold text-emerald-400"
                  : "font-semibold text-red-400"
              }>
                {order.side === "buy"
                  ? "ALIM"
                  : "SATIŞ"}
              </span>

              <span className="text-amber-400">
                {STATUS[order.status] ??
                  order.status}
              </span>

            </div>

            <p className="break-all font-mono text-xs text-slate-400">
              {order.mint}
            </p>

            <p className="text-xs text-slate-500">
              {new Date(
                order.createdAt
              ).toLocaleString("tr-TR")}
            </p>

            {order.signature && (
              <a
                href={
                  "https://solscan.io/tx/" +
                  encodeURIComponent(
                    order.signature
                  )
                }
                target="_blank"
                rel="noopener noreferrer"
                className="block text-xs text-cyan-400"
              >
                Solscan Üzerinde İncele
              </a>
            )}

            {!order.signature && (
              <p className="text-xs text-red-400">
                İşlem imzası bulunamadı.
                Manuel inceleme gerekiyor.
              </p>
            )}

            <button
              type="button"
              disabled={
                busy ||
                disabled ||
                !order.signature
              }
              onClick={() =>
                void recover(order)
              }
              className="w-full rounded-lg bg-cyan-700 py-2 text-sm font-semibold text-white hover:bg-cyan-600 disabled:opacity-40"
            >
              Blockchain Durumunu Doğrula
            </button>

          </div>
        ))}

      </div>

      {error && (
        <div className="break-words rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-lg bg-slate-800 p-3 text-sm text-slate-200">
          {message}
        </div>
      )}

      <p className="text-xs text-slate-500">
        Bu panel yalnızca mevcut işlemleri sorgular.
        Yeni işlem oluşturmaz, para göndermez ve
        işlemleri otomatik olarak tekrarlamaz.
      </p>

    </div>
  );
}
