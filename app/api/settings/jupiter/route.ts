
import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const FILE = path.join(
  process.cwd(),
  "data",
  "strategy-realistic-config.json"
);

const FIELDS = [["tradeBudget","Maksimum işlem bütçesi",5,150,1,"USDC"],["minTradeBudget","Minimum işlem bütçesi",5,150,1,"USDC"],["maxPositions","Maksimum açık pozisyon",1,20,1,""],["minOpportunityScore","Minimum fırsat puanı",0,100,1,""],["minDataQualityScore","Minimum veri kalitesi",0,70,1,""],["minRealSol","Minimum gerçek SOL rezervi",5,1000000,1,"SOL"],["stopLossPercent","Stop-loss",1,99,0.5,"%"],["takeProfitPercent","Take-profit",1,10000,1,"%"],["estimatedNetworkFeeUsdc","Tahmini ağ maliyeti",0,100,0.01,"USDC"],["maxHoldingMinutes","Maksimum pozisyon süresi",1,10080,1,"dk"],["cooldownMinutes","Tekrar alım beklemesi",0,10080,1,"dk"],["refreshIntervalMs","Motor kontrol aralığı",1000,60000,1000,"ms"],["maxDataAgeMs","Maksimum veri yaşı",1000,5000,100,"ms"],["rejectedRetryMs","Reddedilen token beklemesi",10000,600000,1000,"ms"],["slippageBps","Fiyat kayması",10,500,10,"bps"],["maxImpactPct","Maksimum fiyat etkisi",0.1,10,0.1,"%"],["maxRoundTripLossPct","Maksimum alım-satım kaybı",1,15,0.1,"%"],["maxQuoteAgeMs","Maksimum teklif yaşı",1000,5000,100,"ms"],["smartExitEnabled","Akilli satis (0: Kapali, 1: Acik)",0,1,1,""],["earlyProfitUsdc","Erken net kar hedefi",0,10000,0.5,"USDC"],["profitProtectionStartPercent","Kar koruma baslangici",1,1000,0.5,"%"],["trailingDrawdownPercent","Zirveden geri cekilme",0.5,50,0.5,"%"],["earlyExitOnWeakness","Zayif momentumda erken satis (0/1)",0,1,1,""]];

const DEFAULTS = {"slippageBps":100,"maxImpactPct":2,"maxRoundTripLossPct":5,"maxQuoteAgeMs":2000,"smartExitEnabled":1,"earlyProfitUsdc":5,"profitProtectionStartPercent":5,"trailingDrawdownPercent":3,"earlyExitOnWeakness":1};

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
      ![0, 1].includes(next.smartExitEnabled) ||
      ![0, 1].includes(next.earlyExitOnWeakness) ||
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
