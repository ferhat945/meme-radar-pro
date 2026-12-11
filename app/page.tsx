
"use client";

import WalletDashboard from "./components/WalletDashboard";
import OpportunityDashboard from "./components/OpportunityDashboard";
import TokenAnalysisDashboard from "./components/TokenAnalysisDashboard";
import PaperTradingDashboard from "./components/PaperTradingDashboard";
import StrategyDashboard from "./components/StrategyDashboard";
import RealTradingDashboard from "./components/RealTradingDashboard";
import SettingsDashboard from "./components/SettingsDashboard";

import { useEffect, useState } from "react";
import {
  Radar,
  Activity,
  ShieldCheck,
  Wallet,
  Star,
  Settings,
  Search,
  Copy,
  ExternalLink,
  Database,
  Radio,
  Play,
  Pause,
  Check,
  Clock,
  ChartNoAxesCombined,
  Gauge,
  Layers,
  AlertTriangle,
  X,
} from "lucide-react";

// ==========================================
// MEME RADAR PRO V0.9.2
// ==========================================

type Token = {
  mint: string;
  name: string;
  symbol: string;
  platform: string;
  signature: string;
  slot: number;
  signers: string[];
  metadataUrl: string;
  imageUrl: string;
  createdAt: number | null;
  detectedAt: number;

  price: number | null;
  marketCap: number | null;
  liquidity: number | null;
  volume: number | null;

  marketStatus?: string;
  marketUpdatedAt?: number;

  volume5m?: number | null;
  volume1h?: number | null;
  buys5m?: number | null;
  sells5m?: number | null;
  buyRatio?: number | null;
  priceChange5m?: number | null;

  // BONDING CURVE

  curveStatus?: string;
  curveAddress?: string;
  curveProgress?: number | null;
  curveProgressEstimated?: boolean;
  curveComplete?: boolean | null;
  curveCreator?: string | null;
  curveMayhemMode?: boolean | null;
  curveQuoteMint?: string | null;
  curveIsSolPair?: boolean | null;

  realSolReserves?: number | null;
  virtualSolReserves?: number | null;
  realTokenReserves?: number | null;
  virtualTokenReserves?: number | null;

  curveTotalSupply?: number | null;
  curvePriceSol?: number | null;
  curveMarketCapSol?: number | null;
  curveUpdatedAt?: number;

  curveRawRealQuote?: string;
  curveRawVirtualQuote?: string;
  curveAccountDataLength?: number;

  // SECURITY ENGINE

  securityStatus?: string;
  securityUpdatedAt?: number;

  riskScore?: number | null;
  riskLevel?: string;
  riskScoreProvisional?: boolean;

  tokenProgram?: string;
  mintAuthorityActive?: boolean | null;
  freezeAuthorityActive?: boolean | null;

  mintAuthority?: string | null;
  freezeAuthority?: string | null;

  creatorPercent?: number | null;
  top1HolderPercent?: number | null;
  top5HolderPercent?: number | null;
  top10HolderPercent?: number | null;

  securityWarnings?: string[];
  securityFlags?: string[];
  tokenExtensions?: unknown[];
};

// ==========================================
// MENU
// ==========================================

const menu = [
  { name: "Canlı Radar", icon: Radar },
  { name: "Fırsat Merkezi", icon: Gauge },
  { name: "Token Analizi", icon: ChartNoAxesCombined },
  { name: "Güvenlik Analizi", icon: ShieldCheck },
  { name: "Cüzdan Takibi", icon: Wallet },
  { name: "Takip Listem", icon: Star },
  { name: "Sanal İşlemler", icon: Activity },
  { name: "Gerçek İşlemler", icon: Wallet },
  { name: "Strateji Performansı", icon: Activity },
  { name: "Ayarlar", icon: Settings },
];

const inputClass =
  "w-full rounded-lg border border-slate-800 bg-[#080c14] px-3 py-3 text-sm text-slate-200 outline-none focus:border-emerald-500";

const panelClass =
  "rounded-xl border border-slate-800 bg-[#0c111c]";

const cellClass = "px-4 py-4";

const CURVE_STALE_MS = 120000;
const SECURITY_STALE_MS = 300000;

// ==========================================
// FORMATLAMA
// ==========================================

function isNumber(
  value: number | null | undefined
): value is number {
  return typeof value === "number" &&
    Number.isFinite(value);
}

function formatAge(
  timestamp: number | null | undefined,
  now: number
) {
  if (!timestamp || !now) return "—";

  const seconds = Math.max(
    0,
    Math.floor((now - timestamp) / 1000)
  );

  if (seconds < 60) return `${seconds} sn`;
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)} dk`;
  if (seconds < 86400)
    return `${Math.floor(seconds / 3600)} sa`;

  return `${Math.floor(seconds / 86400)} gün`;
}

function formatMoney(
  value: number | null | undefined
) {
  if (!isNumber(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPrice(
  value: number | null | undefined
) {
  if (!isNumber(value)) return "—";

  return "$" + (
    value === 0
      ? "0"
      : value < 0.000001
        ? value.toExponential(3)
        : value.toLocaleString("en-US", {
            maximumFractionDigits: 10,
          })
  );
}

function formatPercent(
  value: number | null | undefined
) {
  return isNumber(value)
    ? `${value.toFixed(2)}%`
    : "—";
}

function formatSol(
  value: number | null | undefined,
  digits = 4
) {
  if (!isNumber(value)) return "—";

  return value.toLocaleString("en-US", {
    maximumFractionDigits: digits,
  }) + " SOL";
}

function formatSolPrice(
  value: number | null | undefined
) {
  if (!isNumber(value)) return "—";
  return `${value.toFixed(12)} SOL`;
}

function formatTokenAmount(
  value: number | null | undefined
) {
  if (!isNumber(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 3,
  }).format(value);
}

function formatBoolean(
  value: boolean | null | undefined
) {
  if (value == null) return "Bilinmiyor";
  return value ? "Evet" : "Hayır";
}

function shortAddress(address: string) {
  return address.slice(0, 6) +
    "..." + address.slice(-4);
}

function meetsBound(
  value: number | null | undefined,
  bound: string,
  upper = false
) {
  if (bound === "") return true;

  const limit = Number(bound);

  if (
    !Number.isFinite(limit) ||
    !isNumber(value)
  ) return false;

  return upper
    ? value <= limit
    : value >= limit;
}

// ==========================================
// CURVE YARDIMCILARI
// ==========================================

function hasCurve(token: Token) {
  return token.curveStatus === "active" ||
    token.curveStatus === "completed";
}

function isCurveStale(
  token: Token,
  now: number
) {
  return Boolean(
    now > 0 &&
    token.curveUpdatedAt &&
    now - token.curveUpdatedAt > CURVE_STALE_MS
  );
}

function curveStatusText(token: Token) {
  switch (token.curveStatus) {
    case "active":
      return "Aktif";
    case "completed":
      return "Tamamlandı";
    case "not_found":
      return "Hesap bulunamadı";
    default:
      return "Bekleniyor";
  }
}

function curveStatusColor(token: Token) {
  switch (token.curveStatus) {
    case "active":
      return "text-cyan-400";
    case "completed":
      return "text-emerald-400";
    case "not_found":
      return "text-red-400";
    default:
      return "text-slate-500";
  }
}

function curveBarColor(progress: number) {
  if (progress >= 80) return "bg-emerald-500";
  if (progress >= 50) return "bg-amber-500";
  if (progress >= 20) return "bg-cyan-500";
  return "bg-blue-500";
}

function curveTextColor(progress: number) {
  if (progress >= 80) return "text-emerald-400";
  if (progress >= 50) return "text-amber-400";
  if (progress >= 20) return "text-cyan-400";
  return "text-blue-400";
}

// ==========================================
// SECURITY YARDIMCILARI
// ==========================================

function hasSecurity(token: Token) {
  return token.securityStatus === "analyzed";
}

function securityScore(token: Token) {
  if (!hasSecurity(token)) return null;

  const score = token.riskScore;

  return isNumber(score) &&
    score >= 0 &&
    score <= 100
    ? score
    : null;
}

function isSecurityStale(
  token: Token,
  now: number
) {
  return Boolean(
    now > 0 &&
    token.securityUpdatedAt &&
    now - token.securityUpdatedAt >
      SECURITY_STALE_MS
  );
}

function isSecurityFresh(
  token: Token,
  now: number
) {
  return hasSecurity(token) &&
    now > 0 &&
    isNumber(token.securityUpdatedAt) &&
    token.securityUpdatedAt > 0 &&
    token.securityUpdatedAt <= now &&
    !isSecurityStale(token, now);
}

function normalizedRisk(token: Token) {
  if (!hasSecurity(token)) return "unknown";

  return typeof token.riskLevel === "string"
    ? token.riskLevel.toLowerCase()
    : "unknown";
}

function riskText(token: Token) {
  if (token.securityStatus === "error")
    return "Analiz hatası";

  if (!hasSecurity(token))
    return "Analiz bekleniyor";

  if (securityScore(token) === null)
    return "Puan bilinmiyor";

  switch (normalizedRisk(token)) {
    case "low":
      return "Düşük geçici puan";
    case "medium":
      return "Orta geçici risk";
    case "high":
      return "Yüksek geçici risk";
    case "critical":
      return "Kritik geçici risk";
    default:
      return "Geçici puan";
  }
}

function riskColor(token: Token) {
  if (!hasSecurity(token))
    return "text-slate-500";

  switch (normalizedRisk(token)) {
    case "low":
      return "text-cyan-400";
    case "medium":
      return "text-amber-400";
    case "high":
      return "text-orange-400";
    case "critical":
      return "text-red-400";
    default:
      return "text-slate-400";
  }
}

function authorityText(
  value: boolean | null | undefined
) {
  if (value == null) return "Bilinmiyor";
  return value ? "Açık" : "Kapalı";
}

function authorityColor(
  value: boolean | null | undefined
) {
  if (value == null) return "text-slate-500";

  return value
    ? "text-red-400"
    : "text-emerald-400";
}

function holderColor(
  value: number | null | undefined
) {
  if (!isNumber(value))
    return "text-slate-500";

  if (value >= 50)
    return "text-red-400";

  if (value >= 20)
    return "text-amber-400";

  return "text-slate-200";
}

function getWarnings(token: Token) {
  if (!hasSecurity(token)) return [];

  const warnings: string[] = [];

  if (Array.isArray(token.securityWarnings)) {
    warnings.push(
      ...token.securityWarnings.filter(
        (item): item is string =>
          typeof item === "string"
      )
    );
  }

  if (Array.isArray(token.securityFlags)) {
    warnings.push(
      ...token.securityFlags.filter(
        (item): item is string =>
          typeof item === "string"
      )
    );
  }

  if (token.mintAuthorityActive === true) {
    warnings.push("Mint Authority açık.");
  }

  if (token.freezeAuthorityActive === true) {
    warnings.push("Freeze Authority açık.");
  }

  if (
    isNumber(token.top1HolderPercent) &&
    token.top1HolderPercent >= 20
  ) {
    warnings.push(
      "Örneklenen en büyük hesapta yüksek yoğunlaşma. Havuz ve yatırımcı hesapları ayrıştırılmalı."
    );
  }

  if (
    isNumber(token.top10HolderPercent) &&
    token.top10HolderPercent >= 50
  ) {
    warnings.push(
      "İlk 10 örnek hesapta yüksek token yoğunlaşması."
    );
  }

  if (
    isNumber(token.creatorPercent) &&
    token.creatorPercent >= 10
  ) {
    warnings.push(
      "Raporlanan creator payı %10 veya üzerinde."
    );
  }

  if (
    token.top1HolderPercent === 0 ||
    token.top10HolderPercent === 0
  ) {
    warnings.push(
      "Sıfır holder oranı, dağılımın doğrulandığı anlamına gelmez."
    );
  }

  if (
    token.mintAuthorityActive == null ||
    token.freezeAuthorityActive == null
  ) {
    warnings.push(
      "Authority bilgilerinin bir bölümü eksik."
    );
  }

  return [...new Set(warnings)];
}

// ==========================================
// ORTAK BILESENLER
// ==========================================

function NumberFilter({
  label,
  value,
  onChange,
  placeholder,
  max,
  step = "any",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  max?: number;
  step?: string;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs text-slate-400">
        {label}
      </span>
      <input
        type="number"
        min="0"
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? "Limitsiz"}
        className={inputClass}
      />
    </label>
  );
}

function SelectFilter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs text-slate-400">
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function CheckFilter({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 py-3 text-sm text-slate-400">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) =>
          onChange(e.target.checked)
        }
        className="h-4 w-4 accent-emerald-500"
      />
      <span>{label}</span>
    </label>
  );
}

function InfoCard({
  label,
  value,
  color = "text-slate-200",
}: {
  label: string;
  value: string | number;
  color?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-800 bg-[#101725] p-4">
      <p className="text-xs text-slate-500">
        {label}
      </p>
      <p className={`mt-2 break-all text-lg font-semibold ${color}`}>
        {value}
      </p>
    </div>
  );
}

function InfoRows({
  rows,
}: {
  rows: [string, string][];
}) {
  return (
    <div className="space-y-3 text-xs">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="flex justify-between gap-3 border-b border-slate-800/70 pb-3"
        >
          <span className="text-slate-500">
            {label}
          </span>
          <span className="break-all text-right text-slate-200">
            {value}
          </span>
        </div>
      ))}
    </div>
  );
}

// ==========================================
// CURVE PROGRESS
// ==========================================

function CurveProgress({
  token,
  now,
  large = false,
}: {
  token: Token;
  now: number;
  large?: boolean;
}) {
  const progress = token.curveProgress;
  const stale = isCurveStale(token, now);

  if (!isNumber(progress)) {
    return (
      <div className={large ? "w-full" : "min-w-36"}>
        <p className="text-xs text-slate-500">
          {hasCurve(token)
            ? "Bilinmiyor"
            : curveStatusText(token)}
        </p>
        <div className="mt-2 h-2 rounded-full bg-slate-800" />
        {stale && (
          <p className="mt-1 text-[10px] text-amber-400">
            Eski veri
          </p>
        )}
      </div>
    );
  }

  const safeProgress = Math.max(
    0,
    Math.min(100, progress)
  );

  return (
    <div className={large ? "w-full" : "min-w-36"}>
      <div className="flex items-center justify-between gap-3">
        <span className={`font-semibold ${curveTextColor(safeProgress)} ${large ? "text-2xl" : "text-sm"}`}>
          {safeProgress.toFixed(2)}%
        </span>

        <span className="text-[10px] text-slate-500">
          {token.curveComplete
            ? "Tamamlandı"
            : token.curveProgressEstimated
              ? "Tahmini"
              : "Curve"}
        </span>
      </div>

      <div className={`mt-2 overflow-hidden rounded-full bg-slate-800 ${large ? "h-3" : "h-2"}`}>
        <div
          className={`h-full rounded-full transition-all duration-500 ${curveBarColor(safeProgress)}`}
          style={{ width: `${safeProgress}%` }}
        />
      </div>

      <div className="mt-1 flex justify-between gap-2">
        <span className="text-[10px] text-slate-500">
          {token.curveUpdatedAt
            ? formatAge(token.curveUpdatedAt, now) + " önce"
            : "—"}
        </span>

        {stale && (
          <span className="text-[10px] text-amber-400">
            Eski veri
          </span>
        )}
      </div>
    </div>
  );
}

// ==========================================
// RISK GOSTERGESI
// ==========================================

function RiskBadge({
  token,
  now,
}: {
  token: Token;
  now: number;
}) {
  const score = securityScore(token);
  const warnings = getWarnings(token);

  return (
    <div className="min-w-36">
      <p className={`font-bold ${riskColor(token)}`}>
        {score === null ? "—" : `${score}/100`}
      </p>

      <p className={`mt-1 text-[10px] ${riskColor(token)}`}>
        {riskText(token)}
      </p>

      {score !== null && (
        <div className="mt-2 h-1.5 w-24 overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full rounded-full bg-orange-500"
            style={{ width: `${score}%` }}
          />
        </div>
      )}

      {warnings.length > 0 && (
        <div className="mt-2 flex items-center gap-1 text-[10px] text-amber-400">
          <AlertTriangle size={12} />
          <span>{warnings.length} uyarı</span>
        </div>
      )}

      {token.securityUpdatedAt && (
        <p className="mt-1 text-[10px] text-slate-500">
          {formatAge(token.securityUpdatedAt, now)} önce
        </p>
      )}

      {isSecurityStale(token, now) && (
        <p className="mt-1 text-[10px] text-amber-400">
          Eski analiz
        </p>
      )}
    </div>
  );
}

function AuthorityBadge({
  value,
}: {
  value: boolean | null | undefined;
}) {
  return (
    <span className={`text-xs font-medium ${authorityColor(value)}`}>
      {authorityText(value)}
    </span>
  );
}

// ==========================================
// TOKEN LINKLERI
// ==========================================

function TokenLinks({
  mint,
  large = false,
}: {
  mint: string;
  large?: boolean;
}) {
  const links = [
    {
      name: large ? "Pump.fun" : "Pump",
      href: `https://pump.fun/coin/${mint}`,
      color: "text-emerald-400",
    },
    {
      name: large ? "DEX Screener" : "DEX",
      href: `https://dexscreener.com/solana/${mint}`,
      color: "text-cyan-400",
    },
    {
      name: large ? "Solscan" : "Scan",
      href: `https://solscan.io/token/${mint}`,
      color: "text-purple-400",
    },
    {
      name: "Jupiter",
      href: `https://jup.ag/swap/SOL-${mint}`,
      color: "text-amber-400",
    },
  ];

  return (
    <div className={large ? "grid grid-cols-2 gap-3" : "flex gap-3"}>
      {links.map((link) => (
        <a
          key={link.name}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className={
            large
              ? `rounded-lg border border-slate-800 bg-slate-800/30 p-3 text-center ${link.color} hover:bg-slate-800`
              : `${link.color} hover:underline`
          }
        >
          {link.name}
        </a>
      ))}
    </div>
  );
}

function TokenIdentity({
  token,
}: {
  token: Token;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-purple-500/10 font-bold text-purple-400">
        {(token.symbol || "?").slice(0, 2)}
      </div>

      <div>
        <p className="max-w-36 truncate font-bold text-white">
          {token.symbol || "Bilinmiyor"}
        </p>
        <p className="max-w-36 truncate text-xs text-slate-500">
          {token.name}
        </p>
        <p className={`mt-1 text-[10px] ${token.marketStatus === "indexed" ? "text-emerald-500" : "text-slate-600"}`}>
          {token.marketStatus === "indexed"
            ? "DEX verisi mevcut"
            : "DEX bekleniyor"}
        </p>
      </div>
    </div>
  );
}

// ==========================================
// SECURITY DETAY BILESENI
// ==========================================

function SecurityDetails({
  token,
  now,
}: {
  token: Token;
  now: number;
}) {
  const analyzed = hasSecurity(token);
  const warnings = getWarnings(token);

  return (
    <section className="mb-6 rounded-xl border border-purple-500/20 bg-[#080c14] p-5">

      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ShieldCheck
            size={24}
            className="text-purple-400"
          />
          <div>
            <h3 className="font-semibold text-white">
              Token Güvenlik Analizi
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Security Engine V0.8
            </p>
          </div>
        </div>

        <RiskBadge token={token} now={now} />
      </div>

      {!analyzed ? (
        <div className="rounded-lg border border-slate-800 p-6 text-center text-sm text-slate-500">
          {token.securityStatus === "error"
            ? "Güvenlik analizi başarısız oldu."
            : "Bu token henüz güvenlik motoru tarafından analiz edilmedi."}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">

            <InfoCard
              label="Mint Authority"
              value={authorityText(token.mintAuthorityActive)}
              color={authorityColor(token.mintAuthorityActive)}
            />

            <InfoCard
              label="Freeze Authority"
              value={authorityText(token.freezeAuthorityActive)}
              color={authorityColor(token.freezeAuthorityActive)}
            />

            <InfoCard
              label="Creator Payı (raporlanan)"
              value={formatPercent(token.creatorPercent)}
              color={holderColor(token.creatorPercent)}
            />

            <InfoCard
              label="Top 1 Hesap (örnek)"
              value={formatPercent(token.top1HolderPercent)}
              color={holderColor(token.top1HolderPercent)}
            />

            <InfoCard
              label="Top 5 Hesap (örnek)"
              value={formatPercent(token.top5HolderPercent)}
              color={holderColor(token.top5HolderPercent)}
            />

            <InfoCard
              label="Top 10 Hesap (örnek)"
              value={formatPercent(token.top10HolderPercent)}
              color={holderColor(token.top10HolderPercent)}
            />

          </div>

          <div className="mt-5">
            <InfoRows
              rows={[
                [
                  "Token Programı",
                  token.tokenProgram ?? "Bilinmiyor",
                ],
                [
                  "Analiz Durumu",
                  "Analiz edildi",
                ],
                [
                  "Puan Türü",
                  "Geçici",
                ],
                [
                  "Son Güvenlik Güncellemesi",
                  token.securityUpdatedAt
                    ? formatAge(token.securityUpdatedAt, now) + " önce"
                    : "Bilinmiyor",
                ],
                [
                  "Veri Güncelliği",
                  isSecurityFresh(token, now)
                    ? "Güncel"
                    : "Eski veya bilinmiyor",
                ],
              ]}
            />
          </div>

          <div className="mt-5">
            <h4 className="mb-3 text-sm font-semibold text-white">
              Token Eklentileri
            </h4>

            {Array.isArray(token.tokenExtensions) &&
            token.tokenExtensions.length > 0 ? (
              <div className="space-y-2">
                {token.tokenExtensions.map((extension, index) => (
                  <div
                    key={index}
                    className="break-all rounded-lg border border-slate-800 p-3 text-xs text-slate-300"
                  >
                    {typeof extension === "string"
                      ? extension
                      : JSON.stringify(extension)}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Eklenti verisi raporlanmadı veya doğrulanmadı.
              </p>
            )}
          </div>

          <div className="mt-5">
            <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-amber-400">
              <AlertTriangle size={17} />
              Güvenlik Uyarıları
            </h4>

            {warnings.length > 0 ? (
              <div className="space-y-2">
                {warnings.map((warning) => (
                  <div
                    key={warning}
                    className="flex items-start gap-3 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-400"
                  >
                    <AlertTriangle
                      size={15}
                      className="shrink-0"
                    />
                    <span>{warning}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-slate-800 p-3 text-xs text-slate-400">
                Mevcut kontrollerde ek uyarı raporlanmadı. Bu sonuç güvenlik garantisi değildir.
              </p>
            )}
          </div>
        </>
      )}

      <p className="mt-5 text-xs leading-relaxed text-slate-500">
        Risk puanı geçicidir. Holder oranları örneklenen
        token hesaplarına dayanabilir. Likidite havuzları,
        birden fazla cüzdan ve bağlantılı hesaplar sonucu
        etkileyebilir. Sıfır risk puanı güvenli token
        anlamına gelmez.
      </p>

    </section>
  );
}

// ==========================================
// ANA SAYFA
// ==========================================

export default function Home() {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [active, setActive] = useState("Canlı Radar");
  const [search, setSearch] = useState("");
  const [running, setRunning] = useState(true);
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(0);
  const [copied, setCopied] = useState("");
  const [maxAge, setMaxAge] = useState("all");

  const [selectedMint, setSelectedMint] =
    useState<string | null>(null);

  // MARKET FILTRELERI

  const [minCap, setMinCap] = useState("");
  const [maxCap, setMaxCap] = useState("");
  const [minLiquidity, setMinLiquidity] = useState("");
  const [minVolume, setMinVolume] = useState("");
  const [sortBy, setSortBy] = useState("newest");
  const [indexedOnly, setIndexedOnly] = useState(false);

  // CURVE FILTRELERI

  const [minCurve, setMinCurve] = useState("");
  const [maxCurve, setMaxCurve] = useState("");
  const [minSol, setMinSol] = useState("");
  const [curveFilter, setCurveFilter] = useState("all");

  const [freshCurveOnly, setFreshCurveOnly] =
    useState(false);

  // SECURITY FILTRELERI

  const [maxRisk, setMaxRisk] = useState("");
  const [maxCreator, setMaxCreator] = useState("");
  const [maxTop1, setMaxTop1] = useState("");
  const [maxTop10, setMaxTop10] = useState("");

  const [securityFilter, setSecurityFilter] =
    useState("all");

  const [riskFilter, setRiskFilter] =
    useState("all");

  const [mintClosedOnly, setMintClosedOnly] =
    useState(false);

  const [freezeClosedOnly, setFreezeClosedOnly] =
    useState(false);

  const [freshSecurityOnly, setFreshSecurityOnly] =
    useState(false);

  const [warningsOnly, setWarningsOnly] =
    useState(false);

  const selected =
    tokens.find((token) => token.mint === selectedMint)
    ?? null;

  // ========================================
  // CANLI SAAT
  // ========================================

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // ========================================
  // API BAGLANTISI
  // ========================================

  useEffect(() => {
    if (!running) return;

    let cancelled = false;

    let timer:
      | ReturnType<typeof setTimeout>
      | undefined;

    const controller = new AbortController();

    async function loadTokens() {
      try {
        const response = await fetch("/api/tokens", {
          cache: "no-store",
          signal: controller.signal,
        });

        const data = await response.json();

        if (cancelled) return;

        if (
          response.ok &&
          data.success &&
          Array.isArray(data.tokens)
        ) {
          setTokens(data.tokens);
          setConnected(true);
        } else {
          setConnected(false);
        }
      } catch {
        if (!cancelled) setConnected(false);
      } finally {
        if (!cancelled) {
          timer = setTimeout(loadTokens, 2000);
        }
      }
    }

    void loadTokens();

    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [running]);

  // ========================================
  // ESC
  // ========================================

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedMint(null);
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener(
        "keydown",
        handleKeyDown
      );
    };
  }, []);

  // ========================================
  // ADRES KOPYALA
  // ========================================

  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);

      setCopied(address);

      setTimeout(() => {
        setCopied((current) =>
          current === address ? "" : current
        );
      }, 1500);
    } catch {
      window.prompt("Adresi kopyala:", address);
    }
  }

  // ========================================
  // FILTRELERI SIFIRLA
  // ========================================

  function resetFilters() {
    setSearch("");
    setMaxAge("all");

    setMinCap("");
    setMaxCap("");
    setMinLiquidity("");
    setMinVolume("");
    setIndexedOnly(false);

    setMinCurve("");
    setMaxCurve("");
    setMinSol("");
    setCurveFilter("all");
    setFreshCurveOnly(false);

    setMaxRisk("");
    setMaxCreator("");
    setMaxTop1("");
    setMaxTop10("");
    setSecurityFilter("all");
    setRiskFilter("all");
    setMintClosedOnly(false);
    setFreezeClosedOnly(false);
    setFreshSecurityOnly(false);
    setWarningsOnly(false);

    setSortBy("newest");
  }

  function applyPreset(preset: string) {
    resetFilters();

    if (preset === "early") {
      setMaxCurve("20");
      setCurveFilter("active");
      setFreshCurveOnly(true);
    }

    if (preset === "middle") {
      setMinCurve("20");
      setMaxCurve("79.99");
      setCurveFilter("active");
      setFreshCurveOnly(true);
      setSortBy("curve");
    }

    if (preset === "near") {
      setMinCurve("80");
      setMaxCurve("100");
      setCurveFilter("active");
      setFreshCurveOnly(true);
      setSortBy("curve");
    }

    if (preset === "completed") {
      setCurveFilter("completed");
    }

    if (preset === "sol") {
      setMinSol("10");
      setCurveFilter("active");
      setFreshCurveOnly(true);
      setSortBy("sol");
    }

    if (preset === "analyzed") {
      setSecurityFilter("analyzed");
    }

    if (preset === "authority") {
      setSecurityFilter("analyzed");
      setMintClosedOnly(true);
      setFreezeClosedOnly(true);
    }

    if (preset === "warnings") {
      setSecurityFilter("analyzed");
      setWarningsOnly(true);
    }

    if (preset === "pending") {
      setSecurityFilter("pending");
    }
  }

  // ========================================
  // TOKEN FILTRELEME
  // ========================================

  const query = search.toLowerCase().trim();

  const filteredTokens = tokens
    .filter((token) => {
      const matchesSearch =
        (token.name ?? "").toLowerCase().includes(query) ||
        (token.symbol ?? "").toLowerCase().includes(query) ||
        token.mint.toLowerCase().includes(query);

      const matchesAge =
        maxAge === "all" ||
        (
          now > 0 &&
          token.createdAt != null &&
          now - token.createdAt <= Number(maxAge) * 1000
        );

      const matchesCurveStatus =
        curveFilter === "all" ||
        (curveFilter === "available" && hasCurve(token)) ||
        (
          curveFilter === "unknown" &&
          hasCurve(token) &&
          !isNumber(token.curveProgress)
        ) ||
        (
          curveFilter === "pending" &&
          (!token.curveStatus || token.curveStatus === "pending")
        ) ||
        token.curveStatus === curveFilter;

      const matchesCurveFreshness =
        !freshCurveOnly ||
        (
          hasCurve(token) &&
          Boolean(token.curveUpdatedAt) &&
          now > 0 &&
          !isCurveStale(token, now)
        );

      const analyzed = hasSecurity(token);

      const matchesSecurity =
        securityFilter === "all" ||
        (
          securityFilter === "pending" &&
          (!token.securityStatus || token.securityStatus === "pending")
        ) ||
        token.securityStatus === securityFilter;

      const matchesRisk =
        riskFilter === "all" ||
        (
          analyzed &&
          normalizedRisk(token) === riskFilter
        );

      return (
        matchesSearch &&
        matchesAge &&

        meetsBound(token.marketCap, minCap) &&
        meetsBound(token.marketCap, maxCap, true) &&
        meetsBound(token.liquidity, minLiquidity) &&
        meetsBound(token.volume, minVolume) &&

        meetsBound(token.curveProgress, minCurve) &&
        meetsBound(token.curveProgress, maxCurve, true) &&
        meetsBound(token.realSolReserves, minSol) &&

        matchesCurveStatus &&
        matchesCurveFreshness &&

        (!indexedOnly || token.marketStatus === "indexed") &&

        matchesSecurity &&
        matchesRisk &&

        meetsBound(securityScore(token), maxRisk, true) &&

        meetsBound(
          analyzed ? token.creatorPercent : null,
          maxCreator,
          true
        ) &&

        meetsBound(
          analyzed ? token.top1HolderPercent : null,
          maxTop1,
          true
        ) &&

        meetsBound(
          analyzed ? token.top10HolderPercent : null,
          maxTop10,
          true
        ) &&

        (
          !mintClosedOnly ||
          (analyzed && token.mintAuthorityActive === false)
        ) &&

        (
          !freezeClosedOnly ||
          (analyzed && token.freezeAuthorityActive === false)
        ) &&

        (
          !freshSecurityOnly ||
          isSecurityFresh(token, now)
        ) &&

        (
          !warningsOnly ||
          getWarnings(token).length > 0
        )
      );
    })
    .sort((a, b) => {
      if (sortBy === "newest") {
        return (
          (b.createdAt ?? b.detectedAt) -
          (a.createdAt ?? a.detectedAt)
        );
      }

      function metric(token: Token) {
        switch (sortBy) {
          case "cap":
            return token.marketCap;
          case "liquidity":
            return token.liquidity;
          case "volume":
            return token.volume;
          case "volume5m":
            return token.volume5m;
          case "buys":
            return token.buys5m;
          case "buyRatio":
            return token.buyRatio;
          case "change":
            return token.priceChange5m;
          case "curve":
          case "curveLow":
            return token.curveProgress;
          case "sol":
            return token.realSolReserves;
          case "curveFdv":
            return token.curveMarketCapSol;
          case "riskLow":
          case "riskHigh":
            return securityScore(token);
          case "creatorLow":
            return hasSecurity(token)
              ? token.creatorPercent
              : null;
          case "top1High":
            return hasSecurity(token)
              ? token.top1HolderPercent
              : null;
          case "securityNewest":
            return hasSecurity(token)
              ? token.securityUpdatedAt
              : null;
          default:
            return token.detectedAt;
        }
      }

      const av = metric(a);
      const bv = metric(b);

      if (!isNumber(av))
        return !isNumber(bv) ? 0 : 1;

      if (!isNumber(bv)) return -1;

      if (
        sortBy === "curveLow" ||
        sortBy === "riskLow" ||
        sortBy === "creatorLow"
      ) {
        return av - bv;
      }

      return bv - av;
    });

  // ========================================
  // ISTATISTIKLER
  // ========================================

  const lastMinute = tokens.filter(
    (token) =>
      now > 0 &&
      now - token.detectedAt < 60000
  ).length;

  const lastFiveMinutes = tokens.filter(
    (token) =>
      now > 0 &&
      now - token.detectedAt < 300000
  ).length;

  const curveCount = tokens.filter(hasCurve).length;

  const completedCount = tokens.filter(
    (token) => token.curveStatus === "completed"
  ).length;

  const nearCompletionCount = tokens.filter(
    (token) =>
      token.curveStatus === "active" &&
      isNumber(token.curveProgress) &&
      token.curveProgress >= 80 &&
      Boolean(token.curveUpdatedAt) &&
      now > 0 &&
      !isCurveStale(token, now)
  ).length;

  const staleCurveCount = tokens.filter(
    (token) => hasCurve(token) && isCurveStale(token, now)
  ).length;

  const analyzedTokens = tokens.filter(hasSecurity);

  const securityCount = analyzedTokens.length;

  const securityPendingCount = tokens.filter(
    (token) =>
      !token.securityStatus ||
      token.securityStatus === "pending"
  ).length;

  const securityErrorCount = tokens.filter(
    (token) => token.securityStatus === "error"
  ).length;

  const lowRiskCount = analyzedTokens.filter(
    (token) => normalizedRisk(token) === "low"
  ).length;

  const highRiskCount = analyzedTokens.filter(
    (token) =>
      normalizedRisk(token) === "high" ||
      normalizedRisk(token) === "critical"
  ).length;

  const warningCount = analyzedTokens.filter(
    (token) => getWarnings(token).length > 0
  ).length;

  const staleSecurityCount = analyzedTokens.filter(
    (token) => isSecurityStale(token, now)
  ).length;

  const radarStats = [
    {
      title: "Kayıtlı Token",
      value: tokens.length,
      color: "text-cyan-400",
      icon: Database,
    },
    {
      title: "Son 1 Dakika",
      value: lastMinute,
      color: "text-emerald-400",
      icon: Activity,
    },
    {
      title: "Son 5 Dakika",
      value: lastFiveMinutes,
      color: "text-purple-400",
      icon: Clock,
    },
    {
      title: "Curve Verisi",
      value: curveCount,
      color: "text-blue-400",
      icon: Gauge,
    },
    {
      title: "Curve %80+",
      value: nearCompletionCount,
      color: "text-amber-400",
      icon: Activity,
    },
    {
      title: "Tamamlanan Curve",
      value: completedCount,
      color: "text-emerald-400",
      icon: Check,
    },
    {
      title: "Güvenlik Analizi",
      value: securityCount,
      color: "text-purple-400",
      icon: ShieldCheck,
    },
    {
      title: "Güvenlik Uyarısı",
      value: warningCount,
      color: "text-amber-400",
      icon: AlertTriangle,
    },
  ];

  const securityStats = [
    {
      title: "Analiz Edilen",
      value: securityCount,
      color: "text-cyan-400",
      icon: ShieldCheck,
    },
    {
      title: "Analiz Bekleyen",
      value: securityPendingCount,
      color: "text-slate-400",
      icon: Clock,
    },
    {
      title: "Başarısız Analiz",
      value: securityErrorCount,
      color: "text-red-400",
      icon: X,
    },
    {
      title: "Düşük Geçici Risk",
      value: lowRiskCount,
      color: "text-cyan-400",
      icon: Gauge,
    },
    {
      title: "Yüksek / Kritik Risk",
      value: highRiskCount,
      color: "text-red-400",
      icon: AlertTriangle,
    },
    {
      title: "Uyarı Bulunan",
      value: warningCount,
      color: "text-amber-400",
      icon: AlertTriangle,
    },
  ];

  const radarHeaders = [
    "TOKEN",
    "YAŞ",
    "CONTRACT ADDRESS",
    "BONDING CURVE",
    "SOL REZERVİ",
    "FİYAT ($)",
    "MCAP",
    "LİKİDİTE",
    "HACİM 24S",
    "ALIM / SATIM 5DK",
    "ALIM ORANI",
    "DEĞİŞİM 5DK",
    "RİSK",
    "BAĞLANTILAR",
    "DETAY",
  ];

  const securityHeaders = [
    "TOKEN",
    "CONTRACT ADDRESS",
    "RİSK PUANI",
    "MINT AUTHORITY",
    "FREEZE AUTHORITY",
    "CREATOR %",
    "TOP 1 (ÖRNEK)",
    "TOP 5 (ÖRNEK)",
    "TOP 10 (ÖRNEK)",
    "UYARILAR",
    "GÜNCELLEME",
    "DETAY",
  ];

  const isSecurityPage = active === "Güvenlik Analizi";
  const isRadarPage = active === "Canlı Radar";

  const currentStats =
    isSecurityPage ? securityStats : radarStats;

  // ========================================
  // SECURITY FILTRE ARAYUZU
  // ========================================

  const securityFilters = (
    <div className="mt-6 border-t border-slate-800 pt-6">

      <div className="mb-4 flex items-center gap-2">
        <ShieldCheck
          size={18}
          className="text-purple-400"
        />
        <p className="text-xs font-semibold tracking-wide text-purple-400">
          GÜVENLİK FİLTRELERİ
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">

        <NumberFilter
          label="Maksimum Risk Puanı"
          value={maxRisk}
          onChange={setMaxRisk}
          max={100}
          placeholder="Örn: 20"
        />

        <NumberFilter
          label="Maksimum Creator (%)"
          value={maxCreator}
          onChange={setMaxCreator}
          max={100}
          placeholder="Örn: 5"
        />

        <NumberFilter
          label="Maksimum Top 1 (%)"
          value={maxTop1}
          onChange={setMaxTop1}
          max={100}
          placeholder="Örn: 15"
        />

        <NumberFilter
          label="Maksimum Top 10 (%)"
          value={maxTop10}
          onChange={setMaxTop10}
          max={100}
          placeholder="Örn: 30"
        />

        <SelectFilter
          label="Güvenlik Analiz Durumu"
          value={securityFilter}
          onChange={setSecurityFilter}
          options={[
            ["all", "Tüm tokenlar"],
            ["analyzed", "Analiz edilenler"],
            ["pending", "Analiz bekleyenler"],
            ["error", "Analiz başarısız"],
          ]}
        />

        <SelectFilter
          label="Geçici Risk Seviyesi"
          value={riskFilter}
          onChange={setRiskFilter}
          options={[
            ["all", "Tüm seviyeler"],
            ["low", "Düşük"],
            ["medium", "Orta"],
            ["high", "Yüksek"],
            ["critical", "Kritik"],
            ["unknown", "Bilinmiyor"],
          ]}
        />

      </div>

      <div className="mt-4 flex flex-wrap gap-x-6">

        <CheckFilter
          label="Mint Authority kapalı"
          checked={mintClosedOnly}
          onChange={setMintClosedOnly}
        />

        <CheckFilter
          label="Freeze Authority kapalı"
          checked={freezeClosedOnly}
          onChange={setFreezeClosedOnly}
        />

        <CheckFilter
          label="Sadece güncel güvenlik verileri"
          checked={freshSecurityOnly}
          onChange={setFreshSecurityOnly}
        />

        <CheckFilter
          label="Sadece uyarı bulunanlar"
          checked={warningsOnly}
          onChange={setWarningsOnly}
        />

      </div>

      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        Holder filtreleri örneklenen hesaplara dayanır.
        Eksik değerler aktif sayısal filtrelerden geçmez.
        Düşük puan veya kapalı authority tek başına
        güvenlik garantisi değildir.
      </p>

    </div>
  );

  // ========================================
  // ANA ARAYUZ
  // ========================================

  return (
    <div
      translate="no"
      className="flex min-h-screen bg-[#080c14] text-slate-200"
    >

      {/* SOL MENU */}

      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col overflow-y-auto border-r border-slate-800 bg-[#0c111c] lg:flex">

        <div className="flex items-center gap-3 border-b border-slate-800 p-6">
          <div className="rounded-xl bg-emerald-500/10 p-3">
            <Radar size={28} className="text-emerald-400" />
          </div>
          <div>
            <h1 className="font-bold text-white">
              MEME RADAR
            </h1>
            <p className="text-xs tracking-widest text-emerald-400">
              PRO TERMINAL
            </p>
          </div>
        </div>

        <p className="px-6 pb-3 pt-7 text-xs text-slate-500">
          ANALİZ MERKEZİ
        </p>

        <nav className="space-y-2 px-3">
          {menu.map((item) => (
            <button
              key={item.name}
              onClick={() => setActive(item.name)}
              className={`flex w-full items-center gap-3 rounded-lg px-4 py-3 text-left text-sm ${
                active === item.name
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "text-slate-400 hover:bg-slate-800"
              }`}
            >
              <item.icon size={19} />
              <span className="flex-1">{item.name}</span>

              {item.name === "Güvenlik Analizi" && (
                <span className="rounded bg-purple-500/10 px-2 py-1 text-[10px] text-purple-400">
                  {securityCount}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="mx-4 mt-8 rounded-xl border border-slate-800 bg-[#080c14] p-4">

          <p className="mb-4 text-xs font-semibold text-slate-500">
            VERİ KAYNAKLARI
          </p>

          <div className="space-y-4 text-xs">
            {[
              ["Pump.fun", "On-chain"],
              ["DEX Screener", "Market"],
              ["Helius RPC", "Solana"],
              ["Curve kayıtları", String(curveCount)],
              ["Security kayıtları", String(securityCount)],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-2"
              >
                <span className="text-slate-400">
                  {label}
                </span>
                <span className="text-cyan-400">
                  {value}
                </span>
              </div>
            ))}
          </div>

        </div>

        <div className="mt-auto border-t border-slate-800 p-5">
          <p className="text-sm text-emerald-400">
            Kişisel Analiz Terminali
          </p>
          <p className="mt-2 text-xs text-slate-600">
            Meme Radar Pro v0.8.1
          </p>
        </div>

      </aside>

      {/* ANA PANEL */}

      <main className="min-w-0 flex-1 lg:ml-64">

        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 bg-[#0c111c] px-6 py-5">

          <div>
            <h2 className="text-xl font-bold text-white">
              {active}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Solana Meme Coin Intelligence
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">

            <Radio
              size={18}
              className={
                running && connected
                  ? "animate-pulse text-emerald-400"
                  : "text-amber-400"
              }
            />

            <span className="text-sm">
              {!running
                ? "Duraklatıldı"
                : connected
                  ? "Panel bağlantısı aktif"
                  : "Bağlantı bekleniyor"}
            </span>

            <span className="rounded-lg border border-slate-800 px-4 py-2 text-sm text-purple-400">
              SOLANA
            </span>

            <span className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
              V0.8.1
            </span>

          </div>

        </header>

        {/* MOBIL MENU */}

        <nav className="flex gap-2 overflow-x-auto border-b border-slate-800 p-3 lg:hidden">
          {menu.map((item) => (
            <button
              key={item.name}
              onClick={() => setActive(item.name)}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                active === item.name
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "text-slate-400"
              }`}
            >
              <item.icon size={15} />
              <span>{item.name}</span>
            </button>
          ))}
        </nav>

        <div className="space-y-6 p-4 md:p-6">
          {active === "Ayarlar" ? (
            <SettingsDashboard />
          ) : active === "Strateji Performansı" ? (
            <StrategyDashboard />
          ) : active === "Sanal İşlemler" ? (
            <PaperTradingDashboard />
          ) : active === "Gerçek İşlemler" ? (
            <RealTradingDashboard />
          ) : active === "Token Analizi" ? (
            <TokenAnalysisDashboard
              key="analysis"
              mode="analysis"
            />
          ) : active === "Takip Listem" ? (
            <TokenAnalysisDashboard
              key="watchlist"
              mode="watchlist"
            />
          ) : active === "Fırsat Merkezi" ? (
            <OpportunityDashboard />
          ) : active === "Cüzdan Takibi" ? (
            <WalletDashboard />
          ) : isRadarPage || isSecurityPage ? (
            <>

              {/* ISTATISTIKLER */}

              <div className={`grid grid-cols-2 gap-4 xl:grid-cols-3 ${isSecurityPage ? "2xl:grid-cols-6" : "2xl:grid-cols-4"}`}>

                {currentStats.map((stat) => (
                  <div
                    key={stat.title}
                    className={`${panelClass} p-5`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-slate-400">
                        {stat.title}
                      </p>
                      <stat.icon
                        size={18}
                        className={stat.color}
                      />
                    </div>

                    <p className={`mt-4 text-3xl font-bold ${stat.color}`}>
                      {stat.value}
                    </p>
                  </div>
                ))}

              </div>

              {/* HIZLI FILTRELER */}

              <section className={`${panelClass} p-5`}>

                <div className="mb-4 flex items-center gap-3">

                  {isSecurityPage ? (
                    <ShieldCheck
                      size={21}
                      className="text-purple-400"
                    />
                  ) : (
                    <Gauge
                      size={21}
                      className="text-cyan-400"
                    />
                  )}

                  <h3 className="font-semibold text-white">
                    {isSecurityPage
                      ? "Güvenlik Radarı"
                      : "Bonding Curve Radarı"}
                  </h3>

                </div>

                <div className="flex flex-wrap gap-3">

                  <button
                    onClick={resetFilters}
                    className="rounded-lg border border-slate-700 bg-slate-800/50 px-4 py-3 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    Tüm Tokenlar
                  </button>

                  {(isSecurityPage
                    ? [
                        ["analyzed", "Analiz Edilenler", "text-cyan-400 border-cyan-500/20 bg-cyan-500/10"],
                        ["authority", "Authority Kapalı", "text-emerald-400 border-emerald-500/20 bg-emerald-500/10"],
                        ["warnings", "Uyarı Bulunanlar", "text-amber-400 border-amber-500/20 bg-amber-500/10"],
                        ["pending", "Analiz Bekleyenler", "text-slate-400 border-slate-700 bg-slate-800/50"],
                      ]
                    : [
                        ["early", "Erken Aşama %0–20", "text-blue-400 border-blue-500/20 bg-blue-500/10"],
                        ["middle", "Orta Aşama %20–80", "text-cyan-400 border-cyan-500/20 bg-cyan-500/10"],
                        ["near", "Tamamlanmaya Yakın %80+", "text-amber-400 border-amber-500/20 bg-amber-500/10"],
                        ["completed", "Tamamlanan Curve", "text-emerald-400 border-emerald-500/20 bg-emerald-500/10"],
                        ["sol", "10+ SOL Rezervi", "text-purple-400 border-purple-500/20 bg-purple-500/10"],
                      ]
                  ).map(([key, label, color]) => (
                    <button
                      key={key}
                      onClick={() => applyPreset(key)}
                      className={`rounded-lg border px-4 py-3 text-xs font-medium hover:brightness-125 ${color}`}
                    >
                      {label}
                    </button>
                  ))}

                </div>

                <p className="mt-4 text-xs text-slate-500">
                  Filtreler araştırma amacıyla tokenları gruplandırır.
                  Alım sinyali veya yatırım tavsiyesi değildir.
                </p>

              </section>

              {/* FILTRE PANELI */}

              <section className={`${panelClass} p-5`}>

                <div className="mb-5 flex items-center justify-between gap-3">
                  <h3 className="font-semibold text-white">
                    {isSecurityPage
                      ? "Güvenlik Filtreleri"
                      : "Radar Filtreleri"}
                  </h3>

                  <button
                    onClick={resetFilters}
                    className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-400 hover:bg-slate-800"
                  >
                    Filtreleri Sıfırla
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-4">

                  <div className="flex min-w-60 flex-1 items-center gap-3 rounded-lg border border-slate-800 bg-[#080c14] px-4">
                    <Search
                      size={18}
                      className="text-slate-500"
                    />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Token adı, sembol veya CA..."
                      className="w-full bg-transparent py-3 text-sm outline-none"
                    />
                  </div>

                  <select
                    value={maxAge}
                    onChange={(e) => setMaxAge(e.target.value)}
                    className="rounded-lg border border-slate-800 bg-[#080c14] p-3 text-sm"
                  >
                    <option value="all">Tüm tokenlar</option>
                    <option value="30">Son 30 saniye</option>
                    <option value="60">Son 1 dakika</option>
                    <option value="300">Son 5 dakika</option>
                    <option value="900">Son 15 dakika</option>
                    <option value="3600">Son 1 saat</option>
                  </select>

                  <button
                    onClick={() => setRunning((value) => !value)}
                    className={`flex items-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold ${
                      running
                        ? "bg-red-500/10 text-red-400"
                        : "bg-emerald-500/10 text-emerald-400"
                    }`}
                  >
                    <span>
                      {running
                        ? <Pause size={18} />
                        : <Play size={18} />}
                    </span>
                    <span>
                      {running
                        ? "Paneli Duraklat"
                        : "Paneli Başlat"}
                    </span>
                  </button>

                </div>

                {/* MARKET FILTRELERI */}

                <div className="mt-6">

                  <p className="mb-4 text-xs font-semibold tracking-wide text-slate-500">
                    PİYASA FİLTRELERİ
                  </p>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">

                    <NumberFilter
                      label="Minimum Market Cap ($)"
                      value={minCap}
                      onChange={setMinCap}
                      placeholder="Örn: 5000"
                    />

                    <NumberFilter
                      label="Maksimum Market Cap ($)"
                      value={maxCap}
                      onChange={setMaxCap}
                      placeholder="Örn: 50000"
                    />

                    <NumberFilter
                      label="Minimum Likidite ($)"
                      value={minLiquidity}
                      onChange={setMinLiquidity}
                    />

                    <NumberFilter
                      label="Minimum Hacim 24S ($)"
                      value={minVolume}
                      onChange={setMinVolume}
                      placeholder="Örn: 2000"
                    />

                  </div>

                </div>

                {/* CURVE FILTRELERI */}

                <div className="mt-6 border-t border-slate-800 pt-6">

                  <div className="mb-4 flex items-center gap-2">
                    <Gauge size={17} className="text-cyan-400" />
                    <p className="text-xs font-semibold tracking-wide text-cyan-400">
                      BONDING CURVE FİLTRELERİ
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">

                    <NumberFilter
                      label="Minimum Curve (%)"
                      value={minCurve}
                      onChange={setMinCurve}
                      max={100}
                      step="0.01"
                      placeholder="Örn: 20"
                    />

                    <NumberFilter
                      label="Maksimum Curve (%)"
                      value={maxCurve}
                      onChange={setMaxCurve}
                      max={100}
                      step="0.01"
                      placeholder="Örn: 80"
                    />

                    <NumberFilter
                      label="Minimum SOL Rezervi"
                      value={minSol}
                      onChange={setMinSol}
                      placeholder="Örn: 5"
                    />

                    <SelectFilter
                      label="Curve Durumu"
                      value={curveFilter}
                      onChange={setCurveFilter}
                      options={[
                        ["all", "Tüm durumlar"],
                        ["available", "Curve verisi bulunanlar"],
                        ["active", "Aktif Curve"],
                        ["completed", "Tamamlanan Curve"],
                        ["unknown", "Yüzdesi bilinmeyenler"],
                        ["pending", "Veri bekleniyor"],
                        ["not_found", "Hesap bulunamadı"],
                      ]}
                    />

                  </div>

                </div>

                {/* SECURITY FILTRELERI */}

                {securityFilters}

                {/* SIRALAMA */}

                <div className="mt-6 flex flex-wrap items-end gap-5">

                  <div className="min-w-64">

                    <SelectFilter
                      label="Token Sıralaması"
                      value={sortBy}
                      onChange={setSortBy}
                      options={[
                        ["newest", "En yeni tokenlar"],
                        ["curve", "En yüksek Bonding Curve"],
                        ["curveLow", "En düşük Bonding Curve"],
                        ["sol", "En yüksek SOL rezervi"],
                        ["curveFdv", "En yüksek Curve FDV"],
                        ["cap", "En yüksek market cap"],
                        ["liquidity", "En yüksek likidite"],
                        ["volume", "En yüksek hacim (24 saat)"],
                        ["volume5m", "En yüksek hacim (5 dakika)"],
                        ["buys", "En fazla alım (5 dakika)"],
                        ["buyRatio", "En yüksek alım oranı"],
                        ["change", "En yüksek fiyat artışı"],
                        ["riskLow", "En düşük geçici risk puanı"],
                        ["riskHigh", "En yüksek geçici risk puanı"],
                        ["creatorLow", "En düşük creator payı"],
                        ["top1High", "En yüksek Top 1 yoğunlaşması"],
                        ["securityNewest", "En yeni güvenlik analizi"],
                      ]}
                    />

                  </div>

                  <CheckFilter
                    label="Sadece DEX verisi bulunanlar"
                    checked={indexedOnly}
                    onChange={setIndexedOnly}
                  />

                  <CheckFilter
                    label="Sadece güncel Curve verileri"
                    checked={freshCurveOnly}
                    onChange={setFreshCurveOnly}
                  />

                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">

                  <p className="text-xs text-slate-500">
                    Toplam {tokens.length} token arasından{" "}
                    <span className="font-semibold text-emerald-400">
                      {filteredTokens.length}
                    </span>
                    {" "}token gösteriliyor.
                  </p>

                  {staleCurveCount > 0 && (
                    <span className="text-xs text-amber-400">
                      {staleCurveCount} eski Curve verisi
                    </span>
                  )}

                  {staleSecurityCount > 0 && (
                    <span className="text-xs text-amber-400">
                      {staleSecurityCount} eski güvenlik analizi
                    </span>
                  )}

                </div>

              </section>

              {/* TOKEN TABLOSU */}

              <section className="overflow-hidden rounded-xl border border-slate-800 bg-[#0c111c]">

                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-5">

                  <div className="flex items-center gap-3">

                    {isSecurityPage ? (
                      <ShieldCheck size={22} className="text-purple-400" />
                    ) : (
                      <Radar size={22} className="text-emerald-400" />
                    )}

                    <div>
                      <h3 className="font-semibold text-white">
                        {isSecurityPage
                          ? "Token Güvenlik Analizleri"
                          : "Yeni Çıkan Meme Coinler"}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500">
                        {isSecurityPage
                          ? "Solana Security Engine"
                          : "DEX Screener + Solana On-chain"}
                      </p>
                    </div>

                  </div>

                  <span className="text-xs text-slate-500">
                    {filteredTokens.length} token
                  </span>

                </div>

                <div className="overflow-x-auto">

                  <table className="w-full whitespace-nowrap text-left text-sm">

                    <thead className="bg-[#101725] text-xs text-slate-400">
                      <tr>
                        {(isSecurityPage
                          ? securityHeaders
                          : radarHeaders
                        ).map((title, index) => (
                          <th
                            key={title}
                            className={`px-4 py-4 ${
                              index === 0
                                ? "sticky left-0 z-20 bg-[#101725]"
                                : ""
                            }`}
                          >
                            {title}
                          </th>
                        ))}
                      </tr>
                    </thead>

                    <tbody>

                      {filteredTokens.map((token) => (
                        <tr
                          key={token.mint}
                          className="group border-b border-slate-800/60 hover:bg-slate-800/30"
                        >

                          <td className="sticky left-0 z-10 bg-[#0c111c] px-4 py-4 group-hover:bg-[#141c2a]">
                            <TokenIdentity token={token} />
                          </td>

                          {!isSecurityPage && (
                            <td className={`${cellClass} text-emerald-400`}>
                              {formatAge(token.createdAt, now)}
                            </td>
                          )}

                          <td className={cellClass}>
                            <button
                              onClick={() => copyAddress(token.mint)}
                              title={token.mint}
                              className="flex items-center gap-2 text-slate-400 hover:text-white"
                            >
                              <span>{shortAddress(token.mint)}</span>
                              <span>
                                {copied === token.mint
                                  ? <Check size={14} className="text-emerald-400" />
                                  : <Copy size={14} />}
                              </span>
                            </button>
                          </td>

                          {isSecurityPage ? (
                            <>

                              <td className={cellClass}>
                                <RiskBadge token={token} now={now} />
                              </td>

                              <td className={cellClass}>
                                <AuthorityBadge
                                  value={hasSecurity(token)
                                    ? token.mintAuthorityActive
                                    : null}
                                />
                              </td>

                              <td className={cellClass}>
                                <AuthorityBadge
                                  value={hasSecurity(token)
                                    ? token.freezeAuthorityActive
                                    : null}
                                />
                              </td>

                              {[
                                token.creatorPercent,
                                token.top1HolderPercent,
                                token.top5HolderPercent,
                                token.top10HolderPercent,
                              ].map((value, index) => (
                                <td
                                  key={index}
                                  className={`${cellClass} ${holderColor(hasSecurity(token) ? value : null)}`}
                                >
                                  {formatPercent(
                                    hasSecurity(token)
                                      ? value
                                      : null
                                  )}
                                </td>
                              ))}

                              <td className={cellClass}>
                                {getWarnings(token).length > 0 ? (
                                  <button
                                    onClick={() => setSelectedMint(token.mint)}
                                    className="flex items-center gap-2 text-xs text-amber-400 hover:underline"
                                  >
                                    <AlertTriangle size={15} />
                                    <span>
                                      {getWarnings(token).length} uyarı
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-xs text-slate-500">
                                    {hasSecurity(token)
                                      ? "Ek uyarı yok"
                                      : "Bilinmiyor"}
                                  </span>
                                )}
                              </td>

                              <td className={cellClass}>
                                <p className="text-xs text-slate-400">
                                  {token.securityUpdatedAt
                                    ? formatAge(token.securityUpdatedAt, now) + " önce"
                                    : "—"}
                                </p>

                                {isSecurityStale(token, now) && (
                                  <p className="mt-1 text-[10px] text-amber-400">
                                    Eski veri
                                  </p>
                                )}
                              </td>

                            </>
                          ) : (
                            <>

                              <td className={cellClass}>
                                <CurveProgress token={token} now={now} />
                              </td>

                              <td className={cellClass}>
                                <p className="font-semibold text-purple-400">
                                  {formatSol(token.realSolReserves)}
                                </p>

                                <p className={`mt-1 text-[10px] ${curveStatusColor(token)}`}>
                                  {curveStatusText(token)}
                                </p>

                                {token.curveIsSolPair === false && (
                                  <p className="mt-1 text-[10px] text-slate-500">
                                    SOL dışı parite
                                  </p>
                                )}
                              </td>

                              <td className={cellClass}>
                                {formatPrice(token.price)}
                              </td>

                              <td className={`${cellClass} font-medium text-cyan-400`}>
                                {formatMoney(token.marketCap)}
                              </td>

                              <td className={cellClass}>
                                {formatMoney(token.liquidity)}
                              </td>

                              <td className={cellClass}>
                                {formatMoney(token.volume)}
                              </td>

                              <td className={cellClass}>
                                <span className="text-emerald-400">
                                  {token.buys5m ?? "—"}
                                </span>
                                <span className="px-1 text-slate-600">/</span>
                                <span className="text-red-400">
                                  {token.sells5m ?? "—"}
                                </span>
                              </td>

                              <td className={cellClass}>
                                <span className={
                                  !isNumber(token.buyRatio)
                                    ? "text-slate-500"
                                    : token.buyRatio >= 60
                                      ? "text-emerald-400"
                                      : token.buyRatio >= 40
                                        ? "text-amber-400"
                                        : "text-red-400"
                                }>
                                  {formatPercent(token.buyRatio)}
                                </span>

                                {isNumber(token.buyRatio) && (
                                  <div className="mt-2 h-1.5 w-20 overflow-hidden rounded-full bg-red-500/30">
                                    <div
                                      className="h-full rounded-full bg-emerald-500"
                                      style={{
                                        width: `${Math.min(100, Math.max(0, token.buyRatio))}%`,
                                      }}
                                    />
                                  </div>
                                )}
                              </td>

                              <td className={`${cellClass} font-medium ${
                                !isNumber(token.priceChange5m)
                                  ? "text-slate-500"
                                  : token.priceChange5m >= 0
                                    ? "text-emerald-400"
                                    : "text-red-400"
                              }`}>
                                {isNumber(token.priceChange5m) &&
                                  token.priceChange5m > 0
                                  ? "+"
                                  : ""}
                                {formatPercent(token.priceChange5m)}
                              </td>

                              <td className={cellClass}>
                                <RiskBadge token={token} now={now} />
                              </td>

                              <td className={cellClass}>
                                <TokenLinks mint={token.mint} />
                              </td>

                            </>
                          )}

                          <td className={cellClass}>
                            <button
                              onClick={() => setSelectedMint(token.mint)}
                              title="Token detaylarını aç"
                              className="rounded-lg border border-slate-700 p-2 hover:bg-slate-700"
                            >
                              <ExternalLink size={15} />
                            </button>
                          </td>

                        </tr>
                      ))}

                      {filteredTokens.length === 0 && (
                        <tr>
                          <td
                            colSpan={isSecurityPage
                              ? securityHeaders.length
                              : radarHeaders.length}
                            className="py-24 text-center"
                          >
                            <Database
                              size={45}
                              className="mx-auto mb-4 text-slate-700"
                            />
                            <p className="text-slate-400">
                              Gösterilecek token bulunamadı.
                            </p>
                            <p className="mt-2 text-xs text-slate-600">
                              Takip motorlarını ve filtreleri kontrol et.
                            </p>
                            <button
                              onClick={resetFilters}
                              className="mt-5 rounded-lg bg-emerald-500/10 px-5 py-3 text-sm text-emerald-400"
                            >
                              Filtreleri Temizle
                            </button>
                          </td>
                        </tr>
                      )}

                    </tbody>

                  </table>

                </div>

              </section>

              <div className={`${panelClass} p-4 text-xs leading-relaxed text-slate-500`}>
                DEX, Bonding Curve ve güvenlik verileri ayrı
                motorlar tarafından güncellenmektedir.
                Panelin iki saniyede bir yenilenmesi bütün
                blockchain verilerinin aynı sıklıkta
                güncellendiği anlamına gelmez. Eksik
                değerler sıfır kabul edilmemelidir.
                Güvenlik puanları geçicidir.
              </div>

            </>
          ) : (
            <section className={`${panelClass} p-12 text-center`}>
              <Clock
                size={40}
                className="mx-auto mb-4 text-slate-600"
              />
              <h3 className="text-lg font-semibold">
                {active}
              </h3>
              <p className="mt-3 text-sm text-slate-500">
                Bu modül sonraki aşamada geliştirilecek.
              </p>
            </section>
          )}

        </div>

      </main>

      {/* ==================================== */}
      {/* TOKEN DETAY MODALI                   */}
      {/* ==================================== */}

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setSelectedMint(null)}
        >

          <div
            role="dialog"
            aria-modal="true"
            aria-label="Token detayları"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-700 bg-[#0c111c] p-5 md:p-7"
          >

            {/* DETAY BASLIGI */}

            <div className="mb-6 flex items-start justify-between gap-4">

              <div className="flex items-center gap-4">

                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-purple-500/10 text-xl font-bold text-purple-400">
                  {(selected.symbol || "?").slice(0, 2)}
                </div>

                <div>
                  <h2 className="text-2xl font-bold text-white">
                    {selected.symbol}
                  </h2>
                  <p className="text-sm text-slate-400">
                    {selected.name}
                  </p>
                  <p className="mt-1 text-xs text-emerald-400">
                    {selected.platform}
                  </p>
                </div>

              </div>

              <button
                onClick={() => setSelectedMint(null)}
                title="Kapat"
                className="rounded-lg border border-slate-700 p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X size={20} />
              </button>

            </div>

            {/* MARKET OZETI */}

            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">

              <InfoCard
                label="Market Cap"
                value={formatMoney(selected.marketCap)}
                color="text-cyan-400"
              />

              <InfoCard
                label="Likidite"
                value={formatMoney(selected.liquidity)}
                color="text-emerald-400"
              />

              <InfoCard
                label="Hacim 24S"
                value={formatMoney(selected.volume)}
                color="text-purple-400"
              />

              <InfoCard
                label="Değişim 5DK"
                value={formatPercent(selected.priceChange5m)}
                color={
                  !isNumber(selected.priceChange5m)
                    ? "text-slate-500"
                    : selected.priceChange5m >= 0
                      ? "text-emerald-400"
                      : "text-red-400"
                }
              />

            </div>

            {/* SECURITY ANALIZI */}

            <SecurityDetails token={selected} now={now} />

            {/* BONDING CURVE */}

            <section className="mb-6 rounded-xl border border-cyan-500/20 bg-[#080c14] p-5">

              <div className="mb-5 flex items-center justify-between gap-3">

                <div className="flex items-center gap-3">
                  <Gauge size={23} className="text-cyan-400" />
                  <div>
                    <h3 className="font-semibold text-white">
                      Bonding Curve Analizi
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Solana On-chain Data
                    </p>
                  </div>
                </div>

                <span className={`rounded-lg border border-slate-800 px-3 py-2 text-xs ${curveStatusColor(selected)}`}>
                  {curveStatusText(selected)}
                </span>

              </div>

              <CurveProgress
                token={selected}
                now={now}
                large
              />

              <div className="mt-6 grid grid-cols-2 gap-3">

                <InfoCard
                  label="Gerçek SOL Rezervi"
                  value={formatSol(selected.realSolReserves)}
                  color="text-purple-400"
                />

                <InfoCard
                  label="Sanal SOL Rezervi"
                  value={formatSol(selected.virtualSolReserves)}
                  color="text-blue-400"
                />

                <InfoCard
                  label="Teorik Curve Fiyatı"
                  value={formatSolPrice(selected.curvePriceSol)}
                  color="text-emerald-400"
                />

                <InfoCard
                  label="Teorik Curve FDV"
                  value={formatSol(selected.curveMarketCapSol, 2)}
                  color="text-cyan-400"
                />

                <InfoCard
                  label="Kalan Gerçek Token"
                  value={formatTokenAmount(selected.realTokenReserves)}
                  color="text-amber-400"
                />

                <InfoCard
                  label="Toplam Token Arzı"
                  value={formatTokenAmount(selected.curveTotalSupply)}
                />

              </div>

              <div className="mt-5">
                <InfoRows
                  rows={[
                    [
                      "Curve tamamlandı",
                      formatBoolean(selected.curveComplete),
                    ],
                    [
                      "Mayhem Mode",
                      formatBoolean(selected.curveMayhemMode),
                    ],
                    [
                      "SOL paritesi",
                      formatBoolean(selected.curveIsSolPair),
                    ],
                    [
                      "İlerleme tahmini",
                      isNumber(selected.curveProgress)
                        ? formatBoolean(selected.curveProgressEstimated)
                        : "Bilinmiyor",
                    ],
                    [
                      "Son Curve güncellemesi",
                      selected.curveUpdatedAt
                        ? formatAge(selected.curveUpdatedAt, now) + " önce"
                        : "—",
                    ],
                  ]}
                />
              </div>

              {isCurveStale(selected, now) && (
                <div className="mt-4 flex items-center gap-3 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-400">
                  <AlertTriangle size={17} className="shrink-0" />
                  <span>
                    Curve verisi 2 dakikadan eski.
                    Güncel rezervler farklı olabilir.
                  </span>
                </div>
              )}

              <p className="mt-4 text-xs leading-relaxed text-slate-500">
                Curve yüzdesi tahmini olabilir.
                Mayhem Mode ve farklı rezerv yapılarında
                bilinmeyen değerler bulunabilir.
                Teorik fiyat işlem fiyatı değildir.
                Curve tamamlanması PumpSwap geçişinin
                doğrulandığı anlamına gelmez.
              </p>

            </section>

            {/* CUZDAN VE HESAPLAR */}

            <section className="mb-6 rounded-xl border border-slate-800 bg-[#080c14] p-5">

              <div className="mb-5 flex items-center gap-3">
                <Wallet size={21} className="text-purple-400" />
                <h3 className="font-semibold text-white">
                  Cüzdan ve Hesap Bilgileri
                </h3>
              </div>

              <div className="space-y-5">

                {[
                  {
                    label: "Contract Address",
                    address: selected.mint,
                    href: `https://solscan.io/token/${selected.mint}`,
                  },
                  {
                    label: "Creator Cüzdanı",
                    address: selected.curveCreator,
                    href: selected.curveCreator
                      ? `https://solscan.io/account/${selected.curveCreator}`
                      : null,
                  },
                  {
                    label: "Bonding Curve Hesabı",
                    address: selected.curveAddress,
                    href: selected.curveAddress
                      ? `https://solscan.io/account/${selected.curveAddress}`
                      : null,
                  },
                  {
                    label: "Quote Mint",
                    address: selected.curveQuoteMint,
                    href: selected.curveQuoteMint
                      ? `https://solscan.io/account/${selected.curveQuoteMint}`
                      : null,
                  },
                ].map((item) => (
                  <div key={item.label}>

                    <p className="mb-2 text-xs text-slate-500">
                      {item.label}
                    </p>

                    {item.address ? (
                      <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-[#101725] p-3">

                        <span className="min-w-0 flex-1 break-all font-mono text-xs text-slate-300">
                          {item.address}
                        </span>

                        <button
                          onClick={() => copyAddress(item.address!)}
                          title="Adresi kopyala"
                          className="shrink-0 text-slate-400 hover:text-white"
                        >
                          {copied === item.address
                            ? <Check size={16} className="text-emerald-400" />
                            : <Copy size={16} />}
                        </button>

                        {item.href && (
                          <a
                            href={item.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 text-purple-400"
                          >
                            <ExternalLink size={16} />
                          </a>
                        )}

                      </div>
                    ) : (
                      <p className="text-sm text-slate-500">
                        Bilinmiyor
                      </p>
                    )}

                  </div>
                ))}

              </div>

            </section>

            {/* TOKEN VE MARKET DETAYLARI */}

            <section className="mb-6 rounded-xl border border-slate-800 bg-[#080c14] p-5">

              <div className="mb-5 flex items-center gap-3">
                <Layers size={21} className="text-cyan-400" />
                <h3 className="font-semibold text-white">
                  Token ve Piyasa Bilgileri
                </h3>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">

                {[
                  ["Platform", selected.platform],
                  ["Token Fiyatı", formatPrice(selected.price)],
                  ["Market Cap", formatMoney(selected.marketCap)],
                  ["Likidite", formatMoney(selected.liquidity)],
                  ["Hacim 24S", formatMoney(selected.volume)],
                  ["Hacim 5DK", formatMoney(selected.volume5m)],
                  ["Alım Sayısı 5DK", String(selected.buys5m ?? "—")],
                  ["Satım Sayısı 5DK", String(selected.sells5m ?? "—")],
                  ["Alım Oranı", formatPercent(selected.buyRatio)],
                  ["Fiyat Değişimi 5DK", formatPercent(selected.priceChange5m)],
                  [
                    "DEX Veri Durumu",
                    selected.marketStatus === "indexed"
                      ? "Veri mevcut"
                      : "Veri bekleniyor",
                  ],
                  [
                    "Son Piyasa Güncellemesi",
                    selected.marketUpdatedAt
                      ? formatAge(selected.marketUpdatedAt, now) + " önce"
                      : "—",
                  ],
                  ["Token Yaşı", formatAge(selected.createdAt, now)],
                  ["Slot", String(selected.slot)],
                  [
                    "Sanal Token Rezervi",
                    formatTokenAmount(selected.virtualTokenReserves),
                  ],
                  ["Geçici Risk", riskText(selected)],
                ].map(([label, value]) => (
                  <div key={label}>
                    <p className="mb-1 text-xs text-slate-500">
                      {label}
                    </p>
                    <p className="break-all text-sm text-slate-200">
                      {value}
                    </p>
                  </div>
                ))}

              </div>

              <div className="mt-6 space-y-5 border-t border-slate-800 pt-5">

                {[
                  ["İşlem Adresi", selected.signature],
                  ["Metadata", selected.metadataUrl],
                  [
                    "İşlem İmzalayanlar",
                    (selected.signers ?? []).join(", "),
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <p className="mb-2 text-xs text-slate-500">
                      {label}
                    </p>
                    <p className="break-all text-xs leading-relaxed text-slate-300">
                      {value || "—"}
                    </p>
                  </div>
                ))}

              </div>

            </section>

            <button
              onClick={() => copyAddress(selected.mint)}
              className="mb-4 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm font-semibold text-emerald-400 hover:bg-emerald-500/20"
            >
              <span>
                {copied === selected.mint
                  ? <Check size={16} />
                  : <Copy size={16} />}
              </span>

              <span>
                {copied === selected.mint
                  ? "Kopyalandı"
                  : "Contract Address Kopyala"}
              </span>
            </button>

            <TokenLinks mint={selected.mint} large />

            <p className="mt-5 text-xs leading-relaxed text-slate-500">
              Eksik likidite bilgisi sıfır likidite anlamına
              gelmez. Alım oranı işlem sayısına dayanır,
              benzersiz yatırımcı sayısını göstermez.
              Curve rezervleri DEX likiditesi değildir.
              Düşük risk puanı veya yüksek Curve yüzdesi
              tokenın fiyatının yükseleceğini göstermez.
            </p>

          </div>

        </div>
      )}

    </div>
  );
}
