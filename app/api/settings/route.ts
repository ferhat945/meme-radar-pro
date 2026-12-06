
import { NextResponse, connection } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const DATA_DIR = path.join(process.cwd(), "data");

const CONFIG_FILE = path.join(
  DATA_DIR,
  "strategy-config.json"
);

const STATE_FILE = path.join(
  DATA_DIR,
  "strategy.json"
);

const HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

const DEFAULT_CONFIG = {
  enabled: true,
  initialBalance: 5000,
  tradeBudget: 100,
  maxPositions: 5,
  minOpportunityScore: 60,
  minDataQualityScore: 60,
  stopLossPercent: 15,
  takeProfitPercent: 100,
  feePercent: 1,
  slippagePercent: 1,
  maxHoldingMinutes: 120,
  cooldownMinutes: 30,
  refreshIntervalMs: 5000,
  maxDataAgeMs: 20000,
};

type StrategyConfig = typeof DEFAULT_CONFIG;

type NumericKey = Exclude<
  keyof StrategyConfig,
  "enabled"
>;

const LIMITS: Record<
  NumericKey,
  [number, number]
> = {
  initialBalance: [1, 100000000],
  tradeBudget: [1, 1000000],
  maxPositions: [1, 100],
  minOpportunityScore: [0, 100],
  minDataQualityScore: [0, 70],
  stopLossPercent: [1, 99],
  takeProfitPercent: [1, 10000],
  feePercent: [0, 10],
  slippagePercent: [0, 25],
  maxHoldingMinutes: [1, 10080],
  cooldownMinutes: [0, 10080],
  refreshIntervalMs: [1000, 60000],
  maxDataAgeMs: [5000, 60000],
};

function isObject(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function validateConfig(
  value: unknown
): StrategyConfig {
  if (!isObject(value)) {
    throw new Error("Geçersiz ayar verisi.");
  }

  if (typeof value.enabled !== "boolean") {
    throw new Error("Strateji durumu geçersiz.");
  }

  for (const key of Object.keys(LIMITS) as NumericKey[]) {
    const item = value[key];

    const [min, max] = LIMITS[key];

    if (
      typeof item !== "number" ||
      !Number.isFinite(item) ||
      item < min ||
      item > max
    ) {
      throw new Error(
        `${key}: Değer ${min} ile ${max} arasında olmalıdır.`
      );
    }
  }

  if (!Number.isInteger(value.maxPositions)) {
    throw new Error(
      "Maksimum pozisyon tam sayı olmalıdır."
    );
  }

  const result = {
    ...DEFAULT_CONFIG,
  };

  result.enabled = value.enabled;

  for (const key of Object.keys(LIMITS) as NumericKey[]) {
    result[key] = value[key] as number;
  }

  return result;
}

async function readConfig() {
  const raw = await fs.readFile(
    CONFIG_FILE,
    "utf8"
  );

  const parsed: unknown = JSON.parse(raw);

  if (!isObject(parsed)) {
    throw new Error("Ayar dosyası geçersiz.");
  }

  return validateConfig({
    ...DEFAULT_CONFIG,
    ...parsed,
  });
}

async function readState() {
  try {
    const raw = await fs.readFile(
      STATE_FILE,
      "utf8"
    );

    const data = JSON.parse(raw);

    if (data.simulation !== true) {
      return null;
    }

    return data;
  } catch {
    return null;
  }
}

function revisionOf(config: StrategyConfig) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(config))
    .digest("hex");
}

function localRequest(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");

  if (!origin || !host) {
    return false;
  }

  const allowedHosts = new Set([
    "localhost:3000",
    "127.0.0.1:3000",
    "[::1]:3000",
  ]);

  try {
    const originUrl = new URL(origin);

    return (
      originUrl.protocol === "http:" &&
      allowedHosts.has(originUrl.host) &&
      allowedHosts.has(host) &&
      originUrl.host === host
    );
  } catch {
    return false;
  }
}

function response(
  data: unknown,
  status = 200
) {
  return NextResponse.json(data, {
    status,
    headers: HEADERS,
  });
}

let writing = false;

export async function GET() {
  await connection();

  try {
    const config = await readConfig();
    const state = await readState();

    return response({
      success: true,
      config,
      revision: revisionOf(config),
      simulation: true,

      portfolio: state
        ? {
            initialBalance:
              state.initialBalance,

            cash: state.cash,

            openPositions:
              Array.isArray(state.positions)
                ? state.positions.length
                : null,

            status: state.status,

            updatedAt: state.updatedAt,
          }
        : null,
    });
  } catch {
    return response(
      {
        success: false,
        error:
          "Ayar dosyası okunamadı. Strateji motorunu kontrol edin.",
      },
      503
    );
  }
}

export async function PUT(request: Request) {
  await connection();

  if (!localRequest(request)) {
    return response(
      {
        success: false,
        error: "Yetkisiz ayar isteği.",
      },
      403
    );
  }

  const contentType =
    request.headers.get("content-type") || "";

  if (!contentType.includes("application/json")) {
    return response(
      {
        success: false,
        error: "JSON veri bekleniyor.",
      },
      415
    );
  }

  if (writing) {
    return response(
      {
        success: false,
        error: "Başka bir ayar işlemi devam ediyor.",
      },
      409
    );
  }

  writing = true;

  let tempFile: string | null = null;

  try {
    const raw = await request.text();

    if (Buffer.byteLength(raw, "utf8") > 16384) {
      return response(
        {
          success: false,
          error: "İstek çok büyük.",
        },
        413
      );
    }

    let body: unknown;

    try {
      body = JSON.parse(raw);
    } catch {
      return response(
        {
          success: false,
          error: "Geçersiz JSON.",
        },
        400
      );
    }

    if (!isObject(body) || !isObject(body.config)) {
      return response(
        {
          success: false,
          error: "Geçersiz ayar isteği.",
        },
        400
      );
    }

    const current = await readConfig();

    if (body.revision !== revisionOf(current)) {
      return response(
        {
          success: false,
          error:
            "Ayarlar değişmiş. Sayfayı yenileyip tekrar deneyin.",
        },
        409
      );
    }

    let next: StrategyConfig;

    try {
      next = validateConfig(body.config);
    } catch (error) {
      return response(
        {
          success: false,
          error:
            error instanceof Error
              ? error.message
              : "Geçersiz ayarlar.",
        },
        400
      );
    }

    // Mevcut portföy sermayesini koru.
    next.initialBalance = current.initialBalance;

    await fs.mkdir(DATA_DIR, {
      recursive: true,
    });

    tempFile =
      `${CONFIG_FILE}.${crypto.randomUUID()}.tmp`;

    await fs.writeFile(
      tempFile,
      JSON.stringify(next, null, 2),
      {
        encoding: "utf8",
        flag: "wx",
      }
    );

    await fs.rename(tempFile, CONFIG_FILE);

    tempFile = null;

    return response({
      success: true,
      config: next,
      revision: revisionOf(next),
      message: "Strateji ayarları kaydedildi.",
    });
  } catch {
    return response(
      {
        success: false,
        error:
          "Ayarlar kaydedilemedi. Mevcut dosyayı kontrol edin.",
      },
      500
    );
  } finally {
    if (tempFile) {
      await fs.unlink(tempFile).catch(() => {});
    }

    writing = false;
  }
}
