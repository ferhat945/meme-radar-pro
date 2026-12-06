import { NextResponse, connection } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";

// MEME RADAR PRO API V0.9.2

type DataRecord = Record<string, unknown>;

type TokenRecord = {
  mint: string;
  [key: string]: unknown;
};

type WalletRecord = {
  version?: string;
  connected?: boolean;
  processedConnected?: boolean;
  confirmedConnected?: boolean;
  updatedAt?: number;
  connectedAt?: number | null;
  lastMessageAt?: number | null;
  lastTradeAt?: number | null;
  trackedTokenCount?: number;
  retainedEventCount?: number;
  pendingEventCount?: number;
  candidateEventCount?: number;
  whaleThresholdSol?: number;
  coverageStartAt?: number;
  coverageGaps?: unknown[];
  activeGap?: number | null;
  counters?: DataRecord;
  invalidReasons?: DataRecord;
  latency?: DataRecord;
  coverage?: DataRecord;
  observedStats5m?: DataRecord;
  tokenStats?: Record<string, DataRecord>;
  whaleWallets?: DataRecord[];
  recentTrades?: DataRecord[];
  recentPendingTrades?: DataRecord[];
  recentWhaleTrades?: DataRecord[];
  recentCreatorTrades?: DataRecord[];
};

const WALLET_STALE_MS = 10000;

const NO_CACHE = {
  "Cache-Control": "no-store, max-age=0",
};

// ==========================================
// JSON DOSYALARINI OKU
// ==========================================

async function readJson<T>(
  filename: string,
  fallback: T
): Promise<T> {
  try {
    const file = path.join(
      process.cwd(),
      "data",
      filename
    );

    const content = await fs.readFile(
      file,
      "utf8"
    );

    return JSON.parse(content) as T;
  } catch {
    return fallback;
  }
}

function finiteNumber(
  value: unknown
): number | null {
  return typeof value === "number" &&
    Number.isFinite(value)
    ? value
    : null;
}

function safeArray(
  value: unknown
): DataRecord[] {
  return Array.isArray(value)
    ? value.filter(
        (item) =>
          item !== null &&
          typeof item === "object" &&
          !Array.isArray(item)
      )
    : [];
}

function safeRecord(
  value: unknown
): DataRecord {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? (value as DataRecord)
    : {};
}

// ==========================================
// TOKEN API
// ==========================================

export async function GET() {
  await connection();

  try {
    const [
      tokens,
      market,
      curves,
      security,
      wallets,
    ] = await Promise.all([
      readJson<TokenRecord[]>(
        "tokens.json",
        []
      ),

      readJson<Record<string, DataRecord>>(
        "market.json",
        {}
      ),

      readJson<Record<string, DataRecord>>(
        "curves.json",
        {}
      ),

      readJson<Record<string, DataRecord>>(
        "security.json",
        {}
      ),

      readJson<WalletRecord | null>(
        "wallets.json",
        null
      ),
    ]);

    if (!Array.isArray(tokens)) {
      throw new Error(
        "Token veri formati gecersiz."
      );
    }

    const now = Date.now();

    // ======================================
    // WALLET ENGINE VERI KALITESI
    // ======================================

    const walletUpdatedAt =
      finiteNumber(wallets?.updatedAt);

    const walletDataAgeMs =
      walletUpdatedAt !== null
        ? Math.max(
            0,
            now - walletUpdatedAt
          )
        : null;

    const walletAvailable =
      walletUpdatedAt !== null;

    const walletStale =
      walletDataAgeMs === null ||
      walletDataAgeMs > WALLET_STALE_MS ||
      (walletUpdatedAt !== null &&
        walletUpdatedAt > now + 1000);

    const processedConnected =
      walletAvailable &&
      !walletStale &&
      wallets?.processedConnected === true;

    const confirmedConnected =
      walletAvailable &&
      !walletStale &&
      wallets?.confirmedConnected === true;

    const walletEngineStatus =
      !walletAvailable
        ? "unavailable"
        : walletStale
          ? "stale"
          : confirmedConnected &&
              processedConnected
            ? "active"
            : confirmedConnected ||
                processedConnected
              ? "partial"
              : "disconnected";

    // ======================================
    // TOKEN VERILERINI BIRLESTIR
    // ======================================

    const mergedTokens = tokens
      .filter(
        (token) =>
          token &&
          typeof token.mint === "string"
      )
      .map((token) => {
        const marketData =
          safeRecord(
            market?.[token.mint]
          );

        const curveData =
          safeRecord(
            curves?.[token.mint]
          );

        const securityData =
          safeRecord(
            security?.[token.mint]
          );

        const walletData =
          safeRecord(
            wallets?.tokenStats?.[
              token.mint
            ]
          );

        const securityStatus =
          securityData.securityStatus ??
          "pending";

        const securityAnalyzed =
          securityStatus === "analyzed";

        const riskScore =
          securityAnalyzed
            ? finiteNumber(
                securityData.riskScore
              )
            : null;

        const walletObserved =
          walletData.walletStatus ===
          "observed";

        const walletStatus =
          !walletAvailable
            ? "unavailable"
            : walletStale
              ? "stale"
              : !confirmedConnected
                ? "disconnected"
                : walletObserved
                  ? "observed"
                  : "pending";

        return {
          ...token,

          ...marketData,

          ...curveData,

          ...securityData,

          // TOKEN KIMLIGINI KORU

          mint: token.mint,

          // MARKET

          marketStatus:
            marketData.marketStatus ??
            "pending",

          // CURVE

          curveStatus:
            curveData.curveStatus ??
            "pending",

          // SECURITY

          securityStatus,

          riskScore,

          riskLevel:
            securityAnalyzed
              ? securityData.riskLevel ??
                "unknown"
              : "unknown",

          riskScoreProvisional: true,

          mintAuthorityActive:
            securityAnalyzed
              ? securityData
                  .mintAuthorityActive ??
                null
              : null,

          freezeAuthorityActive:
            securityAnalyzed
              ? securityData
                  .freezeAuthorityActive ??
                null
              : null,

          creatorPercent:
            securityAnalyzed
              ? finiteNumber(
                  securityData.creatorPercent
                )
              : null,

          top1HolderPercent:
            securityAnalyzed
              ? finiteNumber(
                  securityData.top1HolderPercent
                )
              : null,

          top5HolderPercent:
            securityAnalyzed
              ? finiteNumber(
                  securityData.top5HolderPercent
                )
              : null,

          top10HolderPercent:
            securityAnalyzed
              ? finiteNumber(
                  securityData.top10HolderPercent
                )
              : null,

          // ==================================
          // WALLET INTELLIGENCE
          // ==================================

          walletStatus,

          walletObserved,

          walletStale,

          walletUpdatedAt:
            finiteNumber(
              walletData.walletUpdatedAt
            ),

          walletLastTradeAt:
            finiteNumber(
              walletData.walletLastTradeAt
            ),

          walletCreator:
            typeof walletData.walletCreator ===
            "string"
              ? walletData.walletCreator
              : null,

          walletQuoteStatus:
            walletData.walletQuoteStatus ??
            "unknown",

          walletStats1m:
            walletData.walletStats1m ??
            null,

          walletStats5m:
            walletData.walletStats5m ??
            null,

          walletStats15m:
            walletData.walletStats15m ??
            null,

          recentTrades:
            safeArray(
              walletData.recentTrades
            ).filter(
              (trade) =>
                trade.commitment ===
                "confirmed"
            ),

          recentWhaleTrades:
            safeArray(
              walletData.recentWhaleTrades
            ).filter(
              (trade) =>
                trade.commitment ===
                  "confirmed" &&
                trade.isWhale === true
            ),

          recentCreatorTrades:
            safeArray(
              walletData.recentCreatorTrades
            ).filter(
              (trade) =>
                trade.commitment ===
                  "confirmed" &&
                trade.isCreator === true
            ),
        };
      });

    // ======================================
    // MARKET ISTATISTIKLERI
    // ======================================

    const marketCount =
      mergedTokens.filter(
        (token) =>
          token.marketStatus === "indexed"
      ).length;

    const curveCount =
      mergedTokens.filter(
        (token) =>
          token.curveStatus === "active" ||
          token.curveStatus === "completed"
      ).length;

    const completedCurveCount =
      mergedTokens.filter(
        (token) =>
          token.curveStatus === "completed"
      ).length;

    // ======================================
    // SECURITY ISTATISTIKLERI
    // ======================================

    const analyzedTokens =
      mergedTokens.filter(
        (token) =>
          token.securityStatus === "analyzed"
      );

    const securityCount =
      analyzedTokens.length;

    const securityErrorCount =
      mergedTokens.filter(
        (token) =>
          token.securityStatus === "error"
      ).length;

    const securityPendingCount =
      mergedTokens.filter(
        (token) =>
          token.securityStatus === "pending"
      ).length;

    const lowRiskCount =
      analyzedTokens.filter(
        (token) =>
          token.riskLevel === "low"
      ).length;

    const mediumRiskCount =
      analyzedTokens.filter(
        (token) =>
          token.riskLevel === "medium"
      ).length;

    const highRiskCount =
      analyzedTokens.filter(
        (token) =>
          token.riskLevel === "high"
      ).length;

    const criticalRiskCount =
      analyzedTokens.filter(
        (token) =>
          token.riskLevel === "critical"
      ).length;

    // ======================================
    // WALLET ISTATISTIKLERI
    // ======================================

    const walletCount =
      mergedTokens.filter(
        (token) =>
          token.walletObserved
      ).length;

    const walletPendingCount =
      mergedTokens.filter(
        (token) =>
          token.walletStatus === "pending"
      ).length;

    const recentTrades =
      safeArray(
        wallets?.recentTrades
      ).filter(
        (trade) =>
          trade.commitment === "confirmed"
      );

    const recentPendingTrades =
      safeArray(
        wallets?.recentPendingTrades
      ).filter(
        (trade) =>
          trade.commitment === "processed" &&
          trade.confirmationStatus === "pending"
      );

    const recentWhaleTrades =
      safeArray(
        wallets?.recentWhaleTrades
      ).filter(
        (trade) =>
          trade.commitment === "confirmed" &&
          trade.isWhale === true
      );

    const recentCreatorTrades =
      safeArray(
        wallets?.recentCreatorTrades
      ).filter(
        (trade) =>
          trade.commitment === "confirmed" &&
          trade.isCreator === true
      );

    const whaleWallets =
      safeArray(wallets?.whaleWallets);

    // ======================================
    // WALLET ENGINE RESPONSE
    // ======================================

    const walletEngine = {
      version:
        wallets?.version ?? null,

      status: walletEngineStatus,

      available: walletAvailable,

      stale: walletStale,

      connected: confirmedConnected,

      processedConnected,

      confirmedConnected,

      updatedAt: walletUpdatedAt,

      dataAgeMs: walletDataAgeMs,

      connectedAt:
        wallets?.connectedAt ?? null,

      lastMessageAt:
        wallets?.lastMessageAt ?? null,

      lastTradeAt:
        wallets?.lastTradeAt ?? null,

      trackedTokenCount:
        wallets?.trackedTokenCount ?? null,

      retainedEventCount:
        wallets?.retainedEventCount ?? null,

      pendingEventCount:
        wallets?.pendingEventCount ?? null,

      candidateEventCount:
        wallets?.candidateEventCount ?? null,

      whaleThresholdSol:
        wallets?.whaleThresholdSol ?? null,

      coverageStartAt:
        wallets?.coverageStartAt ?? null,

      coverageGaps:
        wallets?.coverageGaps ?? [],

      activeGap:
        wallets?.activeGap ?? null,

      counters:
        wallets?.counters ?? null,

      invalidReasons:
        wallets?.invalidReasons ?? null,

      latency:
        wallets?.latency ?? null,

      coverage:
        wallets?.coverage ?? null,

      observedStats5m:
        wallets?.observedStats5m ?? null,

      whaleWallets,

      recentTrades,

      recentPendingTrades,

      recentWhaleTrades,

      recentCreatorTrades,

      // VERI KALITESI

      dataScope:
        "observed_pump_logs_only",

      backfillEnabled: false,

      fullChainCoverage: false,

      decoderIndependentlyVerified: false,

      statisticsCommitment: "confirmed",

      earlyDetectionCommitment: "processed",
    };

    // ======================================
    // API RESPONSE
    // ======================================

    return NextResponse.json(
      {
        success: true,

        version: "0.9.2",

        total: mergedTokens.length,

        marketCount,

        curveCount,

        completedCurveCount,

        securityCount,

        securityErrorCount,

        securityPendingCount,

        lowRiskCount,

        mediumRiskCount,

        highRiskCount,

        criticalRiskCount,

        walletCount,

        walletPendingCount,

        walletEngine,

        updatedAt: now,

        tokens: mergedTokens,
      },
      {
        headers: NO_CACHE,
      }
    );
  } catch {
    return NextResponse.json(
      {
        success: false,

        version: "0.9.2",

        error:
          "Token verileri okunamadi.",

        tokens: [],
      },
      {
        status: 500,
        headers: NO_CACHE,
      }
    );
  }
}