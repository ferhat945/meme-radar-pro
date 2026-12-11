
"use client";

import {
  useState,
  useRef,
  useEffect,
  useCallback,
} from "react";

import { signAndExecuteOrder, describeExecutionResult } from "./realTradingExecution";

type Props = {
  address: string | null;
  mint: string;
  amount: string;
  stale: boolean;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
};

type Order = {
  id: string;
  mint: string;
  side: "buy" | "sell";
  status: string;
  inAmount: string;
  outAmount: string;
  minimumOutAmount: string;
  signature: string | null;
  createdAt: number;
  expiresAt: number;
  error: string | null;
};

type Preparation = {
  success: boolean;
  error?: string;
  orderId?: string;
  transaction?: string;
  preparedOrder?: Order;
  preparationPassed?: boolean;
  simulationPassed?: boolean;
  impactPercent?: number | null;
  totalLatencyMs?: number;
  expiresAt?: number;
  warnings?: string[];

  safety?: {
    passed?: boolean;
    reasons?: string[];
    warnings?: string[];
  };

  simulation?: {
    passed?: boolean;
    reasons?: string[];
    warnings?: string[];
    feeLamports?: string | null;
    durationMs?: number;
  };

  reverseQuote?: {
    returnPercent: number;
    roundTripLossPercent: number;
    minimumOutAmount: string;
  } | null;
};

type History = {
  address: string;
  orders: Order[];
  confirmedCount: number;
  unresolvedCount: number;
  historyComplete: boolean;
};

function lamports(value: string) {
  const normalized = value.trim();

  if (!/^\d+(\.\d{1,9})?$/.test(normalized)) {
    return null;
  }

  const [whole, fraction = ""] =
    normalized.split(".");

  const result =
    BigInt(whole) * BigInt(1000000000) +
    BigInt(fraction.padEnd(9, "0"));

  if (
    result <= BigInt(0) ||
    result > BigInt("18446744073709551615")
  ) {
    return null;
  }

  return result.toString();
}

function sol(value?: string | null) {
  if (!value) return "—";

  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return "—";
  }

  return (
    (amount / 1000000000).toFixed(6) +
    " SOL"
  );
}

const STATUS: Record<string, string> = {
  prepared: "Hazırlandı",
  submitting: "Gönderiliyor",
  pending: "Onay bekliyor",
  confirmed: "Onaylandı",
  failed: "Başarısız",
  unknown: "Sonuç belirsiz",
  expired: "Süresi doldu",
};

export default function RealOrderPanel({
  address,
  mint,
  amount,
  stale,
  disabled,
  onBusyChange,
}: Props) {
  const [busy, setBusy] =
    useState(false);

  const [result, setResult] =
    useState<Preparation | null>(null);

  const [error, setError] =
    useState("");

  const [history, setHistory] =
    useState<History | null>(null);

  const [historyError, setHistoryError] =
    useState("");

  const [now, setNow] =
    useState(0);

  const [preparedFor, setPreparedFor] =
    useState("");

  const [signedOrder, setSignedOrder] =
    useState<string | null>(null);

  const [signing, setSigning] =
    useState(false);

  const lock = useRef(false);

  const identity =
    `${address}:${mint}:${amount}`;

  const currentResult =
    preparedFor === identity
      ? result
      : null;

  const currentHistory =
    history?.address === address
      ? history
      : null;

  const loadHistory = useCallback(async () => {
    if (!address) return;

    try {
      const response = await fetch(
        "/api/real-trading/history?address=" +
        encodeURIComponent(address),
        {
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        }
      );

      const data = await response.json();

      if (
        !response.ok ||
        data.success !== true ||
        data.address !== address ||
        !Array.isArray(data.orders)
      ) {
        throw new Error(
          "İşlem geçmişi alınamadı."
        );
      }

      setHistory(data);
      setHistoryError("");

    } catch {
      setHistoryError(
        "İşlem kayıtları doğrulanamadı."
      );
    }
  }, [address]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory();
    }, 0);

    return () => clearTimeout(timer);
  }, [loadHistory]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 500);

    return () => clearInterval(timer);
  }, []);

  async function prepare() {
    if (
      lock.current ||
      disabled ||
      stale
    ) {
      return;
    }

    const rawAmount = lamports(amount);

    if (!address || !mint || !rawAmount) {
      setError(
        "Cüzdan, token ve SOL tutarını kontrol et."
      );

      return;
    }

    if (
      !currentHistory ||
      !currentHistory.historyComplete ||
      currentHistory.unresolvedCount > 0 ||
      historyError
    ) {
      setError(
        "İşlem kayıtları kontrol edilmeden yeni işlem hazırlanamaz."
      );

      return;
    }

    lock.current = true;

    setBusy(true);
    onBusyChange(true);

    setError("");
    setResult(null);
    setSignedOrder(null);
    setPreparedFor(identity);

    try {
      const response = await fetch(
        "/api/real-trading/order",
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
          },

          body: JSON.stringify({
            address,
            mint,
            amount: rawAmount,
            side: "buy",
          }),

          cache: "no-store",

          signal: AbortSignal.timeout(35000),
        }
      );

      const data =
        await response.json() as Preparation;

      setResult(data);
      setNow(Date.now());

      if (
        !response.ok ||
        data.success !== true
      ) {
        setError(
          data.error ??
          "İşlem hazırlanamadı."
        );
      }

    } catch {
      setError(
        "İşlem hazırlama bağlantısı başarısız."
      );

    } finally {
      await loadHistory();

      lock.current = false;

      setBusy(false);
      onBusyChange(false);
    }
  }

  async function signPreparedOrder() {
    const prepared = currentResult;

    if (
      lock.current ||
      disabled ||
      stale ||
      !address ||
      !prepared?.success ||
      !prepared.orderId ||
      !prepared.transaction ||
      !prepared.expiresAt ||
      prepared.expiresAt <= Date.now() ||
      prepared.preparationPassed !== true ||
      prepared.simulation?.passed !== true ||
      prepared.safety?.passed !== true ||
      !currentHistory?.historyComplete ||
      currentHistory.unresolvedCount > 0 ||
      historyError ||
      signedOrder === prepared.orderId
    ) {
      return;
    }

    lock.current = true;

    setSigning(true);
    setBusy(true);
    onBusyChange(true);

    setError("");

    try {
      const executionResult = await signAndExecuteOrder({
        orderId: prepared.orderId,
        address,
        transaction: prepared.transaction,
        expiresAt: prepared.expiresAt,
      });

      if (!executionResult.blockchainConfirmed) {
        throw new Error(
          describeExecutionResult(executionResult)
        );
      }

      if (
        Date.now() >= prepared.expiresAt
      ) {
        throw new Error("ORDER_EXPIRED");
      }

      setSignedOrder(prepared.orderId);

    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Phantom imzalama başarısız."
      );

    } finally {
      lock.current = false;

      setSigning(false);
      setBusy(false);
      onBusyChange(false);
    }
  }

  const remaining =
    currentResult?.expiresAt
      ? Math.max(
          0,
          Math.ceil(
            (currentResult.expiresAt - now) /
            1000
          )
        )
      : 0;

  const reasons = [
    ...new Set([
      ...(currentResult?.warnings ?? []),
      ...(currentResult?.safety?.reasons ?? []),
      ...(currentResult?.simulation?.reasons ?? []),
    ]),
  ];

  return (
    <div className="mt-5 space-y-4">

      <button
        type="button"
        disabled={
          busy ||
          disabled ||
          stale ||
          !address ||
          !mint ||
          !currentHistory ||
          !currentHistory.historyComplete ||
          Boolean(historyError) ||
          currentHistory.unresolvedCount > 0
        }
        onClick={() => void prepare()}
        className="w-full rounded-lg bg-emerald-600 py-3 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
      >
        {busy
          ? "İşlem doğrulanıyor..."
          : "Gerçek Alımı Hazırla"}
      </button>

      {!address && (
        <p className="text-xs text-amber-400">
          Önce Phantom cüzdanını bağla.
        </p>
      )}

      {error && (
        <div className="rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {currentResult && (
        <div className="space-y-3 rounded-lg border border-slate-700 bg-slate-900 p-4">

          <p
            className={
              currentResult.success &&
              remaining > 0
                ? "font-semibold text-emerald-400"
                : "font-semibold text-amber-400"
            }
          >
            {currentResult.success
              ? remaining > 0
                ? "İşlem hazırlama başarılı"
                : "Hazırlanan işlemin süresi doldu"
              : "İşlem hazırlama başarısız"}
          </p>

          <div className="flex justify-between text-sm">
            <span>Güvenlik kontrolü</span>

            <span>
              {currentResult.safety?.passed
                ? "Başarılı"
                : "Doğrulanmadı"}
            </span>
          </div>

          <div className="flex justify-between text-sm">
            <span>Blockchain simülasyonu</span>

            <span>
              {currentResult.simulation?.passed
                ? "Başarılı"
                : "Doğrulanmadı"}
            </span>
          </div>

          <div className="flex justify-between text-sm">
            <span>Tahmini ağ ücreti</span>

            <span>
              {sol(
                currentResult.simulation?.feeLamports
              )}
            </span>
          </div>

          <div className="flex justify-between text-sm">
            <span>Minimum geri satış teklifi</span>

            <span>
              {sol(
                currentResult.reverseQuote?.minimumOutAmount
              )}
            </span>
          </div>

          <div className="flex justify-between text-sm">
            <span>Al-sat kaybı</span>

            <span className="text-amber-400">
              {currentResult.reverseQuote
                ? "%" +
                  currentResult.reverseQuote
                    .roundTripLossPercent
                    .toFixed(2)
                : "—"}
            </span>
          </div>

          <div className="flex justify-between text-sm">
            <span>Hazırlama süresi</span>

            <span>
              {currentResult.totalLatencyMs ?? "—"} ms
            </span>
          </div>

          <div className="flex justify-between text-sm">
            <span>Kalan süre</span>

            <span>{remaining} sn</span>
          </div>

          {reasons.map((reason) => (
            <p
              key={reason}
              className="text-xs text-red-400"
            >
              {reason}
            </p>
          ))}

        </div>
      )}

      {currentResult?.success &&
        currentResult.transaction &&
        remaining > 0 && (
          <button
            type="button"
            disabled={
              busy ||
              disabled ||
              stale ||
              signing ||
              currentResult.preparationPassed !== true ||
              currentResult.simulation?.passed !== true ||
              currentResult.safety?.passed !== true ||
              !currentHistory?.historyComplete ||
              currentHistory.unresolvedCount > 0 ||
              Boolean(historyError) ||
              signedOrder === currentResult.orderId
            }
            onClick={() => void signPreparedOrder()}
            className="w-full rounded-lg bg-violet-600 py-3 font-semibold text-white hover:bg-violet-500 disabled:opacity-40"
          >
            {signing
              ? "Phantom onayı bekleniyor..."
              : signedOrder === currentResult.orderId
                ? "Phantom imzalama başarılı"
                : "Phantom ile Alımı Onayla"}
          </button>
        )}

      {signedOrder &&
        signedOrder === currentResult?.orderId && (
          <div className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-400">
            Phantom imzalama başarılı.
            İşlem blockchain ağına gönderilmedi.
          </div>
        )}

      <p className="text-xs text-amber-400">
        İmzalama test modu.
        Gerçek para gönderimi kapalıdır.
      </p>

      <div className="rounded-lg border border-slate-800 p-4">

        <div className="flex items-center justify-between">
          <h3 className="font-semibold">
            İşlem Kayıtları
          </h3>

          <button
            type="button"
            disabled={busy || !address}
            onClick={() => void loadHistory()}
            className="rounded border border-slate-700 px-3 py-1 text-xs disabled:opacity-40"
          >
            Yenile
          </button>
        </div>

        {historyError && (
          <p className="mt-3 text-xs text-red-400">
            {historyError}
          </p>
        )}

        {currentHistory &&
          currentHistory.unresolvedCount > 0 && (
            <p className="mt-3 text-sm text-red-400">
              Sonucu belirsiz işlem var.
              Yeni işlem hazırlama durduruldu.
            </p>
          )}

        <p className="mt-3 text-xs text-slate-400">
          Blockchain onaylı işlem:{" "}
          {currentHistory?.confirmedCount ?? "—"}
        </p>

        <div className="mt-3 max-h-64 space-y-2 overflow-auto">

          {currentHistory?.orders.map((order) => {
            const status =
              order.status === "prepared" &&
              now >= order.expiresAt
                ? "expired"
                : order.status;

            return (
              <div
                key={order.id}
                className="rounded-lg bg-slate-900 p-3 text-xs"
              >
                <div className="flex justify-between">
                  <span>
                    {order.side === "buy"
                      ? "ALIM"
                      : "SATIŞ"}
                  </span>

                  <span>
                    {STATUS[status] ?? status}
                  </span>
                </div>

                <p className="mt-2 break-all font-mono text-slate-400">
                  {order.mint}
                </p>

                {order.side === "buy" && (
                  <p className="mt-2">
                    {sol(order.inAmount)}
                  </p>
                )}

                <p className="mt-2 text-slate-500">
                  {new Date(
                    order.createdAt
                  ).toLocaleString("tr-TR")}
                </p>

                {order.signature && (
                  <a
                    href={
                      "https://solscan.io/tx/" +
                      encodeURIComponent(order.signature)
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 block text-cyan-400"
                  >
                    Solscan işlem kaydı
                  </a>
                )}
              </div>
            );
          })}

          {currentHistory?.orders.length === 0 && (
            <p className="text-xs text-slate-500">
              Henüz işlem kaydı yok.
            </p>
          )}

        </div>
      </div>
    </div>
  );
}
