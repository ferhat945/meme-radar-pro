import fs from "node:fs";
import path from "node:path";

const file =
  "app/api/real-trading/execute/route.ts";

const original = fs.readFileSync(file, "utf8");

let source = original.replace(/\r\n/g, "\n");

function replaceRequired(before, after) {
  if (!source.includes(before)) {
    throw new Error("PATCH_TARGET_NOT_FOUND: " + before);
  }

  source = source.replace(before, after);
}

replaceRequired(
  'const VERSION = "2.3.1";',
  'const VERSION = "2.3.2";'
);

replaceRequired(
  '    const body = await request.clone().json();',
  `    if (
      !EXECUTION_READY ||
      process.env.REAL_TRADING_ENABLED !== "true"
    ) {
      return Response.json({
        success: false,
        error: "REAL_TRADING_DISABLED",
        executionEnabled: false,
        realTradeExecuted: false,
        version: VERSION,
      }, {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const body = await request.clone().json();`
);

replaceRequired(
  '    if (Date.now() >= order.expiresAt) {',
  `    if (order.side === "sell") {
      return respond({
        success: false,
        error: "LIVE_SELL_ECONOMICS_NOT_VERIFIED",
        executionEnabled: false,
        realTradeExecuted: false,
        retryAllowed: false,
        version: VERSION,
      }, 403);
    }

    if (Date.now() >= order.expiresAt) {`
);

const backup = path.join(
  "backups",
  "v354-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

console.log("");
console.log("====================================");
console.log("MEME RADAR PRO V3.5.4");
console.log("EARLY EXECUTION GATE: ACTIVE");
console.log("UNVERIFIED LIVE SELL: BLOCKED");
console.log("SIGNATURE TESTS: UNCHANGED");
console.log("LIVE EXECUTION: DISABLED");
console.log("====================================");
console.log("Backup:", backup);
