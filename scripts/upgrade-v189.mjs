import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();

const dashboardFile =
  "app/components/SettingsDashboard.tsx";

const executionFile =
  "scripts/jupiter-execution.mjs";

const strategyFile =
  "scripts/strategy-realistic-monitor.mjs";

const panelFile =
  "app/components/JupiterSettingsPanel.tsx";

const apiFile =
  "app/api/settings/jupiter/route.ts";

const configFile =
  "data/strategy-realistic-config.json";

const backupDir = path.join(
  ROOT,
  "backups",
  `v189-${Date.now()}`
);

const changes = new Map();
const originals = new Map();

function read(file) {
  return fs.readFileSync(
    path.join(ROOT, file),
    "utf8"
  ).replace(/\r\n/g, "\n");
}

function replaceOnce(source, oldText, newText) {
  const count = source.split(oldText).length - 1;

  if (count !== 1) {
    throw new Error(
      `Patch match error (${count}): ${oldText.slice(0, 100)}`
    );
  }

  return source.replace(oldText, newText);
}

const fields = [
  ["tradeBudget", "Maksimum işlem bütçesi", 25, 150, 1, "USDC"],
  ["minTradeBudget", "Minimum işlem bütçesi", 25, 150, 1, "USDC"],
  ["maxPositions", "Maksimum açık pozisyon", 1, 5, 1, ""],
  ["minOpportunityScore", "Minimum fırsat puanı", 60, 100, 1, ""],
  ["minDataQualityScore", "Minimum veri kalitesi", 60, 70, 1, ""],
  ["minRealSol", "Minimum gerçek SOL rezervi", 30, 1000000, 1, "SOL"],
  ["stopLossPercent", "Stop-loss", 1, 99, 0.5, "%"],
  ["takeProfitPercent", "Take-profit", 1, 10000, 1, "%"],
  ["estimatedNetworkFeeUsdc", "Tahmini ağ maliyeti", 0, 100, 0.01, "USDC"],
  ["maxHoldingMinutes", "Maksimum pozisyon süresi", 1, 10080, 1, "dk"],
  ["cooldownMinutes", "Tekrar alım beklemesi", 0, 10080, 1, "dk"],
  ["refreshIntervalMs", "Motor kontrol aralığı", 1000, 60000, 1000, "ms"],
  ["maxDataAgeMs", "Maksimum veri yaşı", 1000, 5000, 100, "ms"],
  ["rejectedRetryMs", "Reddedilen token beklemesi", 10000, 600000, 1000, "ms"],
  ["slippageBps", "Fiyat kayması", 10, 300, 10, "bps"],
  ["maxImpactPct", "Maksimum fiyat etkisi", 0.1, 2, 0.1, "%"],
  ["maxRoundTripLossPct", "Maksimum alım-satım kaybı", 1, 5, 0.1, "%"],
  ["maxQuoteAgeMs", "Maksimum teklif yaşı", 1000, 2000, 100, "ms"],
];

const quoteDefaults = {
  slippageBps: 100,
  maxImpactPct: 2,
  maxRoundTripLossPct: 5,
  maxQuoteAgeMs: 2000,
};

try {
  const config = JSON.parse(read(configFile));

  let dashboard = read(dashboardFile);
  let execution = read(executionFile);
  let strategy = read(strategyFile);

  if (dashboard.includes("JupiterSettingsPanel")) {
    throw new Error("V1.8.9 zaten kurulmuş olabilir.");
  }

  for (const [key, value] of Object.entries(quoteDefaults)) {
    if (config[key] === undefined) {
      config[key] = value;
    }
  }

  // =====================================
  // JUPITER EXECUTION SETTINGS
  // =====================================

  execution = replaceOnce(
    execution,
    'import { setTimeout as sleep } from "node:timers/promises";',
    `import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";`
  );

  execution = replaceOnce(
    execution,
    "export const SETTINGS = Object.freeze({",
    "const DEFAULT_SETTINGS = Object.freeze({"
  );

  execution = replaceOnce(
    execution,
    "let lastRequestAt = 0;",
    `
const CONFIG_FILE = path.join(
  process.cwd(),
  "data",
  "strategy-realistic-config.json"
);

let activeSettings = { ...DEFAULT_SETTINGS };

export const SETTINGS = new Proxy(
  DEFAULT_SETTINGS,
  {
    get(target, key) {
      return activeSettings[key] ?? target[key];
    }
  }
);

export function reloadExecutionSettings() {
  const saved = JSON.parse(
    fs.readFileSync(CONFIG_FILE, "utf8")
  );

  const next = { ...DEFAULT_SETTINGS };

  const limits = {
    slippageBps: [10, 300],
    maxImpactPct: [0.1, 2],
    maxRoundTripLossPct: [1, 5],
    maxQuoteAgeMs: [1000, 2000],
  };

  for (const [key, range] of Object.entries(limits)) {
    const value = saved[key] ?? DEFAULT_SETTINGS[key];

    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < range[0] ||
      value > range[1]
    ) {
      throw new Error("INVALID_JUPITER_SETTING_" + key);
    }

    next[key] = value;
  }

  if (!Number.isInteger(next.slippageBps)) {
    throw new Error("INVALID_SLIPPAGE_BPS");
  }

  activeSettings = next;
  return { ...activeSettings };
}

let lastRequestAt = 0;`
  );

  // Proxy must use a mutable target because
  // DEFAULT_SETTINGS is frozen.
  execution = replaceOnce(
    execution,
    "  DEFAULT_SETTINGS,\n  {\n    get(target, key)",
    "  { ...DEFAULT_SETTINGS },\n  {\n    get(target, key)"
  );

  execution = replaceOnce(
    execution,
    "  availableUsdc = 150\n) {\n  const budgets = [150, 100, 50, 25];",
    `  availableUsdc = 150,
  minimumUsdc = 25
) {
  reloadExecutionSettings();

  const maximum = Math.min(150, availableUsdc);
  const minimum = Math.max(25, minimumUsdc);

  if (
    !Number.isFinite(maximum) ||
    !Number.isFinite(minimum) ||
    maximum < minimum
  ) {
    return {
      mint,
      accepted: false,
      selectedBudget: null,
      attempts: [{
        reason: "INSUFFICIENT_BUDGET",
        timestamp: Date.now(),
      }],
      checkedAt: Date.now(),
    };
  }

  const budgets = [
    ...new Set([
      Math.floor(maximum * 100) / 100,
      100,
      50,
      minimum,
    ])
  ]
    .filter(value =>
      value >= minimum && value <= maximum
    )
    .sort((a, b) => b - a);`
  );

  execution = replaceOnce(
    execution,
    `  const quote = await getQuote(
    mint,
    USDC,
    String(tokenAmountRaw)
  );`,
    `  reloadExecutionSettings();

  const quote = await getQuote(
    mint,
    USDC,
    String(tokenAmountRaw)
  );`
  );

  // =====================================
  // REALISTIC STRATEGY
  // =====================================

  strategy = replaceOnce(
    strategy,
    `      token.mint,
      availableBudget
    );`,
    `      token.mint,
      availableBudget,
      config.minTradeBudget
    );`
  );

  strategy = replaceOnce(
    strategy,
    'const VERSION = "1.8.8";',
    'const VERSION = "1.8.9";'
  );

  // =====================================
  // SETTINGS API
  // =====================================

  const api = `
import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const FILE = path.join(
  process.cwd(),
  "data",
  "strategy-realistic-config.json"
);

const FIELDS = ${JSON.stringify(fields)};

const DEFAULTS = ${JSON.stringify(quoteDefaults)};

const headers = {
  "Cache-Control": "no-store",
};

function revision(raw: string) {
  return crypto
    .createHash("sha256")
    .update(raw)
    .digest("hex");
}

async function load() {
  const raw = await fs.readFile(FILE, "utf8");

  const config = {
    ...DEFAULTS,
    ...JSON.parse(raw),
  };

  return {
    config,
    revision: revision(raw),
  };
}

export async function GET() {
  try {
    const data = await load();

    return NextResponse.json({
      success: true,
      simulation: true,
      ...data,
    }, { headers });
  } catch {
    return NextResponse.json({
      success: false,
      error: "Jupiter ayarları okunamadı.",
    }, { status: 500, headers });
  }
}

let writing = false;

export async function PUT(request: Request) {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");

  if (
    origin &&
    new URL(origin).host !== host
  ) {
    return NextResponse.json({
      success: false,
      error: "Geçersiz istek kaynağı.",
    }, { status: 403, headers });
  }

  if (writing) {
    return NextResponse.json({
      success: false,
      error: "Başka bir kayıt işlemi devam ediyor.",
    }, { status: 409, headers });
  }

  writing = true;

  let temporary: string | null = null;

  try {
    const body = await request.json();
    const current = await load();

    if (body.revision !== current.revision) {
      return NextResponse.json({
        success: false,
        error: "Ayarlar değişmiş. Önce yenile.",
      }, { status: 409, headers });
    }

    const incoming = body.config;

    if (
      !incoming ||
      typeof incoming.enabled !== "boolean"
    ) {
      throw new Error("Geçersiz ayarlar.");
    }

    const next = {
      ...current.config,
      enabled: incoming.enabled,
    };

    for (const field of FIELDS) {
      const key = String(field[0]);
      const label = String(field[1]);
      const min = Number(field[2]);
      const max = Number(field[3]);
      const value = incoming[key];

      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < min ||
        value > max
      ) {
        throw new Error(
          label + ": " + min + " - " + max
        );
      }

      next[key] = value;
    }

    if (
      !Number.isInteger(next.maxPositions) ||
      !Number.isInteger(next.slippageBps) ||
      next.minTradeBudget > next.tradeBudget
    ) {
      throw new Error(
        "Pozisyon, slippage veya bütçe değerleri geçersiz."
      );
    }

    const raw = JSON.stringify(next, null, 2);

    temporary =
      FILE + "." + crypto.randomUUID() + ".tmp";

    await fs.writeFile(temporary, raw, "utf8");
    await fs.rename(temporary, FILE);

    temporary = null;

    return NextResponse.json({
      success: true,
      simulation: true,
      config: next,
      revision: revision(raw),
    }, { headers });

  } catch (error) {
    return NextResponse.json({
      success: false,
      error: error instanceof Error
        ? error.message
        : "Ayarlar kaydedilemedi.",
    }, { status: 400, headers });

  } finally {
    if (temporary) {
      await fs.unlink(temporary).catch(() => {});
    }

    writing = false;
  }
}
`;

  // =====================================
  // JUPITER SETTINGS PANEL
  // =====================================

  const panel = `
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
][] = ${JSON.stringify(fields)};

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
            Bağımsız strateji ayarları • V1.8.9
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
        Sanal işlem aktif. Gerçek cüzdan işlemleri kapalı.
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
`;

  // =====================================
  // DASHBOARD INTEGRATION
  // =====================================

  dashboard = replaceOnce(
    dashboard,
    'import { useEffect, useState } from "react";',
    `import { useEffect, useState } from "react";
import JupiterSettingsPanel from "./JupiterSettingsPanel";`
  );

  dashboard = replaceOnce(
    dashboard,
    "      {/* HEADER */}",
    `      <JupiterSettingsPanel />

      {/* HEADER */}`
  );

  // =====================================
  // BACKUP AND INSTALL
  // =====================================

  changes.set(dashboardFile, dashboard);
  changes.set(executionFile, execution);
  changes.set(strategyFile, strategy);
  changes.set(apiFile, api);
  changes.set(panelFile, panel);
  changes.set(
    configFile,
    JSON.stringify(config, null, 2)
  );

  for (const file of changes.keys()) {
    const full = path.join(ROOT, file);

    if (fs.existsSync(full)) {
      const original = fs.readFileSync(full);
      originals.set(file, original);

      const backup = path.join(backupDir, file);

      fs.mkdirSync(
        path.dirname(backup),
        { recursive: true }
      );

      fs.writeFileSync(backup, original);
    } else {
      originals.set(file, null);
    }
  }

  try {
    for (const [file, content] of changes) {
      const full = path.join(ROOT, file);

      fs.mkdirSync(
        path.dirname(full),
        { recursive: true }
      );

      fs.writeFileSync(full, content, "utf8");

      console.log("UPDATED:", file);
    }

    for (const file of [
      executionFile,
      strategyFile,
    ]) {
      execFileSync(
        process.execPath,
        ["--check", file],
        { stdio: "inherit" }
      );
    }

    const tsc = path.join(
      ROOT,
      "node_modules",
      "typescript",
      "bin",
      "tsc"
    );

    execFileSync(
      process.execPath,
      [tsc, "--noEmit"],
      { stdio: "inherit" }
    );

  } catch (error) {
    for (const [file, original] of originals) {
      const full = path.join(ROOT, file);

      if (original === null) {
        fs.rmSync(full, { force: true });
      } else {
        fs.writeFileSync(full, original);
      }
    }

    throw new Error(
      "Installation failed. Changes rolled back. " +
      error.message
    );
  }

  console.log("");
  console.log("====================================");
  console.log("V1.8.9 INSTALLATION SUCCESSFUL");
  console.log("Jupiter Settings: INSTALLED");
  console.log("JavaScript checks: PASSED");
  console.log("TypeScript checks: PASSED");
  console.log("Portfolio reset: NO");
  console.log("Real trading: DISABLED");
  console.log("Additional Helius RPC: NONE");
  console.log("Backup:", backupDir);
  console.log("====================================");

} catch (error) {
  console.error("");
  console.error("INSTALLATION ERROR:", error.message);
  process.exitCode = 1;
}