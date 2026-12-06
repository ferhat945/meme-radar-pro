
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SCRIPTS = path.join(ROOT, "scripts");

const pumpFile = path.join(SCRIPTS, "pump-monitor.mjs");
const walletFile = path.join(SCRIPTS, "wallet-monitor.mjs");
const launcherFile = path.join(SCRIPTS, "start-all.mjs");

function replaceOnce(source, search, replacement, label) {
  const index = source.indexOf(search);

  if (index === -1) {
    throw new Error(`Kod bulunamadi: ${label}`);
  }

  if (source.indexOf(search, index + search.length) !== -1) {
    throw new Error(`Birden fazla eslesme: ${label}`);
  }

  return (
    source.slice(0, index) +
    replacement +
    source.slice(index + search.length)
  );
}

function replacePattern(source, pattern, replacement, label) {
  if (!pattern.test(source)) {
    throw new Error(`Kod bulunamadi: ${label}`);
  }

  return source.replace(pattern, replacement);
}

function read(file) {
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

async function main() {
  console.log("====================================");
  console.log("MEME RADAR PRO - UPGRADE V1.7.0");
  console.log("====================================");

  const originalPump = read(pumpFile);
  const originalWallet = read(walletFile);
  const originalLauncher = read(launcherFile);

  if (
    !originalWallet.includes('const VERSION = "0.9.1"') ||
    !originalLauncher.includes('const VERSION = "1.6.0"')
  ) {
    throw new Error("Beklenen kaynak surumleri bulunamadi.");
  }

  let pump = originalPump;
  let wallet = originalWallet;
  let launcher = originalLauncher;

  // =========================================
  // PUMP: REMOVE INDEPENDENT WEBSOCKET
  // =========================================

  pump = replaceOnce(
    pump,
    'import WebSocket from "ws";',
    "",
    "Pump WebSocket import"
  );

  pump = replaceOnce(
    pump,
    "const rpcUrl = process.env.SOLANA_RPC_URL?.trim();",
    `const rpcUrl = (
      process.env.HELIUS_RPC_URL ||
      process.env.SOLANA_RPC_URL ||
      process.env.RPC_URL ||
      (process.env.HELIUS_API_KEY
        ? \`https://mainnet.helius-rpc.com/?api-key=\${process.env.HELIUS_API_KEY}\`
        : "")
    ).trim();`,
    "Pump RPC URL"
  );

  pump = replacePattern(
    pump,
    /const wsUrl = new URL\(rpcUrl\);\s*wsUrl\.protocol = "wss:";/,
    "",
    "Pump WS URL"
  );

  pump = replacePattern(
    pump,
    /let ws = null;\s*let reconnectTimer = null;\s*let heartbeatTimer = null;/,
    `let rpcBlockedUntil = 0;

const ENABLE_ASSET_RPC =
  process.env.RADAR_ENABLE_ASSET_RPC === "true";`,
    "Pump connection state"
  );

  pump = replaceOnce(
    pump,
    "async function rpc(method, params) {",
    `async function rpc(method, params) {
  if (Date.now() < rpcBlockedUntil) {
    throw new Error("RPC_COOLDOWN");
  }`,
    "Pump RPC cooldown"
  );

  pump = replaceOnce(
    pump,
    "if (!response.ok) {",
    `if (response.status === 429) {
    rpcBlockedUntil = Date.now() + 15 * 60 * 1000;

    console.error(
      "RPC 429: 15 dakika bekleme baslatildi."
    );

    throw new Error("HTTP 429");
  }

  if (!response.ok) {`,
    "Pump HTTP 429"
  );

  // =========================================
  // PUMP: REDUCE METADATA REQUESTS
  // =========================================

  pump = replacePattern(
    pump,
    /let asset = null;[\s\S]*?const metadata = asset\?\.content\?\.metadata;/,
    `let asset = null;

  // Metadata is optional and disabled by default.
  // Token discovery must not wait for getAsset.

  const metadata = null;`,
    "Pump metadata"
  );

  pump = replaceOnce(
    pump,
    "saveToken(token);",
    `saveToken(token);

  if (ENABLE_ASSET_RPC) {
    try {
      asset = await rpc("getAsset", { id: mint });

      const info = asset?.content?.metadata;

      const updated = {
        ...token,
        name: info?.name || token.name,
        symbol: info?.symbol || token.symbol,
        metadataUrl:
          asset?.content?.json_uri || token.metadataUrl,
        imageUrl:
          asset?.content?.links?.image || token.imageUrl,
      };

      saveToken(updated);
    } catch (error) {
      console.error(
        "Metadata:",
        safeMessage(error.message)
      );
    }
  }`,
    "Optional metadata"
  );

  // =========================================
  // PUMP: CENTRAL LOG CONSUMER
  // =========================================

  const pumpConnectIndex =
    pump.indexOf("function connect() {");

  if (pumpConnectIndex === -1) {
    throw new Error("Pump connect fonksiyonu bulunamadi.");
  }

  pump = pump.slice(0, pumpConnectIndex) + `
export function consumePumpLogs(value, slot) {
  if (stopping || !value || value.err !== null) {
    return;
  }

  if (!Array.isArray(value.logs)) {
    return;
  }

  if (Date.now() < rpcBlockedUntil) {
    skipped++;
    return;
  }

  const stack = [];
  let isCreate = false;

  for (const log of value.logs) {
    if (typeof log !== "string") continue;

    const invoke = log.match(
      /^Program (\\\\S+) invoke \\\\[(\\\\d+)\\\\]$/
    );

    if (invoke) {
      const depth = Number(invoke[2]);

      if (depth > 0) {
        stack.length = depth - 1;
        stack.push(invoke[1]);
      }

      continue;
    }

    const finished = log.match(
      /^Program (\\\\S+) (success|failed:.*)$/
    );

    if (finished) {
      const index = stack.lastIndexOf(finished[1]);

      if (index >= 0) {
        stack.length = index;
      }

      continue;
    }

    if (
      stack[stack.length - 1] === PUMP_PROGRAM_ID &&
      /^Program log: Instruction: Create(?:V2)?$/.test(log)
    ) {
      isCreate = true;
    }
  }

  if (!isCreate) return;

  const signature = value.signature;

  if (
    typeof signature !== "string" ||
    !Number.isInteger(slot) ||
    seen.has(signature)
  ) {
    return;
  }

  if (queue.length >= 100) {
    skipped++;
    return;
  }

  seen.add(signature);

  if (seen.size > 10000) {
    seen.delete(seen.values().next().value);
  }

  queue.push({
    signature,
    slot,
    detectedAt: Date.now(),
  });

  void processQueue();
}

export function stopPumpConsumer() {
  stopping = true;
  queue.length = 0;
}

console.log("PUMP CONSUMER V1.7.0");
console.log("Independent WebSocket: DISABLED");
console.log(
  "Metadata RPC:",
  ENABLE_ASSET_RPC ? "ENABLED" : "DISABLED"
);
`;

  pump = replaceOnce(
    pump,
    "const item = queue.shift();",
    `if (Date.now() < rpcBlockedUntil) {
        skipped += queue.length;
        queue.length = 0;
        break;
      }

      const item = queue.shift();`,
    "Pump queue cooldown"
  );

  // =========================================
  // WALLET: CENTRAL WEBSOCKET OWNER
  // =========================================

  wallet = replaceOnce(
    wallet,
    'const VERSION = "0.9.1";',
    'const VERSION = "1.7.0";',
    "Wallet version"
  );

  wallet = replaceOnce(
    wallet,
    'import WebSocket from "ws";',
    `import WebSocket from "ws";

import {
  consumePumpLogs,
  stopPumpConsumer,
} from "./pump-monitor.mjs";`,
    "Central Pump import"
  );

  wallet = replaceOnce(
    wallet,
    "const trades = extractTradeEvents(value.logs);",
    `if (mode === "confirmed") {
      consumePumpLogs(value, slot);
    }

    const trades = extractTradeEvents(value.logs);`,
    "Shared notification dispatch"
  );

  wallet = replaceOnce(
    wallet,
    '  connect("processed");\n  connect("confirmed");',
    `  await saveData();

  // One confirmed subscription for both engines.
  connect("confirmed");`,
    "Single subscription"
  );

  wallet = replaceOnce(
    wallet,
    '"Erken tespit: PROCESSED"',
    '"Erken tespit: CONFIRMED ONLY"',
    "Wallet startup label"
  );

  wallet = replaceOnce(
    wallet,
    "let savePromise = null;",
    `let savePromise = null;
let websocketBlockedUntil = 0;`,
    "WebSocket cooldown state"
  );

  wallet = replaceOnce(
    wallet,
    "const delay = channel.reconnectDelay;",
    `const delay = Math.max(
    channel.reconnectDelay,
    websocketBlockedUntil - Date.now()
  );`,
    "Reconnect cooldown"
  );

  wallet = replaceOnce(
    wallet,
    '  ws.on("error", (error) => {',
    `  ws.on("error", (error) => {
    if (/\\\\b429\\\\b/.test(String(error?.message))) {
      websocketBlockedUntil =
        Date.now() + 15 * 60 * 1000;

      console.error(
        "WebSocket 429: 15 dakika bekleniyor."
      );
    }`,
    "WebSocket rate limit"
  );

  wallet = replaceOnce(
    wallet,
    "if (message.error) {",
    `if (message.error) {
        if (
          /429|rate limit|quota|credit/i.test(
            String(message.error.code) + " " +
            String(message.error.message)
          )
        ) {
          websocketBlockedUntil =
            Date.now() + 15 * 60 * 1000;
        }`,
    "Subscription rate limit"
  );

  wallet = replaceOnce(
    wallet,
    "shuttingDown = true;",
    `shuttingDown = true;
  stopPumpConsumer();`,
    "Central shutdown"
  );

  wallet = replaceOnce(
    wallet,
    "version: VERSION,",
    `version: VERSION,
        subscriptionMode: "central_confirmed",
        processedEnabled: false,
        websocketBlockedUntil:
          websocketBlockedUntil > Date.now()
            ? websocketBlockedUntil
            : null,`,
    "Central status fields"
  );

  // =========================================
  // LAUNCHER: REMOVE SEPARATE PUMP PROCESS
  // =========================================

  launcher = replaceOnce(
    launcher,
    'const VERSION = "1.6.0";',
    'const VERSION = "1.7.0";',
    "Launcher version"
  );

  launcher = replacePattern(
    launcher,
    /  \{\s*name: "PUMP",\s*file: "scripts\/pump-monitor\.mjs",\s*args: \[\],\s*color: COLORS\.magenta,\s*requiresRpc: true,\s*\},/,
    "",
    "Remove separate Pump process"
  );

  launcher = replaceOnce(
    launcher,
    'name: "WALLET",',
    'name: "CENTRAL",',
    "Central service name"
  );

  // =========================================
  // BACKUP AND WRITE
  // =========================================

  const updates = [
    [pumpFile, pump],
    [walletFile, wallet],
    [launcherFile, launcher],
  ];

  const backupDir = path.join(
    ROOT,
    "backups",
    "before-v170-" + Date.now()
  );

  fs.mkdirSync(backupDir, { recursive: true });

  for (const [file] of updates) {
    fs.copyFileSync(
      file,
      path.join(backupDir, path.basename(file))
    );
  }

  try {
    for (const [file, content] of updates) {
      fs.writeFileSync(file, content, "utf8");
    }

    const { spawnSync } = await import(
      "node:child_process"
    );

    for (const [file] of updates) {
      const check = spawnSync(
        process.execPath,
        ["--check", file],
        { encoding: "utf8" }
      );

      if (check.status !== 0) {
        throw new Error(
          check.stderr ||
          check.error?.message ||
          `Syntax check failed: ${file}`
        );
      }

      console.log(
        "SYNTAX OK:",
        path.basename(file)
      );
    }
  } catch (error) {
    for (const [file] of updates) {
      fs.copyFileSync(
        path.join(backupDir, path.basename(file)),
        file
      );
    }

    console.error("Eski dosyalar geri yuklendi.");
    throw error;
  }

  console.log("====================================");
  console.log("UPGRADE V1.7.0 SUCCESS");
  console.log("====================================");
  console.log("WebSocket subscriptions: 1");
  console.log("Commitment: confirmed");
  console.log("Separate Pump process: DISABLED");
  console.log("Processed subscription: DISABLED");
  console.log("getAsset: OPTIONAL / DEFAULT OFF");
  console.log("429 cooldown: 15 minutes");
  console.log("Backup:", backupDir);
  console.log("====================================");
}

main().catch((error) => {
  console.error("UPGRADE FAILED:", error.message);
  process.exitCode = 1;
});
