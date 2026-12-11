
"use client";

import { useEffect, useState } from "react";
import JupiterSettingsPanel from "./JupiterSettingsPanel";

import {
  Settings,
  Save,
  RefreshCw,
  ShieldCheck,
  Wallet,
  Target,
  Activity,
  AlertTriangle,
  CheckCircle2,
  SlidersHorizontal,
  Database,
  Clock,
} from "lucide-react";

// ==========================================
// MEME RADAR PRO
// SETTINGS CENTER V1.5.0
// ==========================================

type StrategyConfig = {
  enabled: boolean;
  initialBalance: number;
  tradeBudget: number;
  maxPositions: number;
  minOpportunityScore: number;
  minDataQualityScore: number;
  stopLossPercent: number;
  takeProfitPercent: number;
  feePercent: number;
  slippagePercent: number;
  maxHoldingMinutes: number;
  cooldownMinutes: number;
  refreshIntervalMs: number;
  maxDataAgeMs: number;
};

type NumericKey = Exclude<
  keyof StrategyConfig,
  "enabled" | "initialBalance"
>;

type Portfolio = {
  initialBalance: number;
  cash: number;
  openPositions: number | null;
  status: string;
  updatedAt: number;
};

type SettingsData = {
  success: boolean;
  config: StrategyConfig;
  revision: string;
  simulation: boolean;
  portfolio: Portfolio | null;
};

type Field = {
  key: NumericKey;
  label: string;
  description: string;
  min: number;
  max: number;
  step: number;
  suffix?: string;
};

const PANEL =
  "rounded-xl border border-slate-800 bg-[#0c111c] p-5";

const CAPITAL_FIELDS: Field[] = [
  {
    key: "tradeBudget",
    label: "İşlem Başına Bütçe",
    description:
      "Her otomatik sanal alım için toplam bütçe.",
    min: 1,
    max: 1000000,
    step: 1,
    suffix: "$",
  },
  {
    key: "maxPositions",
    label: "Maksimum Açık Pozisyon",
    description:
      "Aynı anda açılabilecek pozisyon sayısı.",
    min: 1,
    max: 100,
    step: 1,
  },
];

const OPPORTUNITY_FIELDS: Field[] = [
  {
    key: "minOpportunityScore",
    label: "Minimum Fırsat Skoru",
    description:
      "Otomatik alım için gereken minimum fırsat puanı.",
    min: 0,
    max: 100,
    step: 1,
    suffix: "/ 100",
  },
  {
    key: "minDataQualityScore",
    label: "Minimum Veri Kalitesi",
    description:
      "İşlem öncesinde gereken minimum veri kalitesi.",
    min: 0,
    max: 70,
    step: 1,
    suffix: "/ 70",
  },
];

const RISK_FIELDS: Field[] = [
  {
    key: "stopLossPercent",
    label: "Stop-Loss",
    description:
      "Net sanal zarar bu orana ulaştığında çıkış değerlendirir.",
    min: 1,
    max: 99,
    step: 0.5,
    suffix: "%",
  },
  {
    key: "takeProfitPercent",
    label: "Take-Profit",
    description:
      "Net sanal getiri hedefi.",
    min: 1,
    max: 10000,
    step: 1,
    suffix: "%",
  },
  {
    key: "maxHoldingMinutes",
    label: "Maksimum Pozisyon Süresi",
    description:
      "Pozisyonun açık kalabileceği hedef süre.",
    min: 1,
    max: 10080,
    step: 1,
    suffix: "dk",
  },
  {
    key: "cooldownMinutes",
    label: "Tekrar Alım Bekleme Süresi",
    description:
      "Satılan tokenın yeniden alınmasından önceki süre.",
    min: 0,
    max: 10080,
    step: 1,
    suffix: "dk",
  },
];

const COST_FIELDS: Field[] = [
  {
    key: "feePercent",
    label: "Tahmini Komisyon",
    description:
      "Sanal alım ve satışlarda uygulanan komisyon.",
    min: 0,
    max: 10,
    step: 0.1,
    suffix: "%",
  },
  {
    key: "slippagePercent",
    label: "Tahmini Fiyat Kayması",
    description:
      "Referans fiyata uygulanan tahmini işlem maliyeti.",
    min: 0,
    max: 25,
    step: 0.1,
    suffix: "%",
  },
];

const ENGINE_FIELDS: Field[] = [
  {
    key: "refreshIntervalMs",
    label: "Strateji Kontrol Aralığı",
    description:
      "Strateji motorunun turlar arasındaki bekleme süresi.",
    min: 1000,
    max: 60000,
    step: 1000,
    suffix: "ms",
  },
  {
    key: "maxDataAgeMs",
    label: "Maksimum Veri Yaşı",
    description:
      "Fırsat verisinin kabul edilebilir maksimum yaşı.",
    min: 5000,
    max: 60000,
    step: 1000,
    suffix: "ms",
  },
];

const ALL_FIELDS = [
  ...CAPITAL_FIELDS,
  ...OPPORTUNITY_FIELDS,
  ...RISK_FIELDS,
  ...COST_FIELDS,
  ...ENGINE_FIELDS,
];

function money(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value)
  ) {
    return "—";
  }

  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
}

function dateText(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value)
  ) {
    return "—";
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toLocaleString("tr-TR")
    : "—";
}

function validate(config: StrategyConfig) {
  for (const field of ALL_FIELDS) {
    const value = config[field.key];

    if (
      !Number.isFinite(value) ||
      value < field.min ||
      value > field.max
    ) {
      return (
        `${field.label}: ` +
        `${field.min} ile ${field.max} arasında olmalıdır.`
      );
    }
  }

  if (!Number.isInteger(config.maxPositions)) {
    return "Maksimum pozisyon tam sayı olmalıdır.";
  }

  return "";
}

function NumberField({
  field,
  value,
  disabled,
  onChange,
}: {
  field: Field;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const invalid =
    !Number.isFinite(value) ||
    value < field.min ||
    value > field.max;

  return (
    <div className="rounded-xl border border-slate-800 bg-[#080c14] p-4">

      <label
        htmlFor={field.key}
        className="text-sm font-medium text-slate-200"
      >
        {field.label}
      </label>

      <div className="relative mt-3">

        <input
          id={field.key}
          type="number"
          min={field.min}
          max={field.max}
          step={field.step}
          disabled={disabled}
          value={Number.isFinite(value) ? value : ""}
          onChange={(event) =>
            onChange(event.target.valueAsNumber)
          }
          className={`w-full rounded-lg border bg-[#0c111c] px-4 py-3 pr-16 text-sm text-white outline-none disabled:opacity-50 ${
            invalid
              ? "border-red-500"
              : "border-slate-700 focus:border-cyan-500"
          }`}
        />

        {field.suffix && (
          <span className="pointer-events-none absolute right-4 top-3 text-xs text-slate-500">
            {field.suffix}
          </span>
        )}

      </div>

      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        {field.description}
      </p>

      <p className="mt-2 text-[11px] text-slate-600">
        Aralık: {field.min} – {field.max}
      </p>

    </div>
  );
}

function FieldGroup({
  fields,
  config,
  disabled,
  onChange,
}: {
  fields: Field[];
  config: StrategyConfig;
  disabled: boolean;
  onChange: (
    key: NumericKey,
    value: number
  ) => void;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {fields.map((field) => (
        <NumberField
          key={field.key}
          field={field}
          value={config[field.key]}
          disabled={disabled}
          onChange={(value) =>
            onChange(field.key, value)
          }
        />
      ))}
    </div>
  );
}

export default function SettingsDashboard() {
  const [data, setData] =
    useState<SettingsData | null>(null);

  const [config, setConfig] =
    useState<StrategyConfig | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [refreshKey, setRefreshKey] =
    useState(0);

  useEffect(() => {
    const controller = new AbortController();

    let cancelled = false;

    const timeout = setTimeout(() => {
      controller.abort();
    }, 10000);

    async function load() {
      try {
        const response = await fetch(
          "/api/settings",
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const result = await response.json();

        if (
          !response.ok ||
          result.success !== true ||
          result.simulation !== true ||
          !result.config ||
          typeof result.revision !== "string"
        ) {
          throw new Error(
            result.error || "Ayarlar okunamadı."
          );
        }

        if (!cancelled) {
          setData(result);
          setConfig({ ...result.config });
          setError("");
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Ayarlar yüklenemedi."
          );

          setLoading(false);
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    void load();

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [refreshKey]);

  function updateField(
    key: NumericKey,
    value: number
  ) {
    setConfig((previous) =>
      previous
        ? {
            ...previous,
            [key]: value,
          }
        : previous
    );

    setSuccess("");
    setError("");
  }

  function toggleStrategy() {
    setConfig((previous) =>
      previous
        ? {
            ...previous,
            enabled: !previous.enabled,
          }
        : previous
    );

    setSuccess("");
    setError("");
  }

  function reload() {
    if (saving) return;

    setLoading(true);
    setSuccess("");
    setError("");
    setRefreshKey((value) => value + 1);
  }

  function discard() {
    if (!data || saving) return;

    setConfig({ ...data.config });
    setError("");
    setSuccess("");
  }

  async function save() {
    if (!config || !data || saving || loading) {
      return;
    }

    const validationError = validate(config);

    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    const controller = new AbortController();

    const timeout = setTimeout(() => {
      controller.abort();
    }, 15000);

    try {
      const response = await fetch(
        "/api/settings",
        {
          method: "PUT",

          headers: {
            "Content-Type": "application/json",
          },

          signal: controller.signal,

          body: JSON.stringify({
            config,
            revision: data.revision,
          }),
        }
      );

      const result = await response.json();

      if (
        !response.ok ||
        result.success !== true ||
        !result.config ||
        typeof result.revision !== "string"
      ) {
        throw new Error(
          result.error || "Ayarlar kaydedilemedi."
        );
      }

      setConfig({ ...result.config });

      setData((previous) =>
        previous
          ? {
              ...previous,
              config: result.config,
              revision: result.revision,
            }
          : previous
      );

      setSuccess(
        "Ayarlar kaydedildi. Motor sonraki turda yeni ayarları okuyacak."
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Ayarlar kaydedilemedi."
      );
    } finally {
      clearTimeout(timeout);
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className={`${PANEL} text-slate-400`}>
        Merkezi ayarlar yükleniyor...
      </div>
    );
  }

  if (!data || !config) {
    return (
      <section className={PANEL}>

        <div className="flex items-center gap-3 text-amber-400">
          <AlertTriangle size={22} />

          <p>
            {error || "Ayar verisi bulunamadı."}
          </p>
        </div>

        <p className="mt-4 text-sm text-slate-500">
          Strateji motorunun ve ayar API bağlantısının
          çalıştığını kontrol et.
        </p>

        <button
          onClick={reload}
          className="mt-4 rounded-lg bg-slate-800 px-4 py-2 text-sm"
        >
          Tekrar Dene
        </button>

      </section>
    );
  }

  const changed =
    JSON.stringify(config) !==
    JSON.stringify(data.config);

  const validationError = validate(config);

  const disabled = saving || loading;

  const maximumExposure =
    config.tradeBudget * config.maxPositions;

  const exposurePercent =
    data.portfolio &&
    data.portfolio.initialBalance > 0
      ? (
          maximumExposure /
          data.portfolio.initialBalance
        ) * 100
      : null;

  return (
    <div
      className="space-y-6"
      translate="no"
    >

      <JupiterSettingsPanel />

      {/* HEADER */}

      <section className={PANEL}>

        <div className="flex flex-wrap items-center justify-between gap-4">

          <div className="flex items-center gap-4">

            <div className="rounded-xl bg-cyan-500/10 p-3">
              <Settings
                size={28}
                className="text-cyan-400"
              />
            </div>

            <div>
              <h2 className="text-xl font-bold text-white">
                Merkezi Ayarlar
              </h2>

              <p className="mt-1 text-xs text-slate-500">
                MEME RADAR PRO CONFIGURATION V1.5.0
              </p>
            </div>

          </div>

          <button
            disabled={disabled}
            onClick={reload}
            className="flex items-center gap-2 rounded-lg border border-slate-800 px-4 py-3 text-xs text-slate-400 hover:text-white disabled:opacity-50"
          >
            <RefreshCw size={16} />
            Ayarları Yenile
          </button>

        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Otomatik sanal strateji ayarlarını yönet.
          Bu ekran gerçek cüzdan işlemi oluşturmaz.
        </p>

      </section>

      {/* SIMULATION MODE */}

      <section className="flex items-start gap-3 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-4">

        <ShieldCheck
          size={22}
          className="shrink-0 text-cyan-400"
        />

        <div>

          <p className="text-sm font-semibold text-cyan-400">
            Simülasyon Modu Aktif
          </p>

          <p className="mt-1 text-xs text-slate-500">
            Gerçek para, Phantom bağlantısı veya
            blockchain işlemi kullanılmaz.
          </p>

        </div>

      </section>

      {/* STRATEGY STATUS */}

      <section className={PANEL}>

        <div className="flex flex-wrap items-center justify-between gap-4">

          <div>

            <h3 className="flex items-center gap-2 font-semibold text-white">
              <Activity
                size={20}
                className="text-emerald-400"
              />
              Otomatik Strateji
            </h3>

            <p className="mt-2 text-xs text-slate-500">
              Yeni otomatik sanal alımları yönet.
            </p>

          </div>

          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            aria-label="Otomatik sanal alımlar"
            disabled={disabled}
            onClick={toggleStrategy}
            className={`relative h-8 w-14 rounded-full transition-colors disabled:opacity-50 ${
              config.enabled
                ? "bg-emerald-500"
                : "bg-slate-700"
            }`}
          >

            <span
              className={`absolute top-1 h-6 w-6 rounded-full bg-white transition-all ${
                config.enabled
                  ? "left-7"
                  : "left-1"
              }`}
            />

          </button>

        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2">

          <div className="rounded-lg border border-slate-800 bg-[#080c14] p-4">

            <p className="text-xs text-slate-500">
              Kaydedilmiş Durum
            </p>

            <p
              className={`mt-2 font-bold ${
                data.config.enabled
                  ? "text-emerald-400"
                  : "text-amber-400"
              }`}
            >
              {data.config.enabled ? "AKTİF" : "PASİF"}
            </p>

          </div>

          <div className="rounded-lg border border-slate-800 bg-[#080c14] p-4">

            <p className="text-xs text-slate-500">
              Yeni Seçim
            </p>

            <p
              className={`mt-2 font-bold ${
                config.enabled
                  ? "text-emerald-400"
                  : "text-amber-400"
              }`}
            >
              {config.enabled ? "AKTİF" : "PASİF"}
            </p>

          </div>

        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Stratejiyi kapatmak yeni alımları durdurur.
          Mevcut açık pozisyonların çıkış kontrolleri
          çalışmaya devam eder.
        </p>

      </section>

      {/* PORTFOLIO */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <Wallet
            size={20}
            className="text-cyan-400"
          />
          Sanal Sermaye Yönetimi
        </h3>

        <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">

          {[
            {
              label: "Başlangıç Sermayesi",
              value: money(
                data.portfolio?.initialBalance
              ),
            },
            {
              label: "Kayıtlı Nakit",
              value: money(data.portfolio?.cash),
            },
            {
              label: "Açık Pozisyon",
              value:
                data.portfolio?.openPositions ?? "—",
            },
            {
              label: "Planlanan Azami Bütçe",
              value: money(maximumExposure),
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-lg border border-slate-800 bg-[#080c14] p-4"
            >
              <p className="text-xs text-slate-500">
                {item.label}
              </p>

              <p className="mt-3 text-xl font-bold text-cyan-400">
                {item.value}
              </p>
            </div>
          ))}

        </div>

        <FieldGroup
          fields={CAPITAL_FIELDS}
          config={config}
          disabled={disabled}
          onChange={updateField}
        />

        {exposurePercent !== null &&
          Number.isFinite(exposurePercent) && (
            <p className="mt-4 text-xs text-slate-400">
              Planlanan azami bütçe başlangıç
              sermayesinin %{exposurePercent.toFixed(2)}
              oranına karşılık geliyor.
            </p>
          )}

        {exposurePercent !== null &&
          exposurePercent > 100 && (
            <div className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-400">
              Planlanan toplam bütçe başlangıç
              sermayesinden yüksek. Motor kullanılabilir
              nakit yetersizse yeni alım yapmaz.
            </div>
          )}

        <p className="mt-4 text-xs text-slate-500">
          Portföy bilgileri son ayar yüklemesindeki
          kayıtları gösterir.
        </p>

      </section>

      {/* OPPORTUNITY SETTINGS */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <Target
            size={20}
            className="text-cyan-400"
          />
          Fırsat Seçim Kriterleri
        </h3>

        <FieldGroup
          fields={OPPORTUNITY_FIELDS}
          config={config}
          disabled={disabled}
          onChange={updateField}
        />

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Skor eşiklerini düşürmek güvenlik ve
          veri güncelliği kontrollerini kaldırmaz.
        </p>

      </section>

      {/* RISK SETTINGS */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <ShieldCheck
            size={20}
            className="text-emerald-400"
          />
          Risk ve Pozisyon Yönetimi
        </h3>

        <FieldGroup
          fields={RISK_FIELDS}
          config={config}
          disabled={disabled}
          onChange={updateField}
        />

        <div className="mt-5">

          <p className="mb-3 text-xs text-slate-500">
            Hızlı Take-Profit Hedefleri
          </p>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">

            {[
              { label: "1.5x", value: 50 },
              { label: "2x", value: 100 },
              { label: "3x", value: 200 },
              { label: "5x", value: 400 },
            ].map((item) => (
              <button
                key={item.value}
                disabled={disabled}
                onClick={() =>
                  updateField(
                    "takeProfitPercent",
                    item.value
                  )
                }
                className={`rounded-lg border p-4 text-center transition-colors disabled:opacity-50 ${
                  config.takeProfitPercent === item.value
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                    : "border-slate-800 bg-[#080c14] text-slate-400 hover:border-slate-600"
                }`}
              >

                <p className="text-lg font-bold">
                  {item.label}
                </p>

                <p className="mt-1 text-xs">
                  +%{item.value} net hedef
                </p>

              </button>
            ))}

          </div>

        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Stop-loss, take-profit ve maksimum pozisyon
          süresi yeni açılacak pozisyonlara uygulanır.
          Mevcut pozisyonlar girişte kaydedilen çıkış
          kurallarını korur.
        </p>

      </section>

      {/* EXECUTION COSTS */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <SlidersHorizontal
            size={20}
            className="text-amber-400"
          />
          Tahmini İşlem Maliyetleri
        </h3>

        <FieldGroup
          fields={COST_FIELDS}
          config={config}
          disabled={disabled}
          onChange={updateField}
        />

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Bunlar gerçek ağ maliyetleri değil,
          simülasyon varsayımlarıdır. Yeni maliyet
          ayarları mevcut pozisyonların tahmini
          çıkış değerlerini de etkileyebilir.
        </p>

      </section>

      {/* ENGINE SETTINGS */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <Clock
            size={20}
            className="text-cyan-400"
          />
          Strateji Motoru Ayarları
        </h3>

        <FieldGroup
          fields={ENGINE_FIELDS}
          config={config}
          disabled={disabled}
          onChange={updateField}
        />

        <p className="mt-4 text-xs text-slate-500">
          Strateji kontrol sıklığını değiştirmek
          doğrudan Helius RPC isteği oluşturmaz.
        </p>

      </section>

      {/* DATA SOURCES */}

      <section className={PANEL}>

        <h3 className="mb-5 flex items-center gap-3 font-semibold text-white">
          <Database
            size={20}
            className="text-cyan-400"
          />
          Veri Kaynakları
        </h3>

        <div className="divide-y divide-slate-800">

          {[
            {
              name: "Pump.fun",
              description: "Yeni token tespiti",
            },
            {
              name: "DEX Screener",
              description: "Piyasa ve fiyat verileri",
            },
            {
              name: "Helius RPC",
              description: "Solana on-chain verileri",
            },
            {
              name: "Strategy Engine",
              description: "Otomatik sanal işlemler",
            },
          ].map((source) => (
            <div
              key={source.name}
              className="flex flex-wrap items-center justify-between gap-3 py-4"
            >

              <div>
                <p className="text-sm font-medium text-white">
                  {source.name}
                </p>

                <p className="mt-1 text-xs text-slate-500">
                  {source.description}
                </p>
              </div>

              <span className="rounded-lg bg-slate-800 px-3 py-2 text-xs text-slate-400">
                Tanımlı
              </span>

            </div>
          ))}

        </div>

        <p className="mt-3 text-xs text-slate-500">
          Tanımlı kaynaklar aktif bağlantı garantisi
          vermez. API anahtarları bu ekranda gösterilmez.
        </p>

      </section>

      {/* SAVE PANEL */}

      <section className={PANEL}>

        {error && (
          <div className="mb-4 flex items-start gap-3 rounded-lg border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-400">
            <AlertTriangle
              size={18}
              className="shrink-0"
            />
            {error}
          </div>
        )}

        {validationError && !error && (
          <div className="mb-4 rounded-lg border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-amber-400">
            {validationError}
          </div>
        )}

        {success && (
          <div className="mb-4 flex items-start gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-400">
            <CheckCircle2
              size={18}
              className="shrink-0"
            />
            {success}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4">

          <div>

            <p
              className={`text-sm font-medium ${
                changed
                  ? "text-amber-400"
                  : "text-slate-400"
              }`}
            >
              {changed
                ? "Kaydedilmemiş değişiklikler var."
                : "Ayarlar kayıtlı."}
            </p>

            <p className="mt-2 text-xs text-slate-500">
              Motor kaydı:{" "}
              {dateText(data.portfolio?.updatedAt)}
            </p>

          </div>

          <div className="flex flex-wrap gap-3">

            <button
              disabled={disabled || !changed}
              onClick={discard}
              className="rounded-lg border border-slate-700 px-5 py-3 text-sm text-slate-400 hover:text-white disabled:opacity-40"
            >
              Değişiklikleri Geri Al
            </button>

            <button
              disabled={
                disabled ||
                !changed ||
                Boolean(validationError)
              }
              onClick={save}
              className="flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-bold text-[#080c14] hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Save size={18} />

              {saving
                ? "Kaydediliyor..."
                : "Ayarları Kaydet"}
            </button>

          </div>

        </div>

      </section>

    </div>
  );
}
