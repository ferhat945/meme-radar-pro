import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();

const FILE = path.join(
  ROOT,
  "scripts",
  "wallet-monitor.mjs"
);

const BACKUP_DIR = path.join(
  ROOT,
  "backups",
  "v193-" + Date.now()
);

const MARKER = "EARLY_TRADE_FEED_V193";

const original = fs.readFileSync(FILE, "utf8");

if (original.includes(MARKER)) {
  console.log("V1.9.3 feed already installed.");
  process.exit(0);
}

const pattern =
  /(\s*if \(archiveDue\) \{\s*try \{)/g;

const matches = [...original.matchAll(pattern)];

if (matches.length !== 1) {
  console.error(
    "Expected insertion point not found uniquely."
  );

  console.error("No files changed.");
  process.exit(1);
}

const addition = `
      // EARLY_TRADE_FEED_V193
      // Independent output for early opportunity engine.
      try {
        const earlyTrades = [];

        for (const event of sorted) {
          const timestamp = Number(event.timestamp);

          if (
            !Number.isFinite(timestamp) ||
            timestamp < now - 60000 ||
            timestamp > now
          ) {
            continue;
          }

          if (
            event.eventQuoteStatus !== "sol" ||
            event.eventLayout !== "extended_quote" ||
            event.commitment !== "confirmed"
          ) {
            continue;
          }

          if (
            event.side !== "buy" &&
            event.side !== "sell"
          ) {
            continue;
          }

          const solAmount =
            Number(event.quoteAmountRaw) / 1e9;

          const realSolReserves =
            Number(event.realQuoteReservesRaw) / 1e9;

          if (
            !Number.isFinite(solAmount) ||
            solAmount <= 0 ||
            !Number.isFinite(realSolReserves) ||
            realSolReserves < 0
          ) {
            continue;
          }

          earlyTrades.push({
            id: event.id,
            mint: event.mint,
            wallet: event.wallet,

            side: event.side,
            timestamp,
            detectedAt: event.detectedAt ?? null,

            slot: event.slot ?? null,
            logIndex: event.logIndex ?? null,

            symbol: event.symbol ?? null,
            name: event.name ?? null,

            solAmount,
            realSolReserves,

            creator:
              event.eventCreator ??
              event.creator ??
              null,

            isCreator:
              event.isCreator === true ||
              (
                Boolean(event.eventCreator) &&
                event.wallet === event.eventCreator
              ),

            isWhale: event.isWhale === true,

            commitment: event.commitment,

            independentlyVerified:
              event.layoutIndependentlyVerified === true
          });
        }

        const earlyFeed = {
          version: "1.9.3",

          updatedAt: now,

          connected:
            channels.confirmed.connected,

          coverage: output.coverage,

          windowMs: 60000,

          heliusRpcRequests: 0,

          eventCount: earlyTrades.length,

          events: earlyTrades
        };

        await writeWalletJson(
          process.cwd() + "/data/early-trades.json",
          earlyFeed
        );

      } catch (earlyFeedError) {
        console.error(
          "EARLY FEED ERROR:",
          safeError(earlyFeedError)
        );
      }

`;

const updated = original.replace(
  pattern,
  (_, matched) => addition + matched
);

fs.mkdirSync(BACKUP_DIR, {
  recursive: true
});

const backup = path.join(
  BACKUP_DIR,
  "wallet-monitor.mjs"
);

fs.writeFileSync(backup, original);

try {
  fs.writeFileSync(FILE, updated);

  execFileSync(
    process.execPath,
    ["--check", FILE],
    { stdio: "inherit" }
  );

  console.log("");
  console.log("==============================");
  console.log("V1.9.3 EARLY FEED INSTALLED");
  console.log("==============================");
  console.log("JavaScript syntax: PASSED");
  console.log("Backup:", backup);
  console.log("Additional Helius RPC: NONE");
  console.log("Other engine files: UNCHANGED");
  console.log("Existing scoring: UNCHANGED");
  console.log("Output: data/early-trades.json");
  console.log("==============================");

} catch (error) {
  fs.writeFileSync(FILE, original);

  console.error("UPDATE FAILED");
  console.error("Original file restored.");
  console.error(error.message);

  process.exitCode = 1;
}