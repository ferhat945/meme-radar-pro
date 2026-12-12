
import { readFile } from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");

const SETTINGS = {
  maxSecurityAgeMs: 120000,
  maxCurveAgeMs: 60000,
  maxOpportunityAgeMs: 5000,

  minRealSolReserves: 20,
  minMarketLiquidityUsd: 5000,

  maxTop1HolderPercent: 25,
  maxCreatorPercent: 10,
};

const ALLOWED_EXTENSIONS = new Set([
  "metadataPointer",
  "tokenMetadata",
]);

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    return value as JsonRecord;
  }

  return {};
}

async function readJson(
  filename: string
): Promise<JsonRecord> {
  try {
    const content = await readFile(
      path.join(DATA_DIR, filename),
      "utf8"
    );

    return record(JSON.parse(content));
  } catch {
    return {};
  }
}

function numberValue(
  value: unknown
): number | null {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  )
    ? value
    : null;
}

function fresh(
  value: unknown,
  maxAgeMs: number
): boolean {
  const timestamp = numberValue(value);

  if (timestamp === null) return false;

  const age = Date.now() - timestamp;

  return age >= 0 && age <= maxAgeMs;
}

export async function checkBuySafety(
  mint: string,
  mode: "strict" | "simulation" = "strict"
) {
  const startedAt = Date.now();

  const [
    securityData,
    curveData,
    opportunityData,
  ] = await Promise.all([
    readJson("security.json"),
    readJson("curves.json"),
    readJson("opportunities.json"),
  ]);

  const security = record(securityData[mint]);
  const curve = record(curveData[mint]);

  const opportunity = record(
    record(opportunityData.tokenStats)[mint]
  );

  const reasons: string[] = [];
  const warnings: string[] = [];

  const securityFresh = fresh(
    security.securityUpdatedAt,
    SETTINGS.maxSecurityAgeMs
  );

  const curveFresh = fresh(
    curve.curveUpdatedAt,
    SETTINGS.maxCurveAgeMs
  );

  const opportunityFresh =
    opportunityData.status === "running" &&
    fresh(
      opportunityData.updatedAt,
      SETTINGS.maxOpportunityAgeMs
    ) &&
    fresh(
      opportunity.opportunityUpdatedAt,
      SETTINGS.maxOpportunityAgeMs
    );

  if (
    security.securityStatus !== "analyzed" ||
    !securityFresh
  ) {
    reasons.push("SECURITY_DATA_UNAVAILABLE");
  }

  if (
    security.securityCoreChecksKnown !== true ||
    security.tokenInitialized !== true
  ) {
    reasons.push("TOKEN_CHECKS_UNKNOWN");
  }

  if (
    security.mintAuthorityKnown !== true ||
    security.mintAuthorityActive !== false
  ) {
    reasons.push("MINT_AUTHORITY_UNSAFE");
  }

  if (
    security.freezeAuthorityKnown !== true ||
    security.freezeAuthorityActive !== false
  ) {
    reasons.push("FREEZE_AUTHORITY_UNSAFE");
  }

  if (security.riskLevel !== "low") {
    reasons.push("TOKEN_RISK_UNSAFE");
  }

  if (security.tokenProgram === "Token-2022") {
    if (
      security.tokenExtensionsKnown !== true ||
      !Array.isArray(security.extensionNames)
    ) {
      reasons.push("TOKEN_EXTENSIONS_UNKNOWN");
    } else {
      for (const extension of security.extensionNames) {
        if (
          typeof extension !== "string" ||
          !ALLOWED_EXTENSIONS.has(extension)
        ) {
          reasons.push("TOKEN_EXTENSION_UNSAFE");
          break;
        }
      }
    }
  } else if (
    security.tokenProgramAddress !==
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
  ) {
    reasons.push("TOKEN_PROGRAM_UNKNOWN");
  }

  const top1HolderPercent = numberValue(
    security.top1HolderPercent
  );

  if (
    top1HolderPercent === null ||
    top1HolderPercent < 0 ||
    top1HolderPercent >
      SETTINGS.maxTop1HolderPercent
  ) {
    reasons.push("HOLDER_CONCENTRATION_UNSAFE");
  }

  const creatorPercent = numberValue(
    security.creatorPercent
  );

  if (
    security.creatorBalanceKnown !== true ||
    creatorPercent === null ||
    creatorPercent < 0 ||
    creatorPercent >
      SETTINGS.maxCreatorPercent
  ) {
    reasons.push("CREATOR_BALANCE_UNSAFE");
  }

  if (
    security.holderSnapshotConsistent !== true
  ) {
    reasons.push("HOLDER_SNAPSHOT_UNSAFE");
  }

  if (security.holderAnalysisPartial === true) {
    warnings.push("HOLDER_ANALYSIS_PARTIAL");
  }

  if (security.poolExclusionComplete !== true) {
    warnings.push("POOL_EXCLUSION_INCOMPLETE");
  }

  if (!opportunityFresh) {
    reasons.push("OPPORTUNITY_DATA_STALE");
  }

  if (
    opportunity.opportunityBlocked !== false
  ) {
    reasons.push("OPPORTUNITY_BLOCKED_OR_UNKNOWN");
  }

  if (
    opportunity.requiresSecurityReview !== false
  ) {
    reasons.push("SECURITY_REVIEW_REQUIRED");
  }

  const analysis = record(
    opportunity.securityAnalysis
  );

  if (
    analysis.checksKnown !== true ||
    analysis.blocked !== false
  ) {
    reasons.push("SECURITY_ANALYSIS_UNSAFE");
  }

  const realSolReserves = numberValue(
    curve.realSolReserves
  );

  const marketLiquidityUsd = numberValue(
    opportunity.liquidity
  );

  let liquiditySource: string | null = null;

  if (
    curveFresh &&
    curve.curveStatus === "active" &&
    curve.curveComplete === false
  ) {
    liquiditySource = "bonding_curve";

    if (curve.curveIsSolPair !== true) {
      reasons.push("NON_SOL_CURVE");
    }

    if (
      realSolReserves === null ||
      realSolReserves <
        SETTINGS.minRealSolReserves
    ) {
      reasons.push("REAL_SOL_RESERVE_TOO_LOW");
    }
  } else if (
    curveFresh &&
    curve.curveComplete === true &&
    opportunityFresh &&
    opportunity.marketFresh === true &&
    marketLiquidityUsd !== null &&
    marketLiquidityUsd >=
      SETTINGS.minMarketLiquidityUsd
  ) {
    liquiditySource = "market";
  } else {
    reasons.push("LIQUIDITY_UNAVAILABLE");
  }

  // Simulation policy does not authorize live execution.
  if (mode === "simulation") {
    const advisory = new Set([
      "TOKEN_RISK_UNSAFE", "HOLDER_CONCENTRATION_UNSAFE",
      "CREATOR_BALANCE_UNSAFE", "HOLDER_SNAPSHOT_UNSAFE",
      "OPPORTUNITY_DATA_STALE", "OPPORTUNITY_BLOCKED_OR_UNKNOWN",
      "SECURITY_REVIEW_REQUIRED", "SECURITY_ANALYSIS_UNSAFE",
      "REAL_SOL_RESERVE_TOO_LOW", "LIQUIDITY_UNAVAILABLE",
    ]);
    // The aggregate core flag includes creator balance. Keep the
    // actual mint initialization, authority and extension checks hard.
    if (security.tokenInitialized === true &&
        security.tokenExtensionsKnown === true) {
      advisory.add("TOKEN_CHECKS_UNKNOWN");
    }
    for (let i = reasons.length - 1; i >= 0; i--) {
      if (advisory.has(reasons[i])) {
        warnings.push(reasons[i]);
        reasons.splice(i, 1);
      }
    }
    if (security.tokenProgram === "Token-2022" &&
        security.tokenProgramAddress !== "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb") {
      reasons.push("TOKEN_PROGRAM_UNKNOWN");
    }
  }
  warnings.push("SELLABILITY_NOT_GUARANTEED");

  return {
    mint,
    mode,

    passed: reasons.length === 0,

    reasons: [...new Set(reasons)],
    warnings: [...new Set(warnings)],

    securityFresh,
    curveFresh,
    opportunityFresh,

    riskLevel: security.riskLevel ?? "unknown",

    mintAuthorityActive:
      security.mintAuthorityActive ?? null,

    freezeAuthorityActive:
      security.freezeAuthorityActive ?? null,

    top1HolderPercent,
    creatorPercent,

    realSolReserves,
    marketLiquidityUsd,
    liquiditySource,

    securityFullyVerified: false,
    sellabilityVerified: false,

    checkedAt: Date.now(),
    durationMs: Date.now() - startedAt,

    heliusRpcRequests: 0,

    settings: SETTINGS,
    version: "2.1.3",
  };
}
