"use client";

import EarlyOpportunityPanel from "./EarlyOpportunityPanel";

import { useEffect, useMemo, useState } from "react";

import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Gauge,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";

// ==================================================
// MEME RADAR PRO V1.8.5
// OPPORTUNITY DASHBOARD
// ==================================================

type NullableNumber = number | null | undefined;

type Category =
  | "qualified"
  | "early"
  | "watching"
  | "blocked";

type Filter =
  | "all"
  | Category
  | "security";

type SortKey =
  | "opportunity"
  | "momentum"
  | "quality"
  | "netSol"
  | "buyers"
  | "curve"
  | "security"
  | "newest";

type SignalType =
  | "STRONG_BUY"
  | "BUY"
  | "WAIT"
  | "SELL"
  | "AVOID"
  | "INSUFFICIENT";

type TradeSignal = {
  type: SignalType;
  reasons: string[];
  evaluatedAt: number;
  since: number;
  referencePrice: NullableNumber;
  provisional: boolean;
};

type Token = {
  tradeSignal?: TradeSignal;

  livePriceSol?: NullableNumber;
  livePriceAgeMs?: NullableNumber;
  livePriceFresh?: boolean;
  livePriceCoverageGap?: boolean;
  mint: string;
  name: string;
  symbol: string;

  opportunityCategory: Category;
  opportunityScore: number;
  opportunityRawScore: number;
  opportunityLevel: string;
  opportunityEligible: boolean;
  earlyEligible: boolean;

  momentumScore: number;
  securityPriorityScore: number;
  securityScore: number;
  requiresSecurityReview: boolean;

  opportunityBlocked: boolean;
  opportunityBlockReasons: string[];

  dataQualityScore: number;
  dataQualityMaximum: number;

  ageSeconds: NullableNumber;
  detectedAt: NullableNumber;

  price: NullableNumber;
  marketCap: NullableNumber;
  liquidity: NullableNumber;
  volume5m: NullableNumber;
  priceChange5m: NullableNumber;
  priceChange1h: NullableNumber;

  curveStatus: string;
  curveProgress: NullableNumber;
  curveIsSolPair: boolean | null;
  realSolReserves: NullableNumber;

  walletFresh: boolean;
  curveFresh: boolean;
  marketFresh: boolean;
  securityFresh: boolean;

  scoreBreakdown: Record<string, number>;
  eligibilityChecks: Record<string, boolean>;

  positiveSignals: string[];
  warnings: string[];

  penalties: {
    reason: string;
    points: number;
  }[];

  totalPenalty: number;

  solFlow: {
    available: boolean;
    netSol: NullableNumber;
    buySol: NullableNumber;
    sellSol: NullableNumber;
    knownSolRatio: NullableNumber;
    observedTrades: NullableNumber;
    knownSolTrades: NullableNumber;
    unknownQuoteTrades: NullableNumber;
    nonSolTrades: NullableNumber;
    partial: boolean;
  };

  buyerGrowth: {
    uniqueBuyers1m: NullableNumber;
    uniqueBuyers5m: NullableNumber;
    previousBuyers1m: NullableNumber;
    buyerGrowthPercent: NullableNumber;
    buyerIncrease: NullableNumber;
  };

  tradingPressure: {
    buyRatio1m: NullableNumber;
    buyRatio5m: NullableNumber;
    trades1m: NullableNumber;
    trades5m: NullableNumber;
    tradeAcceleration: NullableNumber;
  };

  curveMomentum: {
    available: boolean;
    progressChange1m: NullableNumber;
    progressChange5m: NullableNumber;
    velocityPerMinute: NullableNumber;
    acceleration: NullableNumber;
    observationSeconds: NullableNumber;
  };

  securityAnalysis: {
    available: boolean;
    riskScore: NullableNumber;
    riskLevel: string;
    blocked: boolean;
    checksKnown: boolean;
    creatorPercent: NullableNumber;
    mintAuthorityActive: boolean | null;
    freezeAuthorityActive: boolean | null;
    holderAnalysisPartial: boolean;
  };

  whaleActivity: {
    whaleBuys: NullableNumber;
    whaleSells: NullableNumber;
    creatorBuys: NullableNumber;
    creatorSells: NullableNumber;
    creatorUnknownTrades: NullableNumber;
    creatorSellPenalty: number;
  };

  opportunityUpdatedAt: number;
};

type OpportunityData = {
  success: boolean;
  version: string;
  updatedAt: number;
  serverTime: number;
  dataAgeMs: number;
  stale: boolean;

  round: number;
  durationMs: number;

  totalTokens: number;
  analyzedCount: number;
  eligibleCount: number;
  qualifiedCount: number;
  earlyCount: number;
  watchingCount: number;
  blockedCount: number;
  securityPriorityCount: number;
  highOpportunityCount: number;
  errorCount: number;

  dataQualityMaximum: number;

  modelBacktested: boolean;
  decoderIndependentlyVerified: boolean;
  fullChainCoverage: boolean;

  sourceStatus: {
    tokens: boolean;
    market: boolean;
    curves: boolean;
    security: boolean;
    wallets: boolean;
    walletConfirmedConnected: boolean;
    walletProcessedConnected: boolean;
    walletUpdatedAt: NullableNumber;
  };

  diagnostics: {
    livePriceFreshCount?: number;
    livePriceEarlyCount?: number;
    walletFreshCount: number;
    curveFreshCount: number;
    marketFreshCount: number;
    securityFreshCount: number;
    securityChecksKnownCount: number;
    activeSolCurveCount: number;
    enoughTradesCount: number;
    enoughBuyersCount: number;
    enoughKnownSolCount: number;
    positiveNetSolCount: number;
    curveHistoryAvailableCount: number;
    buyerHistoryAvailableCount: number;
    connectionGapCount: number;
    warningCounts: Record<string, number>;
    blockReasonCounts: Record<string, number>;
  };

  tokenStats: Record<string, Token>;

  topCandidates: Token[];
  topEarlyCandidates: Token[];
  topWatchingCandidates: Token[];
  securityPriorityCandidates: Token[];
};

// ==================================================
// CONSTANTS
// ==================================================

const REFRESH_MS = 1000;
const LIVE_PRICE_MAX_AGE_MS = 5000;
const STALE_MS = 20000;
const PAGE_SIZE = 50;

const PANEL =
  "rounded-xl border border-slate-800 bg-[#0c111c]";

const INPUT =
  "rounded-lg border border-slate-800 bg-[#080c14] px-3 py-2.5 text-sm text-slate-200 outline-none focus:border-emerald-500";

const CATEGORY_LABELS: Record<Category, string> = {
  qualified: "Uygun aday",
  early: "Erken aday",
  watching: "İzleniyor",
  blocked: "Engellendi",
};

const CATEGORY_COLORS: Record<Category, string> = {
  qualified:
    "border-emerald-500/20 bg-emerald-500/10 text-emerald-400",
  early:
    "border-amber-500/20 bg-amber-500/10 text-amber-400",
  watching:
    "border-sky-500/20 bg-sky-500/10 text-sky-400",
  blocked:
    "border-red-500/20 bg-red-500/10 text-red-400",
};

const SCORE_LABELS: Record<string, string> = {
  solFlow: "SOL akışı",
  curveMomentum: "Curve momentumu",
  buyerGrowth: "Alıcı büyümesi",
  tradingPressure: "Alım baskısı",
  security: "Güvenlik",
  whaleActivity: "Balina hareketleri",
};

const SCORE_MAXIMUMS: Record<string, number> = {
  solFlow: 25,
  curveMomentum: 20,
  buyerGrowth: 15,
  tradingPressure: 15,
  security: 15,
  whaleActivity: 10,
};

const CHECK_LABELS: Record<string, string> = {
  walletFresh: "Güncel cüzdan verisi",
  curveFresh: "Güncel Curve verisi",
  marketFresh: "Güncel market verisi",
  securityFresh: "Güncel güvenlik verisi",
  activeSolCurve: "Aktif SOL Curve",
  enoughTrades: "Yeterli işlem örneklemi",
  enoughBuyers: "Yeterli alıcı örneklemi",
  enoughKnownSol: "Yeterli SOL sınıflandırması",
  securityChecksKnown: "Güvenlik kontrolleri biliniyor",
  positiveNetSol: "Pozitif net SOL",
  securityBlocked: "Güvenlik engeli",
  earlyEnoughTrades: "Erken aday işlem kriteri",
  earlyEnoughBuyers: "Erken aday alıcı kriteri",
  earlyEnoughNetSol: "Erken aday net SOL kriteri",
  earlyEnoughKnownSol: "Erken aday SOL kapsamı",
  earlyEnoughBuyRatio: "Erken aday alım oranı",
};

const FILTERS: {
  value: Filter;
  label: string;
}[] = [
  { value: "all", label: "Tümü" },
  { value: "qualified", label: "Uygun adaylar" },
  { value: "early", label: "Erken adaylar" },
  { value: "security", label: "Güvenlik önceliği" },
  { value: "watching", label: "İzlenenler" },
  { value: "blocked", label: "Engellenenler" },
];

// ==================================================
// FORMAT HELPERS
// ==================================================

function isNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  );
}

function formatNumber(
  value: NullableNumber,
  digits = 2
) {
  if (!isNumber(value)) return "—";

  return value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}

function formatPercent(value: NullableNumber) {
  return isNumber(value)
    ? `${value.toFixed(2)}%`
    : "—";
}

function formatSol(value: NullableNumber) {
  return isNumber(value)
    ? `${value.toFixed(4)} SOL`
    : "—";
}

function formatSignedSol(value: NullableNumber) {
  if (!isNumber(value)) return "—";

  return `${value > 0 ? "+" : ""}${value.toFixed(4)} SOL`;
}

function formatMoney(value: NullableNumber) {
  if (!isNumber(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPrice(value: NullableNumber) {
  if (!isNumber(value)) return "—";

  if (value > 0 && value < 0.000001) {
    return `$${value.toExponential(4)}`;
  }

  return `$${value.toLocaleString("en-US", {
    maximumFractionDigits: 10,
  })}`;
}

function formatAge(seconds: NullableNumber) {
  if (!isNumber(seconds)) return "—";

  const age = Math.max(0, Math.floor(seconds));

  if (age < 60) return `${age} sn`;
  if (age < 3600) return `${Math.floor(age / 60)} dk`;
  if (age < 86400) return `${Math.floor(age / 3600)} sa`;

  return `${Math.floor(age / 86400)} gün`;
}

function getLivePriceAge(
  token: Token,
  now: number
): number | null {
  if (
    !isNumber(token.livePriceAgeMs) ||
    token.livePriceAgeMs < 0 ||
    !isNumber(token.opportunityUpdatedAt) ||
    token.opportunityUpdatedAt > now + 1000
  ) {
    return null;
  }

  return token.livePriceAgeMs +
    Math.max(0, now - token.opportunityUpdatedAt);
}

function isLivePriceCurrent(
  token: Token,
  now: number,
  unavailable: boolean
) {
  const age = getLivePriceAge(token, now);

  return (
    !unavailable &&
    token.livePriceFresh === true &&
    token.livePriceCoverageGap === false &&
    isNumber(token.livePriceSol) &&
    token.livePriceSol > 0 &&
    age !== null &&
    age <= LIVE_PRICE_MAX_AGE_MS
  );
}

function formatLiveSolPrice(value: NullableNumber) {
  if (!isNumber(value) || value <= 0) {
    return "—";
  }

  return value.toPrecision(7) + " SOL";
}

function shortMint(mint: string) {
  return `${mint.slice(0, 6)}...${mint.slice(-5)}`;
}

function signedColor(value: NullableNumber) {
  if (!isNumber(value)) return "text-slate-500";
  if (value > 0) return "text-emerald-400";
  if (value < 0) return "text-red-400";

  return "text-slate-300";
}

function scoreColor(
  value: NullableNumber,
  maximum = 100
) {
  if (!isNumber(value) || maximum <= 0) {
    return "text-slate-500";
  }

  const ratio = value / maximum;

  if (ratio >= 0.75) return "text-emerald-400";
  if (ratio >= 0.5) return "text-sky-400";
  if (ratio >= 0.25) return "text-amber-400";

  return "text-slate-400";
}

function authorityLabel(value: boolean | null) {
  if (value === true) return "Açık";
  if (value === false) return "Kapalı";

  return "Belirsiz";
}

function riskLabel(value: string) {
  const labels: Record<string, string> = {
    low: "Düşük",
    medium: "Orta",
    high: "Yüksek",
    critical: "Kritik",
    unknown: "Belirsiz",
  };

  return labels[value] ?? "Belirsiz";
}

function getSortValue(token: Token, sort: SortKey) {
  switch (sort) {
    case "opportunity":
      return token.opportunityScore;

    case "momentum":
      return token.momentumScore;

    case "quality":
      return token.dataQualityScore;

    case "netSol":
      return token.solFlow?.netSol;

    case "buyers":
      return token.buyerGrowth?.uniqueBuyers5m;

    case "curve":
      return token.curveProgress;

    case "security":
      return token.securityPriorityScore;

    case "newest":
      return token.detectedAt;
  }
}

function tokenAge(token: Token, now: number) {
  if (!isNumber(token.ageSeconds)) return null;

  const elapsed = isNumber(token.opportunityUpdatedAt)
    ? Math.max(
        0,
        (now - token.opportunityUpdatedAt) / 1000
      )
    : 0;

  return token.ageSeconds + elapsed;
}

// ==================================================
// SMALL COMPONENTS
// ==================================================


const SIGNAL_LABELS: Record<SignalType, string> = {
  STRONG_BUY: "GÜÇLÜ AL",
  BUY: "AL",
  WAIT: "BEKLE",
  SELL: "SAT",
  AVOID: "UZAK DUR",
  INSUFFICIENT: "VERİ YETERSİZ"
};

const SIGNAL_COLORS: Record<SignalType, string> = {
  STRONG_BUY: "border-emerald-500/40 bg-emerald-500/20 text-emerald-300",
  BUY: "border-green-500/30 bg-green-500/10 text-green-400",
  WAIT: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  SELL: "border-red-500/30 bg-red-500/10 text-red-400",
  AVOID: "border-red-500/40 bg-red-500/20 text-red-300",
  INSUFFICIENT: "border-slate-700 bg-slate-800 text-slate-400"
};

function getSignalType(
  token: Token,
  unavailable: boolean,
  now: number
): SignalType {
  const signal = token.tradeSignal;

  if (
    unavailable ||
    !signal ||
    !isNumber(signal.evaluatedAt) ||
    now - signal.evaluatedAt > 20000 ||
    signal.evaluatedAt > now + 1000
  ) {
    return "INSUFFICIENT";
  }

  return SIGNAL_LABELS[signal.type]
    ? signal.type
    : "INSUFFICIENT";
}

function SignalBadge({
  token,
  unavailable,
  now
}: {
  token: Token;
  unavailable: boolean;
  now: number;
}) {
  const type = getSignalType(
    token,
    unavailable,
    now
  );

  return (
    <span
      title={
        unavailable
          ? "Canli veri kullanilamiyor."
          : token.tradeSignal?.reasons?.join(" | ")
      }
      className={
        "inline-flex whitespace-nowrap rounded-md border px-2.5 py-1.5 text-xs font-bold " +
        SIGNAL_COLORS[type]
      }
    >
      {SIGNAL_LABELS[type]}
    </span>
  );
}


function LivePriceCell({
  token,
  now,
  unavailable,
}: {
  token: Token;
  now: number;
  unavailable: boolean;
}) {
  const age = getLivePriceAge(token, now);

  const current = isLivePriceCurrent(
    token,
    now,
    unavailable
  );

  const hasPrice =
    isNumber(token.livePriceSol) &&
    token.livePriceSol > 0;

  return (
    <div className="min-w-[125px] space-y-1">
      <div
        className={
          "whitespace-nowrap font-mono text-xs font-semibold " +
          (current
            ? "text-emerald-400"
            : "text-slate-500")
        }
      >
        {formatLiveSolPrice(token.livePriceSol)}
      </div>

      <div
        className={
          "flex items-center gap-1.5 text-[10px] " +
          (current
            ? "text-emerald-400"
            : "text-amber-400")
        }
      >
        <span
          className={
            "h-1.5 w-1.5 rounded-full " +
            (current
              ? "bg-emerald-400"
              : "bg-slate-600")
          }
        />

        {!hasPrice
          ? "Fiyat bekleniyor"
          : token.livePriceCoverageGap === true
            ? "Kapsam kesintisi"
            : current
              ? "Canli"
              : "Eski / dogrulanmamis"}

        {age !== null && (
          <span>
            {(age / 1000).toFixed(1)} sn
          </span>
        )}
      </div>
    </div>
  );
}

function CategoryBadge({
  category,
}: {
  category: Category;
}) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium ${
        CATEGORY_COLORS[category] ??
        "border-slate-700 text-slate-400"
      }`}
    >
      {CATEGORY_LABELS[category] ?? "Belirsiz"}
    </span>
  );
}

function ScoreBar({
  value,
  maximum = 100,
}: {
  value: NullableNumber;
  maximum?: number;
}) {
  const valid =
    isNumber(value) &&
    isNumber(maximum) &&
    maximum > 0;

  const percent = valid
    ? Math.min(100, Math.max(0, (value / maximum) * 100))
    : 0;

  return (
    <div className="min-w-[78px] space-y-1.5">
      <div
        className={`text-xs font-semibold ${scoreColor(
          value,
          maximum
        )}`}
      >
        {valid
          ? `${formatNumber(value, 1)}/${maximum}`
          : "—"}
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full transition-all ${
            percent >= 75
              ? "bg-emerald-500"
              : percent >= 50
                ? "bg-sky-500"
                : percent >= 25
                  ? "bg-amber-500"
                  : "bg-slate-600"
          }`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function FreshnessDot({
  label,
  fresh,
}: {
  label: string;
  fresh: boolean;
}) {
  return (
    <span
      title={`${label}: ${fresh ? "Güncel" : "Eski veya eksik"}`}
      className={`h-2 w-2 rounded-full ${
        fresh ? "bg-emerald-500" : "bg-slate-600"
      }`}
    />
  );
}

function Metric({
  label,
  value,
  color = "text-slate-100",
}: {
  label: string;
  value: string | number;
  color?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-[#080c14] p-3">
      <div className="text-xs text-slate-500">
        {label}
      </div>

      <div className={`mt-2 break-words text-sm font-semibold ${color}`}>
        {value}
      </div>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`${PANEL} p-4`}>
      <h3 className="mb-4 text-sm font-semibold text-slate-200">
        {title}
      </h3>

      {children}
    </section>
  );
}

function TokenLinks({ mint }: { mint: string }) {
  const encoded = encodeURIComponent(mint);

  const links = [
    {
      name: "Pump.fun",
      url: `https://pump.fun/coin/${encoded}`,
    },
    {
      name: "DEX",
      url: `https://dexscreener.com/solana/${encoded}`,
    },
    {
      name: "Solscan",
      url: `https://solscan.io/token/${encoded}`,
    },
    {
      name: "Jupiter",
      url: `https://jup.ag/swap/SOL-${encoded}`,
    },
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {links.map((link) => (
        <a
          key={link.name}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-400"
        >
          {link.name}
          <ExternalLink size={11} />
        </a>
      ))}
    </div>
  );
}

// ==================================================
// TOKEN DETAIL MODAL
// ==================================================

function TokenDetail({
  token,
  now,
  stale,
  onClose,
}: {
  token: Token;
  now: number;
  stale: boolean;
  onClose: () => void;
}) {
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKey);

    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  async function copyMint() {
    try {
      await navigator.clipboard.writeText(token.mint);
      setCopyStatus("Kopyalandı");
    } catch {
      setCopyStatus("Kopyalanamadı");
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Token fırsat analizi"
        className="max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-slate-700 bg-[#080c14] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-800 bg-[#0c111c] p-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="break-all text-xl font-bold text-white">
                {token.symbol}
              </h2>

              <CategoryBadge
                category={token.opportunityCategory}
              />
            </div>

            <p className="mt-1 text-sm text-slate-400">
              {token.name}
            </p>

            <button
              onClick={copyMint}
              className="mt-3 flex max-w-full items-center gap-2 text-xs text-slate-500 hover:text-emerald-400"
            >
              <span className="break-all text-left">
                {token.mint}
              </span>

              <Copy size={13} className="shrink-0" />
            </button>

            {copyStatus && (
              <p className="mt-1 text-xs text-slate-400">
                {copyStatus}
              </p>
            )}
          </div>

          <button
            onClick={onClose}
            aria-label="Kapat"
            className="rounded-lg border border-slate-800 p-2 text-slate-400 hover:text-white"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-4 p-4 md:p-5">
          {stale && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
              Veri güncel değil. Bu analiz son alınan
              kaydı gösteriyor.
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric
              label="Fırsat puanı"
              value={`${formatNumber(token.opportunityScore)}/100`}
              color={scoreColor(token.opportunityScore)}
            />

            <Metric
              label="Momentum"
              value={`${formatNumber(token.momentumScore)}/100`}
              color={scoreColor(token.momentumScore)}
            />

            <Metric
              label="Veri kalitesi"
              value={`${formatNumber(token.dataQualityScore)}/${token.dataQualityMaximum ?? 70}`}
            />

            <Metric
              label="Token yaşı"
              value={formatAge(tokenAge(token, now))}
            />
          </div>

          <TokenLinks mint={token.mint} />

          <Section title="Akıllı sinyal — Deneysel">
            <SignalBadge
              token={token}
              unavailable={stale}
              now={now}
            />

            {!stale && (
              <div className="mt-4 space-y-2">
                {(token.tradeSignal?.reasons ?? []).map(
                  (reason, index) => (
                    <p
                      key={index}
                      className="text-xs text-slate-300"
                    >
                      • {reason}
                    </p>
                  )
                )}

                <Metric
                  label="Sinyal referans fiyatı"
                  value={formatPrice(
                    token.tradeSignal?.referencePrice
                  )}
                />

                <Metric
                  label="Sinyal süresi"
                  value={formatAge(
                    isNumber(token.tradeSignal?.since)
                      ? (now - token.tradeSignal.since) / 1000
                      : null
                  )}
                />
              </div>
            )}

            <p className="mt-3 text-xs text-amber-400">
              Deneysel sinyal. SAT, satış baskısı uyarısıdır.
              Gerçek işlem veya satış garantisi değildir.
            </p>
          </Section>

          <Section title="Fırsat puanı bileşenleri">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(
                token.scoreBreakdown ?? {}
              ).map(([key, value]) => (
                <div key={key}>
                  <p className="mb-2 text-xs text-slate-400">
                    {SCORE_LABELS[key] ?? key}
                  </p>

                  <ScoreBar
                    value={value}
                    maximum={SCORE_MAXIMUMS[key] ?? 100}
                  />
                </div>
              ))}
            </div>

            <div className="mt-4 border-t border-slate-800 pt-3 text-xs text-slate-400">
              Toplam ceza:{" "}
              <span className="text-red-400">
                {formatNumber(token.totalPenalty)} puan
              </span>
            </div>
          </Section>

          <Section title="SOL akışı — Son 5 dakika">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric
                label="Alım hacmi"
                value={formatSol(token.solFlow?.buySol)}
                color="text-emerald-400"
              />

              <Metric
                label="Satış hacmi"
                value={formatSol(token.solFlow?.sellSol)}
                color="text-red-400"
              />

              <Metric
                label="Net SOL"
                value={formatSignedSol(token.solFlow?.netSol)}
                color={signedColor(token.solFlow?.netSol)}
              />

              <Metric
                label="SOL sınıflandırma oranı"
                value={formatPercent(token.solFlow?.knownSolRatio)}
              />

              <Metric
                label="Gözlemlenen işlemler"
                value={formatNumber(token.solFlow?.observedTrades, 0)}
              />

              <Metric
                label="SOL işlemleri"
                value={formatNumber(token.solFlow?.knownSolTrades, 0)}
              />

              <Metric
                label="Quote belirsiz"
                value={formatNumber(token.solFlow?.unknownQuoteTrades, 0)}
              />

              <Metric
                label="SOL dışı işlemler"
                value={formatNumber(token.solFlow?.nonSolTrades, 0)}
              />
            </div>

            <p className="mt-3 text-xs text-amber-400">
              Yalnızca gözlemlenen ve sınıflandırılan
              işlemleri kapsar.
            </p>
          </Section>

          <Section title="Alıcı büyümesi ve işlem baskısı">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric
                label="Alıcı — 1 dk"
                value={formatNumber(token.buyerGrowth?.uniqueBuyers1m, 0)}
              />

              <Metric
                label="Alıcı — 5 dk"
                value={formatNumber(token.buyerGrowth?.uniqueBuyers5m, 0)}
              />

              <Metric
                label="Alıcı büyümesi"
                value={formatPercent(token.buyerGrowth?.buyerGrowthPercent)}
                color={signedColor(token.buyerGrowth?.buyerGrowthPercent)}
              />

              <Metric
                label="Alıcı artışı"
                value={formatNumber(token.buyerGrowth?.buyerIncrease, 0)}
              />

              <Metric
                label="Alım oranı — 1 dk"
                value={formatPercent(token.tradingPressure?.buyRatio1m)}
              />

              <Metric
                label="Alım oranı — 5 dk"
                value={formatPercent(token.tradingPressure?.buyRatio5m)}
              />

              <Metric
                label="İşlem — 5 dk"
                value={formatNumber(token.tradingPressure?.trades5m, 0)}
              />

              <Metric
                label="İşlem hız çarpanı"
                value={
                  isNumber(token.tradingPressure?.tradeAcceleration)
                    ? `${formatNumber(token.tradingPressure.tradeAcceleration)}x`
                    : "—"
                }
              />
            </div>
          </Section>

          <Section title="Bonding Curve analizi">
            <div className="mb-4">
              <ScoreBar value={token.curveProgress} />
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric
                label="Curve durumu"
                value={
                  token.curveStatus === "active"
                    ? "Aktif"
                    : token.curveStatus === "completed"
                      ? "Tamamlandı"
                      : "Belirsiz"
                }
              />

              <Metric
                label="Gerçek SOL rezervi"
                value={formatSol(token.realSolReserves)}
              />

              <Metric
                label="Curve değişimi ~1 dk"
                value={
                  isNumber(token.curveMomentum?.progressChange1m)
                    ? `${formatNumber(token.curveMomentum.progressChange1m)} yp`
                    : "—"
                }
              />

              <Metric
                label="Curve değişimi ~5 dk"
                value={
                  isNumber(token.curveMomentum?.progressChange5m)
                    ? `${formatNumber(token.curveMomentum.progressChange5m)} yp`
                    : "—"
                }
              />

              <Metric
                label="Curve hızı"
                value={
                  isNumber(token.curveMomentum?.velocityPerMinute)
                    ? `${formatNumber(token.curveMomentum.velocityPerMinute)} yp/dk`
                    : "—"
                }
              />

              <Metric
                label="Gözlem süresi"
                value={formatAge(token.curveMomentum?.observationSeconds)}
              />
            </div>

            <p className="mt-3 text-xs text-slate-500">
              yp: yüzde puan. Curve ilerlemesi
              fiyat getirisi anlamına gelmez.
            </p>
          </Section>

          <Section title="Balina ve kurucu hareketleri — 5 dk">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric
                label="Balina alımları"
                value={formatNumber(token.whaleActivity?.whaleBuys, 0)}
                color="text-emerald-400"
              />

              <Metric
                label="Balina satışları"
                value={formatNumber(token.whaleActivity?.whaleSells, 0)}
                color="text-red-400"
              />

              <Metric
                label="Creator alımları"
                value={formatNumber(token.whaleActivity?.creatorBuys, 0)}
              />

              <Metric
                label="Creator satışları"
                value={formatNumber(token.whaleActivity?.creatorSells, 0)}
                color={
                  (token.whaleActivity?.creatorSells ?? 0) > 0
                    ? "text-red-400"
                    : "text-slate-100"
                }
              />

              <Metric
                label="Creator kimliği belirsiz"
                value={formatNumber(token.whaleActivity?.creatorUnknownTrades, 0)}
              />

              <Metric
                label="Creator satış cezası"
                value={formatNumber(token.whaleActivity?.creatorSellPenalty)}
              />
            </div>
          </Section>

          <Section title="Güvenlik analizi">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric
                label="Risk puanı"
                value={formatNumber(token.securityAnalysis?.riskScore)}
              />

              <Metric
                label="Risk seviyesi"
                value={riskLabel(token.securityAnalysis?.riskLevel)}
              />

              <Metric
                label="Creator payı"
                value={formatPercent(token.securityAnalysis?.creatorPercent)}
              />

              <Metric
                label="Güvenlik önceliği"
                value={`${formatNumber(token.securityPriorityScore)}/100`}
              />

              <Metric
                label="Mint Authority"
                value={authorityLabel(token.securityAnalysis?.mintAuthorityActive)}
                color={
                  token.securityAnalysis?.mintAuthorityActive === true
                    ? "text-red-400"
                    : "text-slate-200"
                }
              />

              <Metric
                label="Freeze Authority"
                value={authorityLabel(token.securityAnalysis?.freezeAuthorityActive)}
                color={
                  token.securityAnalysis?.freezeAuthorityActive === true
                    ? "text-red-400"
                    : "text-slate-200"
                }
              />

              <Metric
                label="Güvenlik verisi"
                value={
                  token.securityFresh
                    ? "Güncel"
                    : "Eski veya eksik"
                }
              />

              <Metric
                label="Güvenlik incelemesi"
                value={
                  token.requiresSecurityReview
                    ? "Bekleniyor"
                    : "Öncelik yok"
                }
              />
            </div>

            {(token.opportunityBlockReasons ?? []).map(
              (reason, index) => (
                <div
                  key={`${reason}-${index}`}
                  className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300"
                >
                  <AlertTriangle
                    size={15}
                    className="shrink-0"
                  />

                  {reason}
                </div>
              )
            )}

            <p className="mt-3 text-xs text-amber-400">
              Düşük risk puanı tokenin güvenli olduğunu
              garanti etmez. Holder analizi kısmidir.
            </p>
          </Section>

          <Section title="Canli rezerv fiyati">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <div className="rounded-lg border border-slate-800 bg-[#080c14] p-3">
                <p className="mb-3 text-xs text-slate-500">
                  SOL / Token
                </p>

                <LivePriceCell
                  token={token}
                  now={now}
                  unavailable={stale}
                />
              </div>

              <Metric
                label="Veri yasi"
                value={
                  getLivePriceAge(token, now) !== null
                    ? (
                        getLivePriceAge(token, now)! / 1000
                      ).toFixed(2) + " sn"
                    : "—"
                }
              />

              <Metric
                label="Veri kaynagi"
                value="Pump.fun rezervleri"
              />

              <Metric
                label="Kapsam kesintisi"
                value={
                  token.livePriceCoverageGap === true
                    ? "Var"
                    : token.livePriceCoverageGap === false
                      ? "Tespit edilmedi"
                      : "Belirsiz"
                }
              />
            </div>

            <p className="mt-3 text-xs text-amber-400">
              Rezervlerden hesaplanan referans fiyattir.
              Jupiter alim veya satim teklifinin yerine gecmez.
            </p>
          </Section>

          <Section title="Piyasa verileri">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric
                label="Market fiyati (USD)"
                value={formatPrice(token.price)}
              />

              <Metric
                label="Market Cap"
                value={formatMoney(token.marketCap)}
              />

              <Metric
                label="Likidite"
                value={formatMoney(token.liquidity)}
              />

              <Metric
                label="Hacim — 5 dk"
                value={formatMoney(token.volume5m)}
              />

              <Metric
                label="Fiyat değişimi — 5 dk"
                value={formatPercent(token.priceChange5m)}
                color={signedColor(token.priceChange5m)}
              />

              <Metric
                label="Fiyat değişimi — 1 sa"
                value={formatPercent(token.priceChange1h)}
                color={signedColor(token.priceChange1h)}
              />
            </div>
          </Section>

          <Section title="Aday uygunluk kriterleri">
            <div className="grid gap-2 md:grid-cols-2">
              {Object.entries(
                token.eligibilityChecks ?? {}
              ).map(([key, value]) => {
                const passed =
                  key === "securityBlocked"
                    ? value === false
                    : value === true;

                return (
                  <div
                    key={key}
                    className="flex items-center gap-2 rounded-lg border border-slate-800 p-2.5 text-xs"
                  >
                    {passed ? (
                      <CheckCircle2
                        size={15}
                        className="shrink-0 text-emerald-400"
                      />
                    ) : (
                      <AlertTriangle
                        size={15}
                        className="shrink-0 text-amber-400"
                      />
                    )}

                    <span className="text-slate-300">
                      {key === "securityBlocked"
                        ? "Güvenlik engeli bulunmuyor"
                        : CHECK_LABELS[key] ?? key}
                    </span>
                  </div>
                );
              })}
            </div>
          </Section>

          <Section title="Pozitif sinyaller">
            {(token.positiveSignals ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">
                Pozitif sinyal kaydedilmedi.
              </p>
            ) : (
              <div className="space-y-2">
                {token.positiveSignals.map(
                  (signal, index) => (
                    <div
                      key={`${signal}-${index}`}
                      className="flex items-start gap-2 text-xs text-emerald-400"
                    >
                      <CheckCircle2
                        size={15}
                        className="shrink-0"
                      />

                      {signal}
                    </div>
                  )
                )}
              </div>
            )}
          </Section>

          <Section title="Riskler ve veri uyarıları">
            <div className="space-y-2">
              {(token.warnings ?? []).map(
                (warning, index) => (
                  <div
                    key={`${warning}-${index}`}
                    className="flex items-start gap-2 text-xs text-amber-300"
                  >
                    <AlertTriangle
                      size={14}
                      className="shrink-0"
                    />

                    {warning}
                  </div>
                )
              )}
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

// ==================================================
// MAIN DASHBOARD
// ==================================================

function ExistingOpportunityDashboard() {
  const [data, setData] =
    useState<OpportunityData | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const [sort, setSort] =
    useState<SortKey>("opportunity");

  const [descending, setDescending] = useState(true);

  const [minScore, setMinScore] = useState("");
  const [minMomentum, setMinMomentum] = useState("");
  const [minQuality, setMinQuality] = useState("");
  const [minNetSol, setMinNetSol] = useState("");
  const [minBuyers, setMinBuyers] = useState("");
  const [maxCurve, setMaxCurve] = useState("");

  const [freshOnly, setFreshOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [selectedMint, setSelectedMint] =
    useState<string | null>(null);

  // ==================================================
  // LIVE DATA FETCHING
  // ==================================================

  useEffect(() => {
    if (paused) return;

    let disposed = false;

    let timer: ReturnType<typeof setTimeout> | undefined;

    let controller: AbortController | null = null;

    async function load() {
      if (disposed) return;

      controller = new AbortController();

      const timeout = setTimeout(
        () => controller?.abort(),
        12000
      );

      try {
        const response = await fetch(
          "/api/opportunities",
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const result = await response.json();

        if (!response.ok || result.success !== true) {
          throw new Error(
            result.message ??
              "Fırsat verileri alınamadı."
          );
        }

        if (
          !result.tokenStats ||
          typeof result.tokenStats !== "object" ||
          Array.isArray(result.tokenStats) ||
          !isNumber(result.updatedAt)
        ) {
          throw new Error("Geçersiz fırsat verisi.");
        }

        if (!disposed) {
          setData(result as OpportunityData);
          setError("");
          setNow(Date.now());
        }
      } catch (err) {
        if (!disposed) {
          setError(
            err instanceof Error
              ? err.name === "AbortError"
                ? "Veri isteği zaman aşımına uğradı."
                : err.message
              : "Bağlantı hatası."
          );
        }
      } finally {
        clearTimeout(timeout);

        if (!disposed) {
          setLoading(false);

          timer = setTimeout(load, REFRESH_MS);
        }
      }
    }

    void load();

    return () => {
      disposed = true;
      controller?.abort();

      if (timer) clearTimeout(timer);
    };
  }, [paused, refreshKey]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // ==================================================
  // DERIVED DATA
  // ==================================================

  const stale =
    !data ||
    data.stale ||
    now - data.updatedAt > STALE_MS ||
    data.updatedAt > now + 1000;

  const live =
    Boolean(data) &&
    !stale &&
    !paused &&
    !error &&
    data?.sourceStatus?.walletConfirmedConnected === true;

  const allTokens = useMemo(() => {
    return Object.values(data?.tokenStats ?? {}).filter(
      (token) =>
        token &&
        typeof token.mint === "string" &&
        /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(token.mint)
    );
  }, [data]);

  const livePriceTokens = allTokens.filter(
    (token) => isLivePriceCurrent(token, now, !live)
  );

  const liveEarlyCount = livePriceTokens.filter(
    (token) => token.earlyEligible === true
  ).length;

  const filteredTokens = useMemo(() => {
    const query = search.trim().toLowerCase();

    function meetsMin(
      value: NullableNumber,
      input: string
    ) {
      if (input.trim() === "") return true;

      const threshold = Number(input);

      return (
        Number.isFinite(threshold) &&
        isNumber(value) &&
        value >= threshold
      );
    }

    function meetsMax(
      value: NullableNumber,
      input: string
    ) {
      if (input.trim() === "") return true;

      const threshold = Number(input);

      return (
        Number.isFinite(threshold) &&
        isNumber(value) &&
        value <= threshold
      );
    }

    return allTokens
      .filter((token) => {
        if (
          query &&
          !`${token.name} ${token.symbol} ${token.mint}`
            .toLowerCase()
            .includes(query)
        ) {
          return false;
        }

        if (filter === "security") {
          if (!token.requiresSecurityReview) return false;
        } else if (
          filter !== "all" &&
          token.opportunityCategory !== filter
        ) {
          return false;
        }

        if (
          freshOnly &&
          (stale || !token.walletFresh || !token.curveFresh)
        ) {
          return false;
        }

        if (!meetsMin(token.opportunityScore, minScore)) {
          return false;
        }

        if (!meetsMin(token.momentumScore, minMomentum)) {
          return false;
        }

        if (!meetsMin(token.dataQualityScore, minQuality)) {
          return false;
        }

        if (!meetsMin(token.solFlow?.netSol, minNetSol)) {
          return false;
        }

        if (
          !meetsMin(
            token.buyerGrowth?.uniqueBuyers5m,
            minBuyers
          )
        ) {
          return false;
        }

        if (!meetsMax(token.curveProgress, maxCurve)) {
          return false;
        }

        return true;
      })
      .sort((a, b) => {
        const first = getSortValue(a, sort);
        const second = getSortValue(b, sort);

        if (!isNumber(first) && !isNumber(second)) {
          return a.mint.localeCompare(b.mint);
        }

        if (!isNumber(first)) return 1;
        if (!isNumber(second)) return -1;

        const difference = descending
          ? second - first
          : first - second;

        return difference || a.mint.localeCompare(b.mint);
      });
  }, [
    allTokens,
    search,
    filter,
    sort,
    descending,
    minScore,
    minMomentum,
    minQuality,
    minNetSol,
    minBuyers,
    maxCurve,
    freshOnly,
    stale,
  ]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredTokens.length / PAGE_SIZE)
  );

  const currentPage = Math.min(page, totalPages);

  const visibleTokens = filteredTokens.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  );

  const selectedToken = selectedMint
    ? data?.tokenStats?.[selectedMint] ?? null
    : null;

  const qualityMaximum = data?.dataQualityMaximum ?? 70;

  function changeFilter(value: Filter) {
    setFilter(value);
    setPage(1);

    if (value === "early" || value === "watching") {
      setSort("momentum");
    } else if (value === "security") {
      setSort("security");
    } else {
      setSort("opportunity");
    }

    setDescending(true);
  }

  function resetFilters() {
    setSearch("");
    setFilter("all");
    setSort("opportunity");
    setDescending(true);

    setMinScore("");
    setMinMomentum("");
    setMinQuality("");
    setMinNetSol("");
    setMinBuyers("");
    setMaxCurve("");

    setFreshOnly(false);
    setPage(1);
  }

  const stats = [
    {
      title: "Analiz edilen",
      value: data?.analyzedCount,
      icon: Radar,
      color: "text-sky-400",
      category: "all" as Filter,
    },
    {
      title: "Uygun adaylar",
      value: data?.eligibleCount,
      icon: Target,
      color: "text-emerald-400",
      category: "qualified" as Filter,
    },
    {
      title: "Erken fırsatlar",
      value: data?.earlyCount,
      icon: Zap,
      color: "text-amber-400",
      category: "early" as Filter,
    },
    {
      title: "Güvenlik önceliği",
      value: data?.securityPriorityCount,
      icon: ShieldCheck,
      color: "text-violet-400",
      category: "security" as Filter,
    },
    {
      title: "İzlenen tokenler",
      value: data?.watchingCount,
      icon: Activity,
      color: "text-sky-400",
      category: "watching" as Filter,
    },
    {
      title: "Engellenenler",
      value: data?.blockedCount,
      icon: AlertTriangle,
      color: "text-red-400",
      category: "blocked" as Filter,
    },
  ];

  // ==================================================
  // RENDER
  // ==================================================

  return (
    <div
      translate="no"
      className="space-y-5 text-slate-200"
    >
      {/* HEADER */}

      <div className={`${PANEL} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3">
                <Target
                  size={23}
                  className="text-emerald-400"
                />
              </div>

              <div>
                <h2 className="text-xl font-bold text-white">
                  Fırsat Merkezi
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  Early Opportunity Engine V
                  {data?.version ?? "1.0.1"}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                live
                  ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                  : "border-amber-500/20 bg-amber-500/10 text-amber-400"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  live
                    ? "animate-pulse bg-emerald-400"
                    : "bg-amber-400"
                }`}
              />

              {paused
                ? "Duraklatıldı"
                : loading
                  ? "Bağlanıyor"
                  : error
                    ? "Bağlantı hatası"
                    : stale
                      ? "Veri eski"
                      : live
                        ? "Canlı"
                        : "Cüzdan bağlantısı kapalı"}
            </span>

            <button
              onClick={() => setPaused((value) => !value)}
              className="rounded-lg border border-slate-700 px-3 py-2 text-xs hover:border-slate-500"
            >
              {paused ? "Devam et" : "Duraklat"}
            </button>

            <button
              onClick={() => {
                setPaused(false);
                setRefreshKey((value) => value + 1);
              }}
              className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs hover:border-emerald-500/40"
            >
              <RefreshCw size={13} />
              Yenile
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-500">
          <span>
            Tur: {formatNumber(data?.round, 0)}
          </span>

          <span>
            Analiz süresi:{" "}
            {formatNumber(data?.durationMs, 0)} ms
          </span>

          <span>
            Hata: {formatNumber(data?.errorCount, 0)}
          </span>

          <span className="flex items-center gap-1.5">
            <Clock size={12} />

            Son güncelleme:{" "}
            {data
              ? formatAge(
                  (now - data.updatedAt) / 1000
                )
              : "—"}
          </span>

          <span>Yenileme: 1 sn</span>
          <span>Panel RPC isteği: 0</span>

          <span className="text-emerald-400">
            Canli fiyat: {livePriceTokens.length}
          </span>

          <span className="text-amber-400">
            Canli erken aday: {liveEarlyCount}
          </span>
        </div>
      </div>

      {/* CONNECTION ERROR */}

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300">
          <AlertTriangle size={18} className="shrink-0" />

          <div>
            <p>{error}</p>

            {data && (
              <p className="mt-1 text-xs">
                Son başarılı kayıt gösteriliyor.
              </p>
            )}
          </div>
        </div>
      )}

      {/* MODEL LIMITATIONS */}

      <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
        <AlertTriangle
          size={17}
          className="mt-0.5 shrink-0 text-amber-400"
        />

        <div className="space-y-1 text-xs text-amber-300">
          <p className="font-semibold">
            Deneysel sinyal modu — Otomatik işlem yapılmaz.
          </p>

          <p className="leading-relaxed text-amber-200/70">
            Model geçmiş performans testinden geçmedi.
            İşlem kapsamı kısmi, event decoder bağımsız
            olarak doğrulanmadı. Puanlar kazanç olasılığı
            veya güvenlik garantisi değildir.
          </p>
        </div>
      </div>

      <Section title="Akıllı Sinyal Merkezi — V1.8.0">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          {(Object.keys(SIGNAL_LABELS) as SignalType[]).map(
            (type) => (
              <div
                key={type}
                className={
                  "rounded-lg border p-3 " +
                  SIGNAL_COLORS[type]
                }
              >
                <p className="text-xs font-bold">
                  {SIGNAL_LABELS[type]}
                </p>
                <p className="mt-2 text-2xl font-bold">
                  {allTokens.filter(
                    (token) =>
                      getSignalType(token, !live, now) === type
                  ).length}
                </p>
              </div>
            )
          )}
        </div>

        <div className="mt-4 space-y-2">
          {allTokens
            .filter((token) =>
              ["STRONG_BUY", "BUY", "SELL", "AVOID"].includes(
                getSignalType(token, !live, now)
              )
            )
            .sort(
              (a, b) =>
                b.opportunityScore - a.opportunityScore
            )
            .slice(0, 30)
            .map((token) => (
              <button
                key={token.mint}
                onClick={() => setSelectedMint(token.mint)}
                className="flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#080c14] p-3 text-left hover:border-slate-500"
              >
                <div>
                  <p className="font-bold text-white">
                    {token.symbol}
                  </p>
                  <p className="text-xs text-slate-500">
                    {token.name}
                  </p>
                </div>

                <div className="text-xs text-slate-300">
                  Fırsat: {formatNumber(token.opportunityScore)}/100
                </div>

                <div className="text-xs text-slate-300">
                  <LivePriceCell
                    token={token}
                    now={now}
                    unavailable={!live}
                  />

                  <p className="mt-1 text-[10px] text-slate-500">
                    Market: {formatPrice(token.price)}
                  </p>
                </div>

                <SignalBadge
                  token={token}
                  unavailable={!live}
                  now={now}
                />
              </button>
            ))}

          {!allTokens.some((token) =>
            ["STRONG_BUY", "BUY", "SELL", "AVOID"].includes(
              getSignalType(token, !live, now)
            )
          ) && (
            <p className="py-5 text-center text-sm text-slate-500">
              Şu anda aktif alım veya risk sinyali bulunmuyor.
            </p>
          )}
        </div>

        <p className="mt-4 text-xs text-amber-400">
          Sinyaller deneysel olup geçmiş performansla
          doğrulanmamıştır. Otomatik işlem yapılmaz.
        </p>
      </Section>

      {/* STAT CARDS */}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-6">
        {stats.map((stat) => (
          <button
            key={stat.title}
            onClick={() => changeFilter(stat.category)}
            className={`${PANEL} p-4 text-left transition hover:border-slate-600 ${
              filter === stat.category
                ? "ring-1 ring-emerald-500/40"
                : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400">
                {stat.title}
              </span>

              <stat.icon
                size={17}
                className={stat.color}
              />
            </div>

            <div className={`mt-3 text-2xl font-bold ${stat.color}`}>
              {formatNumber(stat.value, 0)}
            </div>
          </button>
        ))}
      </div>

      {/* DATA SOURCES */}

      <Section title="Veri kaynakları ve güncellik">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            {
              name: "Cüzdan",
              count: data?.diagnostics?.walletFreshCount,
              available:
                data?.sourceStatus?.wallets === true &&
                data?.sourceStatus?.walletConfirmedConnected === true,
              icon: Wallet,
            },
            {
              name: "Bonding Curve",
              count: data?.diagnostics?.curveFreshCount,
              available: data?.sourceStatus?.curves === true,
              icon: Gauge,
            },
            {
              name: "Market",
              count: data?.diagnostics?.marketFreshCount,
              available: data?.sourceStatus?.market === true,
              icon: TrendingUp,
            },
            {
              name: "Güvenlik",
              count: data?.diagnostics?.securityFreshCount,
              available: data?.sourceStatus?.security === true,
              icon: ShieldCheck,
            },
          ].map((source) => (
            <div
              key={source.name}
              className="rounded-lg border border-slate-800 bg-[#080c14] p-3"
            >
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <source.icon size={15} />

                {source.name}

                <span
                  className={`ml-auto h-2 w-2 rounded-full ${
                    source.available && !stale
                      ? "bg-emerald-500"
                      : "bg-slate-600"
                  }`}
                />
              </div>

              <div className="mt-3 text-lg font-semibold">
                {formatNumber(source.count, 0)}

                <span className="ml-1 text-xs font-normal text-slate-500">
                  / {formatNumber(data?.analyzedCount, 0)}
                </span>
              </div>

              <p className="mt-1 text-[11px] text-slate-500">
                Güncel analiz kaydı
              </p>
            </div>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric
            label="Aktif SOL Curve"
            value={formatNumber(data?.diagnostics?.activeSolCurveCount, 0)}
          />

          <Metric
            label="Güvenlik kriterleri bilinen"
            value={formatNumber(data?.diagnostics?.securityChecksKnownCount, 0)}
          />

          <Metric
            label="Curve geçmişi bulunan"
            value={formatNumber(data?.diagnostics?.curveHistoryAvailableCount, 0)}
          />

          <Metric
            label="Pozitif net SOL"
            value={formatNumber(data?.diagnostics?.positiveNetSolCount, 0)}
          />
        </div>
      </Section>

      {/* FILTERS */}

      <div className={`${PANEL} p-4`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Search size={17} className="text-slate-400" />

            <h3 className="text-sm font-semibold">
              Fırsat filtreleri
            </h3>
          </div>

          <button
            onClick={resetFilters}
            className="text-xs text-slate-400 hover:text-white"
          >
            Filtreleri sıfırla
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              onClick={() => changeFilter(item.value)}
              className={`rounded-lg border px-3 py-2 text-xs transition ${
                filter === item.value
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-slate-800 text-slate-400 hover:text-white"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <input
            className={INPUT}
            placeholder="Token, sembol veya contract..."
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />

          <select
            className={INPUT}
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as SortKey);
              setPage(1);
            }}
          >
            <option value="opportunity">Fırsat puanı</option>
            <option value="momentum">Momentum puanı</option>
            <option value="quality">Veri kalitesi</option>
            <option value="netSol">Net SOL</option>
            <option value="buyers">Alıcı sayısı</option>
            <option value="curve">Curve ilerlemesi</option>
            <option value="security">Güvenlik önceliği</option>
            <option value="newest">Tespit zamanı</option>
          </select>

          <button
            onClick={() => {
              setDescending((value) => !value);
              setPage(1);
            }}
            className={`${INPUT} flex items-center justify-center gap-2`}
          >
            <ArrowDownUp size={14} />

            {descending
              ? "Büyükten küçüğe"
              : "Küçükten büyüğe"}
          </button>

          <label className={`${INPUT} flex items-center gap-2`}>
            <input
              type="checkbox"
              checked={freshOnly}
              onChange={(event) => {
                setFreshOnly(event.target.checked);
                setPage(1);
              }}
              className="accent-emerald-500"
            />

            <span>Güncel cüzdan ve Curve</span>
          </label>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {[
            {
              label: "Min. fırsat",
              value: minScore,
              setter: setMinScore,
              max: 100,
              min: 0,
            },
            {
              label: "Min. momentum",
              value: minMomentum,
              setter: setMinMomentum,
              max: 100,
              min: 0,
            },
            {
              label: "Min. veri kalitesi",
              value: minQuality,
              setter: setMinQuality,
              max: qualityMaximum,
              min: 0,
            },
            {
              label: "Min. net SOL",
              value: minNetSol,
              setter: setMinNetSol,
              max: undefined,
              min: undefined,
            },
            {
              label: "Min. alıcı",
              value: minBuyers,
              setter: setMinBuyers,
              max: undefined,
              min: 0,
            },
            {
              label: "Maks. Curve %",
              value: maxCurve,
              setter: setMaxCurve,
              max: 100,
              min: 0,
            },
          ].map((field) => (
            <label key={field.label}>
              <span className="mb-1.5 block text-xs text-slate-500">
                {field.label}
              </span>

              <input
                type="number"
                step="any"
                min={field.min}
                max={field.max}
                value={field.value}
                placeholder="Tümü"
                className={`${INPUT} w-full`}
                onChange={(event) => {
                  field.setter(event.target.value);
                  setPage(1);
                }}
              />
            </label>
          ))}
        </div>
      </div>

      {/* TOKEN TABLE */}

      <div className={`${PANEL} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-4">
          <div className="flex items-center gap-2">
            <Radar size={18} className="text-emerald-400" />

            <h3 className="text-sm font-semibold">
              Fırsat radar tablosu
            </h3>
          </div>

          <span className="text-xs text-slate-500">
            {filteredTokens.length} / {allTokens.length} token
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1620px] text-left">
            <thead className="border-b border-slate-800 bg-[#080c14]">
              <tr>
                {[
                  "TOKEN",
                  "KATEGORİ",
                  "YAŞ",
                  "FIRSAT",
                  "MOMENTUM",
                  "VERİ",
                  "NET SOL 5DK",
                  "ALICI 5DK",
                  "ALIM %",
                  "CURVE",
                  "CANLI FIYAT (SOL)",
                  "MCAP",
                  "CREATOR SATIŞ",
                  "VERİ DURUMU",
                  "DETAY",
                ].map((title) => (
                  <th
                    key={title}
                    className="whitespace-nowrap px-3 py-3.5 text-[10px] font-semibold tracking-wide text-slate-500"
                  >
                    {title}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {visibleTokens.map((token) => (
                <tr
                  key={token.mint}
                  className="border-b border-slate-800/60 transition hover:bg-slate-800/20"
                >
                  <td className="px-3 py-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-xs font-bold text-slate-300">
                        {(token.symbol || "?")
                          .slice(0, 2)
                          .toUpperCase()}
                      </div>

                      <div className="min-w-0">
                        <button
                          onClick={() => setSelectedMint(token.mint)}
                          className="block max-w-[130px] truncate text-sm font-semibold text-white hover:text-emerald-400"
                          title={token.symbol}
                        >
                          {token.symbol}
                        </button>

                        <p
                          title={token.name}
                          className="max-w-[130px] truncate text-[11px] text-slate-500"
                        >
                          {token.name}
                        </p>

                        <a
                          href={`https://solscan.io/token/${encodeURIComponent(token.mint)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-block font-mono text-[10px] text-slate-500 hover:text-emerald-400"
                        >
                          {shortMint(token.mint)}
                        </a>
                      </div>
                    </div>
                  </td>

                  <td className="px-3 py-4">
                    <CategoryBadge
                      category={token.opportunityCategory}
                    />

                    {token.requiresSecurityReview && (
                      <div className="mt-1 text-[10px] text-amber-400">
                        Güvenlik bekliyor
                      </div>
                    )}
                  </td>

                  <td className="whitespace-nowrap px-3 py-4 text-xs text-slate-400">
                    {formatAge(tokenAge(token, now))}
                  </td>

                  <td className="px-3 py-4">
                    <ScoreBar value={token.opportunityScore} />
                  </td>

                  <td className="px-3 py-4">
                    <ScoreBar value={token.momentumScore} />
                  </td>

                  <td className="px-3 py-4">
                    <ScoreBar
                      value={token.dataQualityScore}
                      maximum={
                        token.dataQualityMaximum ??
                        qualityMaximum
                      }
                    />
                  </td>

                  <td
                    className={`whitespace-nowrap px-3 py-4 text-xs font-semibold ${signedColor(
                      token.solFlow?.netSol
                    )}`}
                  >
                    {formatSignedSol(token.solFlow?.netSol)}
                  </td>

                  <td className="px-3 py-4 text-xs">
                    <div className="flex items-center gap-1.5">
                      <Users size={13} className="text-slate-500" />

                      {formatNumber(
                        token.buyerGrowth?.uniqueBuyers5m,
                        0
                      )}
                    </div>
                  </td>

                  <td className="whitespace-nowrap px-3 py-4 text-xs">
                    {formatPercent(token.tradingPressure?.buyRatio5m)}
                  </td>

                  <td className="px-3 py-4">
                    <ScoreBar value={token.curveProgress} />
                  </td>

                  <td className="px-3 py-4">
                    <LivePriceCell
                      token={token}
                      now={now}
                      unavailable={!live}
                    />
                  </td>

                  <td className="whitespace-nowrap px-3 py-4 text-xs">
                    {formatMoney(token.marketCap)}
                  </td>

                  <td
                    className={`px-3 py-4 text-xs ${
                      (token.whaleActivity?.creatorSells ?? 0) > 0
                        ? "text-red-400"
                        : "text-slate-400"
                    }`}
                  >
                    {formatNumber(token.whaleActivity?.creatorSells, 0)}
                  </td>

                  <td className="px-3 py-4">
                    <div className="flex items-center gap-2">
                      <FreshnessDot
                        label="Cüzdan"
                        fresh={!stale && token.walletFresh}
                      />

                      <FreshnessDot
                        label="Curve"
                        fresh={!stale && token.curveFresh}
                      />

                      <FreshnessDot
                        label="Market"
                        fresh={!stale && token.marketFresh}
                      />

                      <FreshnessDot
                        label="Güvenlik"
                        fresh={!stale && token.securityFresh}
                      />
                    </div>

                    <div className="mt-1.5 text-[9px] text-slate-500">
                      W / C / M / S
                    </div>
                  </td>

                  <td className="px-3 py-4">
                    <button
                      onClick={() => setSelectedMint(token.mint)}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-emerald-500/40 hover:text-emerald-400"
                    >
                      İncele
                    </button>
                  </td>
                </tr>
              ))}

              {visibleTokens.length === 0 && (
                <tr>
                  <td
                    colSpan={15}
                    className="px-5 py-16 text-center"
                  >
                    <Radar
                      size={32}
                      className="mx-auto mb-4 text-slate-600"
                    />

                    <p className="text-sm text-slate-400">
                      {loading
                        ? "Fırsat verileri yükleniyor..."
                        : !data
                          ? "Fırsat motorundan veri bekleniyor."
                          : "Filtrelere uygun token bulunamadı."}
                    </p>

                    {data && (
                      <button
                        onClick={resetFilters}
                        className="mt-3 text-xs text-emerald-400"
                      >
                        Filtreleri sıfırla
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* PAGINATION */}

        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-xs text-slate-500">
            Sayfa {currentPage} / {totalPages}
          </p>

          <div className="flex items-center gap-2">
            <button
              disabled={currentPage <= 1}
              onClick={() =>
                setPage(Math.max(1, currentPage - 1))
              }
              className="rounded-lg border border-slate-800 px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-30"
            >
              Önceki
            </button>

            <button
              disabled={currentPage >= totalPages}
              onClick={() =>
                setPage(
                  Math.min(totalPages, currentPage + 1)
                )
              }
              className="rounded-lg border border-slate-800 px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-30"
            >
              Sonraki
            </button>
          </div>
        </div>
      </div>

      {/* DIAGNOSTICS */}

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="En sık veri ve analiz uyarıları">
          {Object.entries(
            data?.diagnostics?.warningCounts ?? {}
          )
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([warning, count]) => (
              <div
                key={warning}
                className="flex items-start justify-between gap-3 border-b border-slate-800/60 py-3 text-xs"
              >
                <span className="text-slate-400">
                  {warning}
                </span>

                <span className="shrink-0 font-semibold text-amber-400">
                  {count}
                </span>
              </div>
            ))}

          {Object.keys(
            data?.diagnostics?.warningCounts ?? {}
          ).length === 0 && (
            <p className="text-xs text-slate-500">
              Uyarı kaydı bulunmuyor.
            </p>
          )}
        </Section>

        <Section title="Güvenlik engelleme nedenleri">
          {Object.entries(
            data?.diagnostics?.blockReasonCounts ?? {}
          )
            .sort((a, b) => b[1] - a[1])
            .map(([reason, count]) => (
              <div
                key={reason}
                className="flex items-start justify-between gap-3 border-b border-slate-800/60 py-3 text-xs"
              >
                <span className="text-slate-400">
                  {reason}
                </span>

                <span className="shrink-0 font-semibold text-red-400">
                  {count}
                </span>
              </div>
            ))}

          {Object.keys(
            data?.diagnostics?.blockReasonCounts ?? {}
          ).length === 0 && (
            <p className="text-xs text-slate-500">
              Engelleme kaydı bulunmuyor.
            </p>
          )}
        </Section>
      </div>

      {/* FOOTER */}

      <div className="flex flex-wrap justify-between gap-2 border-t border-slate-800 pt-4 text-[11px] text-slate-600">
        <span>
          MEME RADAR PRO V1.8.5 — LIVE PRICE DASHBOARD
        </span>

        <span>
          Yerel analiz • Solana • Pump.fun
        </span>
      </div>

      {/* TOKEN MODAL */}

      {selectedToken && (
        <TokenDetail
          key={selectedToken.mint}
          token={selectedToken}
          now={now}
          stale={!live}
          onClose={() => setSelectedMint(null)}
        />
      )}

      {selectedMint && !selectedToken && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl border border-slate-700 bg-[#0c111c] p-4 text-sm text-slate-300">
          Token artık güncel takip listesinde bulunmuyor.

          <button
            onClick={() => setSelectedMint(null)}
            aria-label="Kapat"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

export default function OpportunityDashboard() {
  return (
    <>
      <EarlyOpportunityPanel />
      <ExistingOpportunityDashboard />
    </>
  );
}
