
"use client";

import {
  useState,
  useRef,
  useEffect,
  useCallback,
} from "react";

import { signAndExecuteOrder } from "./realTradingExecution";
import { signJupiterTransaction } from "./realTradingSigner";

type Props = {
  address: string | null;
  mint: string;
  amount: string;
  stale: boolean;
  balanceSol: number | null;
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
  simulationOnly?: boolean;
  executionEnabled?: boolean;
  address?: string;
  mint?: string;
  side?: string;
  inAmount?: string;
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

const COMPACT_WARNINGS: Record<string, string> = {
  "PRICE_IMPACT_TOO_HIGH": "Alış fiyat etkisi yüksek",
  "BUY_IMPACT_TOO_HIGH": "Alış fiyat etkisi yüksek",
  "SELL_IMPACT_TOO_HIGH": "Satış fiyat etkisi yüksek",
  "SELL_IMPACT_UNSAFE": "Satış fiyat etkisi yüksek",
  "ROUND_TRIP_LOSS_TOO_HIGH": "Al-sat kaybı yüksek",
  "HOLDER_ANALYSIS_PARTIAL": "Cüzdan analizi kısmi",
  "POOL_EXCLUSION_INCOMPLETE": "Havuz ayrımı eksik",
  "SELLABILITY_NOT_GUARANTEED": "Satış garantisi yok"
};

export default function RealOrderPanel({
  address,
  mint,
  amount,
  stale,
  balanceSol,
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

  const [liveMode, setLiveMode] = useState(false);

  const [signedOrder, setSignedOrder] =
    useState<string | null>(null);

  const [signing, setSigning] =
    useState(false);

  const lock = useRef(false);

  const identity =
    `${address}:${mint}:${amount}:${liveMode}`;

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

    if (balanceSol === null || Number(amount) + 0.005 > balanceSol) {
      setError("Bakiye yetersiz veya güncel değil. En az 0.005 SOL rezerv bırak.");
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
            mode: liveMode ? "live" : "signature-test",
          }),

          cache: "no-store",

          signal: AbortSignal.timeout(35000),
        }
      );

      const data =
        await response.json() as Preparation;

      setResult(data);
      setNow(Date.now());

      if (!response.ok || data.success !== true) {
        throw new Error(data.error ?? "İşlem hazırlanamadı.");
      }
      if (data.simulationOnly !== true || data.executionEnabled !== false ||
          data.address !== address || data.mint !== mint || data.side !== "buy" ||
          data.inAmount !== rawAmount || !data.orderId || !data.transaction ||
          !data.expiresAt || data.expiresAt <= Date.now() ||
          data.preparationPassed !== true || data.simulation?.passed !== true ||
          data.safety?.passed !== true || !data.reverseQuote) {
        throw new Error("İşlem doğrulanamadı veya süresi doldu.");
      }
      const loss = data.reverseQuote.roundTripLossPercent;

      if (!Number.isFinite(loss)) {
        throw new Error("Kayip orani dogrulanamadi.");
      }

      if (
        data.simulationOnly !== !liveMode ||
        data.executionEnabled !== liveMode
      ) {
        throw new Error("ORDER_MODE_MISMATCH");
      }

      if (Date.now() >= data.expiresAt) {
        throw new Error("ORDER_EXPIRED");
      }

      setSigning(true);

      if (liveMode) {
        if (!window.confirm(
          "GERCEK ALIS: SOL harcanacak. Phantom ile onayliyor musun?"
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

      setSignedOrder(data.orderId);
    } catch (error) {
      setError(error instanceof Error ? error.message : "İşlem başarısız.");
    } finally {
      setSigning(false);
      onBusyChange(false);

      try {
        await loadHistory();
      } finally {
        lock.current = false;
        setBusy(false);
      }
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

  const allWarnings = [
    ...new Set([
      ...(currentResult?.warnings ?? []),
      ...(currentResult?.safety?.warnings ?? []),
      ...(currentResult?.simulation?.warnings ?? []),
    ]),
  ];

  const hasRisk =
    allWarnings.length > 0 ||
    (currentResult?.reverseQuote?.roundTripLossPercent ?? 0) > 3;

  const reasons = [
    ...new Set([
      ...(currentResult?.safety?.reasons ?? []),
      ...(currentResult?.simulation?.reasons ?? []),
    ]),
  ];

  return (
    <div className="mt-2 space-y-2">
      <label className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-slate-900 p-3 text-xs text-amber-300">
        <input
          type="checkbox"
          checked={liveMode}
          disabled={busy}
          onChange={(event) => {
            setLiveMode(event.target.checked);
            setSignedOrder(null);
          }}
        />
        Gerçek alış modu
        (varsayılan kapalı)
      </label>

      <p className="text-xs text-amber-400">
        Sadece imza testi. Riskli teklifler de test edilebilir.
        Ag gonderimi yapilmaz.
      </p>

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
        className="w-full rounded-lg bg-emerald-600 py-1.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
      >
        {signing ? "Phantom onayı bekleniyor..." : busy
          ? "Teklif ve simülasyon kontrol ediliyor..."
          : "Hızlı Al (İmza Testi)"}
      </button>

      {!address && (
        <p className="text-xs text-amber-400">
          Önce Phantom cüzdanını bağla.
        </p>
      )}

      {error && (
        <div className="rounded-lg bg-red-500/10 p-2 text-xs text-red-400">
          {error}
        </div>
      )}

      {currentResult && (
        <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 rounded-lg border border-slate-700 bg-slate-900 p-2">

          <p
            className={
              currentResult.success &&
              remaining > 0 &&
              !hasRisk
                ? "col-span-full text-sm font-semibold text-emerald-400"
                : "col-span-full text-sm font-semibold text-amber-400"
            }
          >
            {currentResult.success
              ? remaining > 0
                ? hasRisk
                  ? "Riskli teklif - sadece imza testi"
                  : "Islem hazirlama basarili"
                : "Hazırlanan işlemin süresi doldu"
              : "İşlem hazırlama başarısız"}
          </p>

          <div className="flex justify-between gap-2 text-xs">
            <span>Güvenlik kontrolü</span>

            <span>
              {currentResult.safety?.passed
                ? hasRisk
                  ? "Riskli - test izni"
                  : "Test kontrolu gecti"
                : "Dogrulanmadi"}
            </span>
          </div>

          <div className="flex justify-between gap-2 text-xs">
            <span>Blockchain simülasyonu</span>

            <span>
              {currentResult.simulation?.passed
                ? "Başarılı"
                : "Doğrulanmadı"}
            </span>
          </div>

          <div className="flex justify-between gap-2 text-xs">
            <span>Tahmini ağ ücreti</span>

            <span>
              {sol(
                currentResult.simulation?.feeLamports
              )}
            </span>
          </div>

          <div className="flex justify-between gap-2 text-xs">
            <span>Minimum geri satış teklifi</span>

            <span>
              {sol(
                currentResult.reverseQuote?.minimumOutAmount
              )}
            </span>
          </div>

          <div className="flex justify-between gap-2 text-xs">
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

          <div className="flex justify-between gap-2 text-xs">
            <span>Hazırlama süresi</span>

            <span>
              {currentResult.totalLatencyMs ?? "—"} ms
            </span>
          </div>

          <div className="flex justify-between gap-2 text-xs">
            <span>Kalan süre</span>

            <span>{remaining} sn</span>
          </div>

          {allWarnings.map((warning) => (
            <p key={COMPACT_WARNINGS[warning] ?? warning} className="break-all text-xs text-amber-400">Risk: {COMPACT_WARNINGS[warning] ?? warning}</p>
          ))}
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

      {signedOrder &&
        signedOrder === currentResult?.orderId && (
          <div className="rounded-lg bg-emerald-500/10 p-2 text-xs text-emerald-400">
            Phantom imzalama başarılı.
            İşlem blockchain ağına gönderilmedi.
          </div>
        )}

      <p className="text-xs text-amber-400">
        İmzalama test modu.
        Gerçek para gönderimi kapalıdır.
      </p>

      <details className="rounded-lg border border-slate-800 p-2">
        <summary className="cursor-pointer text-sm font-semibold">İşlem kayıtları · {currentHistory?.confirmedCount ?? "—"} onaylı</summary>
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
      </details>
    </div>
  );
}
