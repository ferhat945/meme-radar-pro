
"use client";

import { useEffect, useState } from "react";
import {
  Save,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";

type Config = {
  enabled: boolean;
  [key: string]: number | boolean;
};

const FIELDS: [
  string, string, number, number, number, string
][] = [["tradeBudget","Maksimum işlem bütçesi",5,150,1,"USDC"],["minTradeBudget","Minimum işlem bütçesi",5,150,1,"USDC"],["maxPositions","Maksimum açık pozisyon",1,20,1,""],["minOpportunityScore","Minimum fırsat puanı",0,100,1,""],["minDataQualityScore","Minimum veri kalitesi",0,70,1,""],["minRealSol","Minimum gerçek SOL rezervi",5,1000000,1,"SOL"],["stopLossPercent","Stop-loss",1,99,0.5,"%"],["takeProfitPercent","Take-profit",1,10000,1,"%"],["estimatedNetworkFeeUsdc","Tahmini ağ maliyeti",0,100,0.01,"USDC"],["maxHoldingMinutes","Maksimum pozisyon süresi",1,10080,1,"dk"],["cooldownMinutes","Tekrar alım beklemesi",0,10080,1,"dk"],["refreshIntervalMs","Motor kontrol aralığı",1000,60000,1000,"ms"],["maxDataAgeMs","Maksimum veri yaşı",1000,5000,100,"ms"],["rejectedRetryMs","Reddedilen token beklemesi",10000,600000,1000,"ms"],["slippageBps","Fiyat kayması",10,500,10,"bps"],["maxImpactPct","Maksimum fiyat etkisi",0.1,10,0.1,"%"],["maxRoundTripLossPct","Maksimum alım-satım kaybı",1,15,0.1,"%"],["maxQuoteAgeMs","Maksimum teklif yaşı",1000,5000,100,"ms"],["smartExitEnabled","Akilli satis (0: Kapali, 1: Acik)",0,1,1,""],["earlyProfitUsdc","Erken net kar hedefi",0,10000,0.5,"USDC"],["profitProtectionStartPercent","Kar koruma baslangici",1,1000,0.5,"%"],["trailingDrawdownPercent","Zirveden geri cekilme",0.5,50,0.5,"%"],["earlyExitOnWeakness","Zayif momentumda erken satis (0/1)",0,1,1,""]];

export default function JupiterSettingsPanel() {
  const [config, setConfig] =
    useState<Config | null>(null);

  const [revision, setRevision] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    setBusy(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch(
        "/api/settings/jupiter",
        { cache: "no-store" }
      );

      const result = await response.json();

      if (
        !response.ok ||
        !result.success ||
        result.simulation !== true
      ) {
        throw new Error(
          result.error || "Ayarlar okunamadı."
        );
      }

      setConfig(result.config);
      setRevision(result.revision);

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Bağlantı hatası."
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function save() {
    if (!config || busy) return;

    setError("");
    setMessage("");

    for (const [key, label, min, max] of FIELDS) {
      const value = config[key];

      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < min ||
        value > max
      ) {
        setError(label + ": " + min + " - " + max);
        return;
      }
    }

    if (
      Number(config.minTradeBudget) >
      Number(config.tradeBudget)
    ) {
      setError(
        "Minimum bütçe maksimum bütçeden büyük olamaz."
      );
      return;
    }

    setBusy(true);

    try {
      const response = await fetch(
        "/api/settings/jupiter",
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            config,
            revision,
          }),
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || "Kayıt başarısız."
        );
      }

      setConfig(result.config);
      setRevision(result.revision);

      setMessage(
        "Jupiter ayarları kaydedildi. Motor yeni ayarları sonraki kontrollerde okuyacak."
      );

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Kayıt hatası."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-cyan-500/30 bg-[#0c111c] p-5">

      <div className="flex flex-wrap items-center justify-between gap-4">

        <div>
          <h2 className="flex items-center gap-3 text-xl font-bold text-cyan-400">
            <SlidersHorizontal size={24} />
            Jupiter Gerçekçi Mod
          </h2>

          <p className="mt-2 text-xs text-slate-500">
            Bağımsız strateji ayarları • V1.9.1
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void load()}
          className="flex items-center gap-2 rounded-lg border border-slate-700 px-4 py-3 text-sm text-slate-300 disabled:opacity-50"
        >
          <RefreshCw size={16} />
          Yenile
        </button>

      </div>

      <div className="my-5 flex items-center gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-400">
        <ShieldCheck size={20} />
        Sanal test modu. Gerçek cüzdan işlemleri kapalı.
      </div>

      {config && (
        <>

          <label className="mb-5 flex items-center justify-between rounded-lg border border-slate-800 bg-[#080c14] p-4 text-sm text-white">
            Otomatik sanal alım
            <input
              type="checkbox"
              checked={config.enabled}
              disabled={busy}
              onChange={(event) =>
                setConfig({
                  ...config,
                  enabled: event.target.checked,
                })
              }
              className="h-5 w-5 accent-emerald-500"
            />
          </label>

          <div className="mb-5 grid gap-3 md:grid-cols-2">

            <div className="rounded-lg border border-slate-800 p-4">
              <p className="text-xs text-slate-500">
                Başlangıç sermayesi (kayıtlı ayar)
              </p>
              <p className="mt-2 font-bold text-cyan-400">
                {Number(config.initialBalance).toLocaleString()} USDC
              </p>
            </div>

            <div className="rounded-lg border border-slate-800 p-4">
              <p className="text-xs text-slate-500">
                Test süresi (kayıtlı ayar)
              </p>
              <p className="mt-2 font-bold text-cyan-400">
                {Number(config.testDurationHours)} saat
              </p>
            </div>

          </div>

          <div className="mb-5 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4">
            <h3 className="font-bold text-cyan-400">
              Akıllı Satış ve Kâr Koruma
            </h3>

            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              Jupiter satış teklifine göre net kâr hesaplanır.
              Erken kâr hedefi, momentum ve zirveden geri
              çekilme birlikte değerlendirilir.
              Yeni akıllı satış ayarları açık pozisyonlara
              da uygulanır.
            </p>

            <p className="mt-2 text-xs text-amber-400">
              0 = Kapalı, 1 = Açık.
              Erken net kâr hedefi 0 ise erken kâr
              satışı devre dışı kalır.
              Kâr koruma sınırı satış garantisi değildir.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">

            {FIELDS.map(
              ([key, label, min, max, step, suffix]) => (
                <div
                  key={key}
                  className="rounded-xl border border-slate-800 bg-[#080c14] p-4"
                >
                  <label
                    htmlFor={"jupiter-" + key}
                    className="text-sm font-medium text-slate-200"
                  >
                    {label}
                  </label>

                  <div className="relative mt-3">
                    <input
                      id={"jupiter-" + key}
                      type="number"
                      min={min}
                      max={max}
                      step={step}
                      disabled={busy}
                      value={
                        Number.isFinite(config[key])
                          ? Number(config[key])
                          : ""
                      }
                      onChange={(event) =>
                        setConfig({
                          ...config,
                          [key]: event.target.valueAsNumber,
                        })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#0c111c] px-4 py-3 pr-16 text-sm text-white outline-none focus:border-cyan-500"
                    />

                    <span className="absolute right-4 top-3 text-xs text-slate-500">
                      {suffix}
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-slate-600">
                    Aralık: {min} – {max}
                  </p>

                  {key === "slippageBps" && (
                    <p className="mt-2 text-xs text-cyan-400">
                      %{Number(config[key]) / 100}
                    </p>
                  )}
                </div>
              )
            )}

          </div>

          <div className="mt-5 rounded-lg border border-amber-500/20 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-400">
            Stop-loss ve take-profit değişiklikleri yeni
            pozisyonlara uygulanır. Mevcut portföy ve
            işlem geçmişi sıfırlanmaz. Satış teklifi
            gerçek satış garantisi değildir.
          </div>

        </>
      )}

      {error && (
        <div className="mt-4 rounded-lg bg-red-500/10 p-4 text-sm text-red-400">
          {error}
        </div>
      )}

      {message && (
        <div className="mt-4 rounded-lg bg-emerald-500/10 p-4 text-sm text-emerald-400">
          {message}
        </div>
      )}

      <button
        type="button"
        disabled={busy || !config}
        onClick={() => void save()}
        className="mt-5 flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-bold text-[#080c14] disabled:opacity-40"
      >
        <Save size={18} />
        {busy ? "İşleniyor..." : "Jupiter Ayarlarını Kaydet"}
      </button>

    </section>
  );
}
