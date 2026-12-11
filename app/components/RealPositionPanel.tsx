"use client";

type Position = {
  mint: string;
  decimals: number | null;
  recordedRaw: string;
  walletRaw: string;
  differenceRaw: string;
  status: string;
  frozen: boolean;
  balanceMatches: boolean;
  recordedCostSol: string | null;
  recordedCostAvailable: boolean;
  open: boolean;
};

type Valuation = {
  mint: string;
  walletRaw: string;
  estimatedValueSol: string | null;
  minimumValueSol: string | null;
  estimatedPnlSol: string | null;
  quoteAvailable: boolean;
  observedAt: number;
  error: string | null;
};

export type PositionReconciliation = {
  valuation?: {
    valuations: Valuation[];
    requestedCount: number;
    availableCount: number;
    skippedCount: number;
    jupiterRequests: number;
    checkedAt: number;
  } | null;

  valuationError?: string | null;
  success: boolean;
  matchedCount: number;
  mismatchCount: number;
  externalCount: number;
  frozenCount: number;
  openPositionCount: number;
  allBalancesMatch: boolean;
  holdingsComplete: boolean;
  checkedAt: number;
  positions: Position[];
};

type Props = {
  reconciliation?: PositionReconciliation | null;
  error?: string | null;
};

function formatAmount(
  raw: string,
  decimals: number | null
): string {
  if (
    decimals === null ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 255 ||
    !/^-?\d+$/.test(raw)
  ) {
    return "Bilinmiyor";
  }

  const negative = raw.startsWith("-");
  const absolute = negative
    ? raw.slice(1)
    : raw;

  if (decimals === 0) {
    return raw;
  }

  const padded = absolute.padStart(
    decimals + 1,
    "0"
  );

  const whole = padded.slice(0, -decimals);

  const fraction = padded
    .slice(-decimals)
    .replace(/0+$/, "");

  return (
    (negative ? "-" : "") +
    whole +
    (fraction ? "," + fraction : "")
  );
}

function statusLabel(status: string) {
  switch (status) {
    case "MATCHED":
      return "Bakiye eşleşiyor";

    case "BALANCE_MISMATCH":
      return "Bakiye farklı";

    case "EXTERNAL_HOLDING":
      return "Harici token";

    case "FROZEN":
      return "Dondurulmuş";

    case "DECIMALS_MISMATCH":
      return "Token hassasiyeti uyuşmuyor";

    default:
      return "Doğrulanamadı";
  }
}

export default function RealPositionPanel({
  reconciliation,
  error,
}: Props) {
  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
        <h3 className="font-semibold text-red-400">
          Cüzdan doğrulaması başarısız
        </h3>

        <p className="mt-2 break-all text-sm text-red-300">
          {error}
        </p>
      </div>
    );
  }

  if (
    !reconciliation ||
    !reconciliation.success ||
    !reconciliation.holdingsComplete
  ) {
    return (
      <div className="rounded-xl border border-slate-800 p-4 text-sm text-slate-400">
        Güncel cüzdan pozisyonları henüz doğrulanmadı.
      </div>
    );
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-950 p-4">

      <div>
        <h3 className="text-lg font-semibold">
          Gerçek Cüzdan Pozisyonları
        </h3>

        <p className="mt-1 text-xs text-slate-400">
          Phantom bakiyeleri ile kayıtlı işlemlerin
          karşılaştırılması
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">

        {[
          {
            label: "Açık Pozisyon",
            value: reconciliation.openPositionCount,
            color: "text-white",
          },
          {
            label: "Eşleşen",
            value: reconciliation.matchedCount,
            color: "text-emerald-400",
          },
          {
            label: "Uyuşmayan",
            value: reconciliation.mismatchCount,
            color: "text-red-400",
          },
          {
            label: "Harici Token",
            value: reconciliation.externalCount,
            color: "text-amber-400",
          },
          {
            label: "Dondurulmuş",
            value: reconciliation.frozenCount,
            color: "text-red-400",
          },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-lg bg-slate-900 p-3"
          >
            <p className="text-xs text-slate-400">
              {item.label}
            </p>

            <p className={
              "mt-2 text-xl font-bold " +
              item.color
            }>
              {item.value}
            </p>
          </div>
        ))}

      </div>

      {!reconciliation.allBalancesMatch && (
        <div className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-400">
          Cüzdan bakiyeleri kayıtlı işlemlerle
          tamamen eşleşmiyor. Bazı tokenlerin
          alış maliyeti bilinmiyor olabilir.
        </div>
      )}

      {reconciliation.positions.length === 0 && (
        <p className="rounded-lg bg-slate-900 p-4 text-sm text-slate-400">
          Cüzdanda karşılaştırılacak token pozisyonu yok.
        </p>
      )}

      <div className="max-h-[600px] space-y-3 overflow-auto">

        {reconciliation.positions.map((position) => (
          <article
            key={position.mint}
            className="space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-4"
          >

            <div className="flex flex-wrap items-center justify-between gap-2">

              <span className={
                position.open
                  ? "font-semibold text-emerald-400"
                  : "font-semibold text-slate-400"
              }>
                {position.open
                  ? "AÇIK POZİSYON"
                  : "CÜZDANDA YOK"}
              </span>

              <span className={
                "rounded-md px-2 py-1 text-xs " +
                (
                  position.status === "MATCHED"
                    ? "bg-emerald-500/10 text-emerald-400"
                    : "bg-amber-500/10 text-amber-400"
                )
              }>
                {statusLabel(position.status)}
              </span>

            </div>

            <p className="break-all font-mono text-xs text-slate-400">
              {position.mint}
            </p>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">

              <div className="rounded-lg bg-slate-950 p-3">
                <p className="text-xs text-slate-400">
                  Gerçek Cüzdan Bakiyesi
                </p>

                <p className="mt-1 break-all font-semibold">
                  {formatAmount(
                    position.walletRaw,
                    position.decimals
                  )}
                </p>
              </div>

              <div className="rounded-lg bg-slate-950 p-3">
                <p className="text-xs text-slate-400">
                  Kayıtlı Token Miktarı
                </p>

                <p className="mt-1 break-all font-semibold">
                  {formatAmount(
                    position.recordedRaw,
                    position.decimals
                  )}
                </p>
              </div>

              <div className="rounded-lg bg-slate-950 p-3">
                <p className="text-xs text-slate-400">
                  Bakiye Farkı
                </p>

                <p className={
                  "mt-1 break-all font-semibold " +
                  (
                    position.differenceRaw === "0"
                      ? "text-emerald-400"
                      : "text-amber-400"
                  )
                }>
                  {formatAmount(
                    position.differenceRaw,
                    position.decimals
                  )}
                </p>
              </div>

              <div className="rounded-lg bg-slate-950 p-3">
                <p className="text-xs text-slate-400">
                  Kayıtlı Alış Maliyeti
                </p>

                <p className="mt-1 font-semibold">
                  {position.recordedCostAvailable &&
                  position.recordedCostSol !== null
                    ? position.recordedCostSol + " SOL"
                    : "Bilinmiyor"}
                </p>
              </div>

            </div>

            {position.frozen && (
              <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
                Token hesabı dondurulmuş.
                Satış yapılamayabilir.
              </p>
            )}

            <div className="flex flex-wrap gap-4 text-xs">

              <a
                href={
                  "https://solscan.io/token/" +
                  encodeURIComponent(position.mint)
                }
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-400 hover:underline"
              >
                Solscan
              </a>

              <a
                href={
                  "https://dexscreener.com/solana/" +
                  encodeURIComponent(position.mint)
                }
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-400 hover:underline"
              >
                DexScreener
              </a>

            </div>

          </article>
        ))}

      </div>

            {reconciliation.valuation && (
        <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">

          <h3 className="font-semibold">
            Jupiter Satis Degerleri
          </h3>

          <p className="text-xs text-slate-400">
            Teklif alinan:{" "}
            {reconciliation.valuation.availableCount}
            {" | "}
            Atlanan:{" "}
            {reconciliation.valuation.skippedCount}
            {" | "}
            Jupiter istekleri:{" "}
            {reconciliation.valuation.jupiterRequests}
          </p>

          {reconciliation.valuation.valuations.map(
            (valuation) => (
              <article
                key={valuation.mint}
                className="space-y-3 rounded-lg bg-slate-950 p-3"
              >

                <p className="break-all font-mono text-xs text-slate-400">
                  {valuation.mint}
                </p>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">

                  <div>
                    <p className="text-xs text-slate-400">
                      Tahmini Satis Degeri
                    </p>

                    <p className="mt-1 font-semibold text-cyan-400">
                      {valuation.quoteAvailable &&
                      valuation.estimatedValueSol !== null
                        ? valuation.estimatedValueSol + " SOL"
                        : "Bilinmiyor"}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs text-slate-400">
                      Minimum Teklif Ciktisi
                    </p>

                    <p className="mt-1 font-semibold">
                      {valuation.quoteAvailable &&
                      valuation.minimumValueSol !== null
                        ? valuation.minimumValueSol + " SOL"
                        : "Bilinmiyor"}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs text-slate-400">
                      Tahmini Acik Kar / Zarar
                    </p>

                    <p className={
                      "mt-1 font-semibold " +
                      (
                        valuation.estimatedPnlSol === null
                          ? "text-slate-400"
                          : Number(
                              valuation.estimatedPnlSol
                            ) < 0
                            ? "text-red-400"
                            : "text-emerald-400"
                      )
                    }>
                      {valuation.estimatedPnlSol !== null
                        ? valuation.estimatedPnlSol + " SOL"
                        : "Bilinmiyor"}
                    </p>
                  </div>

                </div>

                {valuation.error && (
                  <p className="break-all text-xs text-amber-400">
                    {valuation.error}
                  </p>
                )}

                {valuation.quoteAvailable && (
                  <p className="text-xs text-slate-500">
                    Teklif zamani:{" "}
                    {new Date(
                      valuation.observedAt
                    ).toLocaleString("tr-TR")}
                  </p>
                )}

              </article>
            )
          )}

          <p className="text-xs text-amber-400">
            Degerler teklif anina aittir.
            Gercek satis garantisi degildir.
            Ag ucretleri tamamen dahil degildir.
          </p>

        </section>
      )}

      {reconciliation.valuationError && (
        <p className="break-all text-xs text-amber-400">
          {reconciliation.valuationError}
        </p>
      )}

<p className="text-xs text-slate-500">
        Son bakiye karşılaştırması:{" "}
        {new Date(
          reconciliation.checkedAt
        ).toLocaleString("tr-TR")}
      </p>

      <p className="text-xs text-amber-400">
        Bakiye eslesmesi kesin maliyet dogrulamasi degildir. Acik kar ve zarar Jupiter tekliflerinden tahmin edilmektedir.
      </p>

    </section>
  );
}