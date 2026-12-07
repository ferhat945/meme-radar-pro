import fs from "node:fs";
import path from "node:path";

const FILE = path.resolve(
  "app/components/StrategyDashboard.tsx"
);

const BACKUP_DIR = path.resolve(
  "backups",
  "dashboard-v188-" + Date.now()
);

const original = fs.readFileSync(FILE, "utf8");

let code = original;

function replaceOnce(oldText, newText, label) {
  const count = code.split(oldText).length - 1;

  if (count !== 1) {
    throw new Error(
      label + ": Expected 1 match, found " + count
    );
  }

  code = code.replace(oldText, newText);

  console.log("OK:", label);
}

try {
  replaceOnce(
    "type ComparisonPortfolio = {",
    `type RealisticDiagnostics = {
  entryAttempts?: number;
  acceptedEntries?: number;
  rejectedEntries?: number;
  exitAttempts?: number;
  failedExitQuotes?: number;
  successfulExitQuotes?: number;
  unsellablePositions?: number;
  apiRequests?: number;
  apiErrors?: number;
  apiRateLimits?: number;
  heliusRpcRequests?: number;
};

type ComparisonPortfolio = {
  version?: string;
  sourceStatus?: string;
  diagnostics?: RealisticDiagnostics | null;
  closedTrades?: ClosedTrade[];`,
    "Realistic types"
  );

  replaceOnce(
    "V1.8.7 • Türkiye saati • Tamamen sanal işlem",
    "V1.8.8 • Türkiye saati • 3 bağımsız sanal strateji",
    "Dashboard version"
  );

  replaceOnce(
    '<div className="mt-5 grid gap-4 xl:grid-cols-2">',
    '<div className="mt-5 grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">',
    "Three portfolio layout"
  );

  replaceOnce(
    `const label =
            portfolio.mode === "opportunity"
              ? "Fırsat Modu"
              : "Sinyal Modu";`,
    `const realistic = portfolio.mode === "realistic";

          const diagnostics = portfolio.diagnostics;

          const label =
            portfolio.mode === "opportunity"
              ? "Fırsat Modu"
              : portfolio.mode === "signal"
                ? "Sinyal Modu"
                : "Jupiter Gerçekçi Mod";`,
    "Portfolio labels"
  );

  replaceOnce(
    `{label}
              </h3>`,
    `{label}
              </h3>

              {realistic && (
                <p className="mt-2 text-xs text-emerald-400">
                  Jupiter teklif tabanlı sanal işlem
                </p>
              )}`,
    "Realistic heading"
  );

  replaceOnce(
    `<h4 className="mb-3 mt-6 font-semibold">
                Günlük işlem geçmişi
              </h4>`,
    `{realistic && (
                <div className="mt-5 space-y-4">

                  <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-4">

                    <h4 className="font-semibold text-cyan-400">
                      Jupiter İşlem Kontrolleri
                    </h4>

                    <div className="mt-4 grid grid-cols-2 gap-3">

                      <MetricCard
                        label="Nakit USDC"
                        value={money(metrics?.cash)}
                        color="text-emerald-400"
                      />

                      <MetricCard
                        label="Alım denemesi"
                        value={numberText(
                          diagnostics?.entryAttempts
                        )}
                      />

                      <MetricCard
                        label="Kabul edilen alım"
                        value={numberText(
                          diagnostics?.acceptedEntries
                        )}
                        color="text-emerald-400"
                      />

                      <MetricCard
                        label="Reddedilen alım"
                        value={numberText(
                          diagnostics?.rejectedEntries
                        )}
                        color="text-amber-400"
                      />

                      <MetricCard
                        label="Başarılı satış teklifi"
                        value={numberText(
                          diagnostics?.successfulExitQuotes
                        )}
                        color="text-emerald-400"
                      />

                      <MetricCard
                        label="Başarısız satış teklifi"
                        value={numberText(
                          diagnostics?.failedExitQuotes
                        )}
                        color="text-red-400"
                      />

                      <MetricCard
                        label="Satış teklifi alınamayan"
                        value={numberText(
                          diagnostics?.unsellablePositions
                        )}
                        color="text-amber-400"
                      />

                      <MetricCard
                        label="Tahmini işlem maliyeti"
                        value={money(metrics?.totalFees)}
                      />

                      <MetricCard
                        label="Jupiter API sorgusu"
                        value={numberText(
                          diagnostics?.apiRequests
                        )}
                      />

                      <MetricCard
                        label="Jupiter API hatası"
                        value={numberText(
                          diagnostics?.apiErrors
                        )}
                      />

                      <MetricCard
                        label="API limit hatası"
                        value={numberText(
                          diagnostics?.apiRateLimits
                        )}
                      />

                      <MetricCard
                        label="Helius RPC sorgusu"
                        value={numberText(
                          diagnostics?.heliusRpcRequests
                        )}
                      />

                    </div>

                    <p className="mt-4 text-xs text-slate-400">
                      Gerçek cüzdan ve işlem imzalama kapalı.
                      Jupiter teklifleri gerçek işlem
                      gerçekleşmesini garanti etmez.
                    </p>

                  </div>

                  <h4 className="font-semibold text-white">
                    Gerçekçi Mod Kapanan İşlemler
                  </h4>

                  <div className="max-h-80 overflow-auto">
                    <table className="w-full whitespace-nowrap text-left text-xs">

                      <thead className="text-slate-500">
                        <tr>
                          <th className="p-2">Token</th>
                          <th className="p-2">Maliyet</th>
                          <th className="p-2">Satış</th>
                          <th className="p-2">Net K/Z</th>
                        </tr>
                      </thead>

                      <tbody>
                        {(portfolio.closedTrades ?? [])
                          .slice()
                          .sort((a, b) => b.closedAt - a.closedAt)
                          .slice(0, 50)
                          .map(trade => (
                            <tr
                              key={trade.id}
                              className="border-t border-slate-800"
                            >
                              <td className="p-2">
                                {trade.symbol}
                              </td>

                              <td className="p-2">
                                {money(trade.cost)}
                              </td>

                              <td className="p-2">
                                {money(trade.proceeds)}
                              </td>

                              <td className={
                                "p-2 " + pnlColor(trade.pnl)
                              }>
                                {money(trade.pnl)}
                              </td>
                            </tr>
                          ))}

                        {(portfolio.closedTrades ?? []).length === 0 && (
                          <tr>
                            <td
                              colSpan={4}
                              className="p-5 text-center text-slate-500"
                            >
                              Henüz kapanan işlem yok.
                            </td>
                          </tr>
                        )}
                      </tbody>

                    </table>
                  </div>

                </div>
              )}

              <h4 className="mb-3 mt-6 font-semibold">
                Günlük işlem geçmişi
              </h4>`,
    "Jupiter diagnostics and trade history"
  );

  replaceOnce(
    `Sonuçlar referans fiyatlar ve tahmini işlem
        maliyetleriyle hesaplanır. Gerçek emir gerçekleşmesi
        veya kazanç garantisi değildir.`,
    `Fırsat ve Sinyal modları referans fiyatları,
        Gerçekçi Mod Jupiter işlem tekliflerini kullanır.
        Tüm sonuçlar sanaldır. Gerçek emir gerçekleşmesi
        veya kazanç garantisi değildir.`,
    "Simulation explanation"
  );

  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  fs.writeFileSync(
    path.join(BACKUP_DIR, "StrategyDashboard.tsx"),
    original,
    "utf8"
  );

  fs.writeFileSync(FILE, code, "utf8");

  console.log("");
  console.log("==================================");
  console.log("DASHBOARD V1.8.8 UPDATED");
  console.log("==================================");
  console.log("Backup:", BACKUP_DIR);
  console.log("Opportunity mode: PRESERVED");
  console.log("Signal mode: PRESERVED");
  console.log("Realistic mode: ADDED");
  console.log("Legacy dashboard: PRESERVED");
  console.log("Trading engines: UNCHANGED");
  console.log("Real trading: DISABLED");

} catch (error) {
  console.error("UPDATE FAILED:", error.message);
  process.exitCode = 1;
}