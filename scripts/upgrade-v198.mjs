import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const DASHBOARD = path.resolve(
  "app/components/OpportunityDashboard.tsx"
);

const PANEL = path.resolve(
  "app/components/EarlyOpportunityPanel.tsx"
);

const API = path.resolve(
  "app/api/early-opportunities/route.ts"
);

const BACKUP = path.resolve(
  "backups/v198-" + Date.now()
);

const apiCode = `
import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function GET() {
  try {
    const file = path.join(
      process.cwd(),
      "data",
      "early-opportunity-history.json"
    );

    const raw = await readFile(file, "utf8");
    const data = JSON.parse(raw);

    const records = Array.isArray(data.records)
      ? data.records
      : [];

    return NextResponse.json(
      {
        available: true,
        version: data.version,
        updatedAt: data.updatedAt,
        totalDetected: data.totalDetected ?? 0,
        measuredCount: data.measuredCount ?? 0,
        completedCount: data.completedCount ?? 0,
        quoteDiagnostics: data.quoteDiagnostics ?? {},
        records: records.slice(0, 100)
      },
      {
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );

  } catch {
    return NextResponse.json(
      {
        available: false,
        records: [],
        error: "Erken fırsat verisi okunamadı."
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  }
}
`;

const panelCode = `
"use client";

import { useEffect, useState } from "react";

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

export default function EarlyOpportunityPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState("recent");
  const [expanded, setExpanded] = useState(true);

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
                          <div className="font-bold text-white">
                            {r.symbol || r.name || "Bilinmiyor"}
                          </div>

                          <div className="mt-1 text-slate-500">
                            {r.mint.slice(0, 8)}...
                          </div>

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
    </section>
  );
}
`;

const original = fs.readFileSync(
  DASHBOARD,
  "utf8"
);

const created = [];

try {
  if (
    fs.existsSync(PANEL) ||
    fs.existsSync(API) ||
    original.includes("EarlyOpportunityPanel")
  ) {
    throw new Error(
      "Integration already exists. No files changed."
    );
  }

  const marker =
    /export\s+default\s+function\s+OpportunityDashboard\s*\(\s*\)/g;

  const matches = [...original.matchAll(marker)];

  if (matches.length !== 1) {
    throw new Error(
      "Dashboard export could not be uniquely identified."
    );
  }

  fs.mkdirSync(BACKUP, {
    recursive: true
  });

  fs.writeFileSync(
    path.join(BACKUP, "OpportunityDashboard.tsx"),
    original
  );

  let updated = original.replace(
    marker,
    "function ExistingOpportunityDashboard()"
  );

  updated = updated.replace(
    /(["'])use client\1;?/,
    '$&\n\nimport EarlyOpportunityPanel from "./EarlyOpportunityPanel";'
  );

  if (
    !updated.includes(
      'import EarlyOpportunityPanel from "./EarlyOpportunityPanel"'
    )
  ) {
    throw new Error("Client directive not found.");
  }

  updated += `

export default function OpportunityDashboard() {
  return (
    <>
      <EarlyOpportunityPanel />
      <ExistingOpportunityDashboard />
    </>
  );
}
`;

  fs.mkdirSync(path.dirname(API), {
    recursive: true
  });

  fs.writeFileSync(API, apiCode, {
    flag: "wx"
  });

  created.push(API);

  fs.writeFileSync(PANEL, panelCode, {
    flag: "wx"
  });

  created.push(PANEL);

  fs.writeFileSync(DASHBOARD, updated);

  console.log("Checking TypeScript...");

  execSync("npx tsc --noEmit", {
    stdio: "inherit"
  });

  console.log("");
  console.log("==============================");
  console.log("V1.9.8 UPDATE SUCCESSFUL");
  console.log("==============================");
  console.log("Early Opportunity Panel: INSTALLED");
  console.log("TypeScript: PASSED");
  console.log("Existing dashboard: PRESERVED");
  console.log("Engine files: UNCHANGED");
  console.log("Strategy files: UNCHANGED");
  console.log("Additional Helius RPC: NONE");
  console.log("Additional Jupiter API: NONE");
  console.log("Real trading: DISABLED");
  console.log("Backup:", BACKUP);
  console.log("==============================");

} catch (error) {
  fs.writeFileSync(DASHBOARD, original);

  for (const file of created) {
    fs.rmSync(file, { force: true });
  }

  console.error("UPDATE FAILED:", error.message);
  console.error("Original dashboard restored.");

  process.exitCode = 1;
}