import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const FILE = path.resolve(
  "app/components/EarlyOpportunityPanel.tsx"
);

const BACKUP = path.resolve(
  "backups/v199-" + Date.now()
);

const original = fs.readFileSync(FILE, "utf8");

let updated = original.replace(/\r\n/g, "\n");
let written = false;

function replaceOnce(before, after) {
  const count = updated.split(before).length - 1;

  if (count !== 1) {
    throw new Error(
      "Expected unique code block: " + before
    );
  }

  updated = updated.replace(before, after);
}

try {
  replaceOnce(
    'import { useEffect, useState } from "react";',
    'import { useEffect, useState, useRef } from "react";'
  );

  replaceOnce(
    'export default function EarlyOpportunityPanel() {',
    `function TokenDetailModal({
  token,
  now,
  stale,
  onClose
}: {
  token: Opportunity;
  now: number;
  stale: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) dialog.close();

      if (copyTimer.current) {
        clearTimeout(copyTimer.current);
      }
    };
  }, []);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(token.mint);

      setCopied(true);
      setCopyError(false);

      if (copyTimer.current) {
        clearTimeout(copyTimer.current);
      }

      copyTimer.current = setTimeout(
        () => setCopied(false),
        2000
      );

    } catch {
      setCopyError(true);
    }
  }

  const priceFresh =
    !stale &&
    numeric(token.latestPriceAt) &&
    now - token.latestPriceAt >= 0 &&
    now - token.latestPriceAt <= 5000;

  const exitFresh =
    !stale &&
    token.sellRouteVerified === true &&
    !token.exitQuoteError &&
    numeric(token.paperLastExitQuoteAt) &&
    now - token.paperLastExitQuoteAt >= 0 &&
    now - token.paperLastExitQuoteAt <= 8000;

  const signalActive =
    !stale &&
    numeric(token.lastSignalAt) &&
    now - token.lastSignalAt >= 0 &&
    now - token.lastSignalAt <= 3000;

  const validMint =
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(
      token.mint
    );

  const details = [
    {
      label: "Fırsat puanı",
      value: numberText(token.initialScore, 0) + " / 100"
    },
    {
      label: "İlk tespit",
      value: ageText(token.detectedAt, now) + " önce"
    },
    {
      label: "Net SOL girişi (ilk)",
      value: numberText(token.initialNetSol, 4) + " SOL"
    },
    {
      label: "Farklı alıcı (ilk)",
      value: numberText(token.initialBuyers, 0)
    },
    {
      label: "Gerçek rezerv (ilk)",
      value: numberText(token.initialReserve, 3) + " SOL"
    },
    {
      label: "İlk Jupiter fiyatı",
      value: priceText(token.entryPriceUsd)
    },
    {
      label: priceFresh
        ? "Güncel Jupiter fiyatı"
        : "Son fiyat (eski / yok)",
      value: priceText(token.latestPriceUsd)
    },
    {
      label: "Fiyat değişimi",
      value: percentText(token.returnPercent),
      color: priceFresh
        ? signedColor(token.returnPercent)
        : "text-slate-500"
    },
    {
      label: "Gözlemlenen zirve",
      value: percentText(token.maxReturnPercent),
      color: signedColor(token.maxReturnPercent)
    },
    {
      label: "Gözlemlenen dip",
      value: percentText(token.minReturnPercent),
      color: signedColor(token.minReturnPercent)
    },
    {
      label: "İlk al-sat getirisi",
      value: percentText(token.roundTripReturnPercent),
      color: signedColor(token.roundTripReturnPercent)
    },
    {
      label: exitFresh
        ? "Tahmini net getiri"
        : "Son net getiri (eski / yok)",
      value: percentText(token.paperReturnPercent),
      color: exitFresh
        ? signedColor(token.paperReturnPercent)
        : "text-slate-500"
    },
    {
      label: "Alım fiyat etkisi",
      value: percentText(token.buyQuote?.impactPercent)
    },
    {
      label: "İlk satış fiyat etkisi",
      value: percentText(token.initialSellQuote?.impactPercent)
    },
    {
      label: "Teklif kontrol süresi",
      value: numeric(token.quoteDelayMs)
        ? numberText(token.quoteDelayMs, 0) + " ms"
        : "—"
    },
    {
      label: "Son satış teklifi",
      value: ageText(token.paperLastExitQuoteAt, now)
    }
  ];

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 m-auto max-h-[90vh] w-[95vw] max-w-3xl overflow-y-auto rounded-2xl border border-cyan-800 bg-slate-900 p-0 text-slate-200 shadow-2xl backdrop:bg-black/75"
    >
      <div className="p-5">

        <div className="flex items-start justify-between gap-4">

          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
              Erken Fırsat Analizi
            </div>

            <h2 className="mt-2 text-3xl font-bold text-white">
              {token.symbol || "Bilinmiyor"}
            </h2>

            <p className="mt-1 text-sm text-slate-400">
              {token.name}
            </p>

            <div className="mt-2 text-sm text-cyan-400">
              {signalActive
                ? token.latestStage === "STRENGTHENING"
                  ? "Güçlenen fırsat"
                  : "Aktif erken hareket"
                : "Geçmiş sinyal"}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Pencereyi kapat"
            className="rounded-lg border border-slate-700 px-4 py-2 text-xl hover:bg-slate-800"
          >
            ×
          </button>
        </div>

        <div className="mt-5 rounded-xl border border-cyan-800/60 bg-slate-950 p-4">

          <div className="mb-2 text-xs font-semibold text-cyan-400">
            TOKEN KONTRAT ADRESİ
          </div>

          <input
            readOnly
            value={token.mint}
            onFocus={(event) => event.target.select()}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 font-mono text-sm text-white outline-none"
          />

          <div className="mt-3 flex flex-wrap gap-2">

            <button
              type="button"
              onClick={copyAddress}
              className={
                "flex-1 rounded-lg px-4 py-3 text-sm font-bold text-white " +
                (copied
                  ? "bg-emerald-700"
                  : "bg-cyan-700 hover:bg-cyan-600")
              }
            >
              {copied
                ? "✓ Adres kopyalandı"
                : "Kontrat adresini kopyala"}
            </button>

            {validMint && (
              <a
                href={"https://jup.ag/swap/SOL-" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 rounded-lg bg-violet-700 px-4 py-3 text-center text-sm font-bold text-white hover:bg-violet-600"
              >
                Jupiter'de Aç ↗
              </a>
            )}

          </div>

          {copyError && (
            <p className="mt-2 text-xs text-amber-400">
              Otomatik kopyalama başarısız.
              Adres alanına tıklayıp Ctrl+C kullanabilirsin.
            </p>
          )}

        </div>

        <div className="mt-4 flex flex-wrap gap-2">

          {validMint && (
            <>
              <a
                href={"https://dexscreener.com/solana/" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs hover:bg-slate-800"
              >
                DexScreener ↗
              </a>

              <a
                href={"https://solscan.io/token/" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs hover:bg-slate-800"
              >
                Solscan ↗
              </a>

              <a
                href={"https://pump.fun/coin/" + token.mint}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs hover:bg-slate-800"
              >
                Pump.fun ↗
              </a>
            </>
          )}

        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">

          {details.map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-3"
            >
              <div className="text-[11px] text-slate-400">
                {item.label}
              </div>

              <div className={
                "mt-2 break-all text-base font-bold " +
                (item.color || "text-white")
              }>
                {item.value}
              </div>
            </div>
          ))}

        </div>

        <div className="mt-4 rounded-xl border border-slate-700 bg-slate-950/60 p-4">

          <div className="text-sm font-semibold text-white">
            Jupiter teklif durumu
          </div>

          <div className="mt-2 text-sm text-cyan-400">
            {quoteLabel(token.quoteStatus)}
          </div>

          {token.quoteReason && (
            <div className="mt-2 text-xs text-amber-400">
              {token.quoteReason}
            </div>
          )}

          <div className="mt-2 text-xs text-slate-400">
            {exitFresh
              ? "Güncel satış teklifi mevcut."
              : "Güncel satış teklifi doğrulanmadı."}
          </div>

          {token.exitQuoteError && (
            <div className="mt-2 text-xs text-amber-400">
              {token.exitQuoteError}
            </div>
          )}

        </div>

        <div className="mt-4 rounded-xl border border-amber-900/60 bg-amber-950/20 p-4">

          <div className="text-sm font-semibold text-amber-400">
            İlk tespit anındaki risk uyarıları
          </div>

          {(token.initialWarnings ?? []).length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {(token.initialWarnings ?? []).map(
                (warning, index) => (
                  <span
                    key={warning + index}
                    className="rounded-lg border border-amber-800/50 px-3 py-2 text-xs text-amber-300"
                  >
                    {warningLabel(warning)}
                  </span>
                )
              )}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-400">
              İlk tespitte kayıtlı uyarı yok.
              Bu, risksiz olduğu anlamına gelmez.
            </p>
          )}

        </div>

        <div className="mt-4 text-[11px] leading-relaxed text-slate-500">
          {stale && (
            <p className="mb-2 text-amber-400">
              Dikkat: Motor verisi güncel değil.
            </p>
          )}

          Fiyatlar Jupiter referans fiyatlarıdır.
          Net getiri 0,5 SOL tutarındaki teklif testine
          ve tahmini işlem ücretine dayanır.
          Gerçekleşmiş işlem veya satış garantisi değildir.
        </div>

      </div>
    </dialog>
  );
}

export default function EarlyOpportunityPanel() {`
  );

  replaceOnce(
    '  const [expanded, setExpanded] = useState(true);',
    `  const [expanded, setExpanded] = useState(true);

  const [selectedToken, setSelectedToken] =
    useState<Opportunity | null>(null);`
  );

  replaceOnce(
    '  const records = data?.records ?? [];',
    `  const records = data?.records ?? [];

  const detailToken = selectedToken
    ? records.find(
        (record) => record.id === selectedToken.id
      ) ?? selectedToken
    : null;

  const detailStale =
    stale ||
    (
      selectedToken !== null &&
      !records.some(
        (record) => record.id === selectedToken.id
      )
    );`
  );

  replaceOnce(
    `                          <div className="font-bold text-white">
                            {r.symbol || r.name || "Bilinmiyor"}
                          </div>`,
    `                          <button
                            type="button"
                            onClick={() => setSelectedToken(r)}
                            className="text-left font-bold text-cyan-400 underline-offset-4 hover:text-cyan-300 hover:underline"
                            title="Token ayrıntılarını aç"
                          >
                            {r.symbol || r.name || "Bilinmiyor"}
                            {" ↗"}
                          </button>`
  );

  replaceOnce(
    `                          <div className="mt-1 text-slate-500">
                            {r.mint.slice(0, 8)}...
                          </div>`,
    `                          <button
                            type="button"
                            onClick={() => setSelectedToken(r)}
                            className="mt-1 block font-mono text-slate-500 hover:text-cyan-400"
                            title="Tam kontrat adresini göster"
                          >
                            {r.mint.slice(0, 8)}...
                          </button>`
  );

  replaceOnce(
    `    </section>
  );
}`,
    `      {detailToken && (
        <TokenDetailModal
          key={detailToken.id}
          token={detailToken}
          now={now}
          stale={detailStale}
          onClose={() => setSelectedToken(null)}
        />
      )}
    </section>
  );
}`
  );

  fs.mkdirSync(BACKUP, {
    recursive: true
  });

  fs.writeFileSync(
    path.join(
      BACKUP,
      "EarlyOpportunityPanel.tsx"
    ),
    original
  );

  fs.writeFileSync(FILE, updated);
  written = true;

  console.log("Checking TypeScript...");

  execSync("npx tsc --noEmit", {
    stdio: "inherit"
  });

  console.log("");
  console.log("==============================");
  console.log("V1.9.9 UPDATE SUCCESSFUL");
  console.log("==============================");
  console.log("Token detail modal: INSTALLED");
  console.log("Contract copy: ENABLED");
  console.log("Live detail updates: ENABLED");
  console.log("Jupiter link: ENABLED");
  console.log("DexScreener link: ENABLED");
  console.log("Solscan link: ENABLED");
  console.log("Pump.fun link: ENABLED");
  console.log("ESC close: ENABLED");
  console.log("TypeScript: PASSED");
  console.log("Existing engines: UNCHANGED");
  console.log("Additional API requests: NONE");
  console.log("Additional Helius RPC: NONE");
  console.log("Backup:", BACKUP);
  console.log("==============================");

} catch (error) {
  if (written) {
    fs.writeFileSync(FILE, original);
    console.error("Original panel restored.");
  }

  console.error(
    "UPDATE FAILED:",
    error.message
  );

  process.exitCode = 1;
}