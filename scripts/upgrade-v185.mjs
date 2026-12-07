
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const FILE = path.resolve(
  "app/components/OpportunityDashboard.tsx"
);

const BACKUP_DIR = path.resolve("backups");

console.log("\nMEME RADAR PRO V1.8.5");
console.log("LIVE PRICE DASHBOARD UPGRADE\n");

if (!fs.existsSync(FILE)) {
  throw new Error("OpportunityDashboard.tsx bulunamadi.");
}

const original = fs.readFileSync(FILE, "utf8");

let code = original.replace(/\r\n/g, "\n");

if (code.includes("function LivePriceCell(")) {
  throw new Error("Canli fiyat entegrasyonu zaten mevcut.");
}

function replaceOnce(oldText, newText, label) {
  const count = code.split(oldText).length - 1;

  if (count !== 1) {
    throw new Error(
      `${label}: Beklenen eslesme 1, bulunan ${count}. Dosya degistirilmedi.`
    );
  }

  code = code.replace(oldText, () => newText);
  console.log("[OK]", label);
}

// ==================================================
// VERSION
// ==================================================

replaceOnce(
  "// MEME RADAR PRO V1.1.0",
  "// MEME RADAR PRO V1.8.5",
  "Dashboard version"
);

// ==================================================
// REFRESH
// ==================================================

replaceOnce(
  "const REFRESH_MS = 5000;",
  `const REFRESH_MS = 1000;
const LIVE_PRICE_MAX_AGE_MS = 5000;`,
  "Refresh interval"
);

replaceOnce(
  "<span>Yenileme: 5 sn</span>",
  "<span>Yenileme: 1 sn</span>",
  "Refresh label"
);

// ==================================================
// TOKEN TYPES
// ==================================================

replaceOnce(
  "  tradeSignal?: TradeSignal;",
  `  tradeSignal?: TradeSignal;

  livePriceSol?: NullableNumber;
  livePriceAgeMs?: NullableNumber;
  livePriceFresh?: boolean;
  livePriceCoverageGap?: boolean;`,
  "Live price token fields"
);

replaceOnce(
  "    walletFreshCount: number;",
  `    livePriceFreshCount?: number;
    livePriceEarlyCount?: number;
    walletFreshCount: number;`,
  "Live price diagnostics"
);

// ==================================================
// LIVE PRICE HELPERS
// ==================================================

replaceOnce(
  "function shortMint(mint: string) {",
  `function getLivePriceAge(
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

function shortMint(mint: string) {`,
  "Live price helpers"
);

// ==================================================
// LIVE PRICE COMPONENT
// ==================================================

replaceOnce(
  "function CategoryBadge({",
  `function LivePriceCell({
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

function CategoryBadge({`,
  "Live price component"
);

// ==================================================
// TOKEN DETAIL
// ==================================================

replaceOnce(
  '          <Section title="Piyasa verileri">',
  `          <Section title="Canli rezerv fiyati">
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

          <Section title="Piyasa verileri">`,
  "Token detail live price"
);

replaceOnce(
  'label="Fiyat"\n                value={formatPrice(token.price)}',
  'label="Market fiyati (USD)"\n                value={formatPrice(token.price)}',
  "USD price distinction"
);

// ==================================================
// LIVE PRICE COUNTS
// ==================================================

replaceOnce(
  "  const filteredTokens = useMemo(() => {",
  `  const livePriceTokens = allTokens.filter(
    (token) => isLivePriceCurrent(token, now, !live)
  );

  const liveEarlyCount = livePriceTokens.filter(
    (token) => token.earlyEligible === true
  ).length;

  const filteredTokens = useMemo(() => {`,
  "Current live price counters"
);

// ==================================================
// HEADER STATUS
// ==================================================

replaceOnce(
  "<span>Panel RPC isteği: 0</span>",
  `<span>Panel RPC isteği: 0</span>

          <span className="text-emerald-400">
            Canli fiyat: {livePriceTokens.length}
          </span>

          <span className="text-amber-400">
            Canli erken aday: {liveEarlyCount}
          </span>`,
  "Header live price counters"
);

// ==================================================
// SIGNAL CENTER
// ==================================================

replaceOnce(
  `                  {formatPrice(token.price)}`,
  `                  <LivePriceCell
                    token={token}
                    now={now}
                    unavailable={!live}
                  />

                  <p className="mt-1 text-[10px] text-slate-500">
                    Market: {formatPrice(token.price)}
                  </p>`,
  "Signal center live price"
);

// ==================================================
// RADAR TABLE
// ==================================================

replaceOnce(
  'min-w-[1450px]',
  'min-w-[1620px]',
  "Radar table width"
);

replaceOnce(
  '                  "MCAP",',
  `                  "CANLI FIYAT (SOL)",
                  "MCAP",`,
  "Radar price column"
);

replaceOnce(
  `                  <td className="whitespace-nowrap px-3 py-4 text-xs">
                    {formatMoney(token.marketCap)}
                  </td>`,
  `                  <td className="px-3 py-4">
                    <LivePriceCell
                      token={token}
                      now={now}
                      unavailable={!live}
                    />
                  </td>

                  <td className="whitespace-nowrap px-3 py-4 text-xs">
                    {formatMoney(token.marketCap)}
                  </td>`,
  "Radar live price cells"
);

replaceOnce(
  "colSpan={14}",
  "colSpan={15}",
  "Radar column count"
);

// ==================================================
// FOOTER
// ==================================================

replaceOnce(
  "MEME RADAR PRO V1.8.0 — SMART SIGNAL DASHBOARD",
  "MEME RADAR PRO V1.8.5 — LIVE PRICE DASHBOARD",
  "Footer version"
);

// ==================================================
// TYPESCRIPT SYNTAX VALIDATION
// ==================================================

const source = ts.createSourceFile(
  FILE,
  code,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

if (source.parseDiagnostics.length > 0) {
  for (const diagnostic of source.parseDiagnostics) {
    console.error(
      ts.flattenDiagnosticMessageText(
        diagnostic.messageText,
        "\n"
      )
    );
  }

  throw new Error(
    "TSX syntax kontrolu basarisiz. Dosya degistirilmedi."
  );
}

console.log("[OK] TSX syntax validation");

// ==================================================
// BACKUP AND SAVE
// ==================================================

fs.mkdirSync(BACKUP_DIR, { recursive: true });

const backup = path.join(
  BACKUP_DIR,
  `OpportunityDashboard-before-v185-${Date.now()}.tsx`
);

fs.writeFileSync(backup, original, "utf8");

const tempFile = FILE + ".v185.tmp";

fs.writeFileSync(tempFile, code, "utf8");
fs.renameSync(tempFile, FILE);

console.log("\n======================================");
console.log("V1.8.5 UPGRADE SUCCESSFUL");
console.log("Dashboard refresh: 1000 ms");
console.log("Live price max age: 5000 ms");
console.log("Additional Helius RPC: 0");
console.log("Trading rules: UNCHANGED");
console.log("Backup:", backup);
console.log("======================================\n");
