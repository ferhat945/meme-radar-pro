
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

// ==========================================
// MEME RADAR PRO
// SYSTEM LAUNCHER V2.0.0
// ==========================================

const VERSION = "2.0.0";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

const DATA_DIR = path.join(ROOT, "data");

const LOCK_FILE = path.join(
  DATA_DIR,
  "launcher.lock"
);

const IS_WINDOWS = process.platform === "win32";

const OFFLINE = process.argv.includes("--offline");

const MAX_RESTARTS = 5;
const RESTART_DELAY = 10000;
const START_DELAY = 2000;

const COLORS = {
  reset: "\x1b[0m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  magenta: "\x1b[35m",
  blue: "\x1b[34m",
  gray: "\x1b[90m",
  white: "\x1b[37m",
};

const SERVICES = [
  {
    name: "WEB",
    file: "node_modules/next/dist/bin/next",
    args: ["dev", "--hostname", "127.0.0.1", "--port", "3000"],
    color: COLORS.cyan,
    requiresRpc: false,
  },

  {
    name: "MARKET",
    file: "scripts/market-monitor.mjs",
    args: [],
    color: COLORS.green,
    requiresRpc: false,
  },
  {
    name: "CURVE",
    file: "scripts/curve-monitor.mjs",
    args: [],
    color: COLORS.blue,
    requiresRpc: true,
  },
  {
    name: "SECURITY",
    file: "scripts/security-monitor.mjs",
    args: [],
    color: COLORS.yellow,
    requiresRpc: true,
  },
  {
    name: "CENTRAL",
    file: "scripts/wallet-monitor.mjs",
    args: [],
    color: COLORS.magenta,
    requiresRpc: true,
  },
  {
    name: "OPPORTUNITY",
    file: "scripts/opportunity-monitor.mjs",
    args: [],
    color: COLORS.cyan,
    requiresRpc: false,
  },
  {
    name: "STRATEGY-OPPORTUNITY",
    file: "scripts/strategy-opportunity-monitor.mjs",
    args: [],
    color: COLORS.green,
    requiresRpc: false,
    requiresLiveData: true,
  },
  {
    name: "STRATEGY-SIGNAL",
    file: "scripts/strategy-signal-monitor.mjs",
    args: [],
    color: COLORS.magenta,
    requiresRpc: false,
    requiresLiveData: true,
  },
  { name: "STRATEGY-REALISTIC", file: "scripts/strategy-realistic-monitor.mjs", args: [], color: COLORS.green, requiresRpc: false, requiresLiveData: true },

  {
    name: "EARLY-OPPORTUNITY",
    file: "scripts/early-opportunity-monitor.mjs",
    args: [],
    color: COLORS.cyan,
    requiresRpc: false,
    requiresLiveData: true,
  },
];

const children = new Map();
const restartTimers = new Map();
const restartCounts = new Map();

let stopping = false;
let lockOwned = false;

function sleep(ms) {
  return new Promise((resolve) =>
    setTimeout(resolve, ms)
  );
}

function timestamp() {
  return new Date().toLocaleTimeString("tr-TR");
}

function log(name, message, color = COLORS.white) {
  console.log(
    `${COLORS.gray}[${timestamp()}]${COLORS.reset} ` +
      `${color}[${name}]${COLORS.reset} ${message}`
  );
}

function sanitize(message) {
  return String(message)
    .replace(
      /([?&](?:api-key|api_key|apikey)=)[^&\s]+/gi,
      "$1[HIDDEN]"
    )
    .replace(
      /Bearer\s+[^\s]+/gi,
      "Bearer [HIDDEN]"
    );
}

function processExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function acquireLock() {
  fs.mkdirSync(DATA_DIR, {
    recursive: true,
  });

  if (fs.existsSync(LOCK_FILE)) {
    let previous;

    try {
      previous = JSON.parse(
        fs.readFileSync(LOCK_FILE, "utf8")
      );
    } catch {
      throw new Error(
        "Launcher lock dosyasi okunamadi. " +
          "Eski motorlari kontrol edin."
      );
    }

    if (processExists(previous.pid)) {
      throw new Error(
        `Sistem zaten calisiyor. PID: ${previous.pid}`
      );
    }

    const remaining = Array.isArray(previous.children)
      ? previous.children.filter(processExists)
      : [];

    if (remaining.length > 0) {
      throw new Error(
        "Onceki oturumdan kalan motorlar var: " +
          remaining.join(", ")
      );
    }

    fs.unlinkSync(LOCK_FILE);
  }

  fs.writeFileSync(
    LOCK_FILE,
    JSON.stringify({
      pid: process.pid,
      startedAt: Date.now(),
      children: [],
    }),
    {
      encoding: "utf8",
      flag: "wx",
    }
  );

  lockOwned = true;
}

function updateLock() {
  if (!lockOwned) return;

  try {
    fs.writeFileSync(
      LOCK_FILE,
      JSON.stringify({
        pid: process.pid,
        updatedAt: Date.now(),
        children: [...children.values()]
          .map((child) => child.pid)
          .filter(Number.isInteger),
      }),
      "utf8"
    );
  } catch {
    log(
      "SYSTEM",
      "Lock dosyasi guncellenemedi.",
      COLORS.yellow
    );
  }
}

function releaseLock() {
  if (!lockOwned) return;

  try {
    const current = JSON.parse(
      fs.readFileSync(LOCK_FILE, "utf8")
    );

    if (current.pid === process.pid) {
      fs.unlinkSync(LOCK_FILE);
    }
  } catch {
    // Lock zaten silinmis olabilir.
  }

  lockOwned = false;
}

function checkExistingProcesses() {
  if (!IS_WINDOWS) return;

  const command = [
    "Get-CimInstance Win32_Process",
    "Where-Object { $_.Name -eq 'node.exe' }",
    "Select-Object ProcessId,CommandLine",
    "ConvertTo-Json -Compress"
  ].join(" | ");

  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", command],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000
    }
  );

  if (result.error || result.status !== 0) {
    throw new Error(
      "Process kontrolu basarisiz. " +
      "Motorlari manuel kontrol edin."
    );
  }

  const output = result.stdout.trim();

  if (!output) return;

  const parsed = JSON.parse(output);

  const processes = Array.isArray(parsed)
    ? parsed
    : [parsed];

  const pattern =
    /(?:start-all|pump-monitor|wallet-monitor|curve-monitor|security-monitor|market-monitor|opportunity-monitor|strategy-monitor|strategy-opportunity-monitor|strategy-signal-monitor|strategy-realistic-monitor|strategy-comparison|metadata-monitor|early-opportunity-monitor)\.mjs/i;

  const existing = processes.filter((item) => {
    if (Number(item.ProcessId) === process.pid) {
      return false;
    }

    return pattern.test(
      String(item.CommandLine || "")
    );
  });

  if (existing.length > 0) {
    throw new Error(
      "Calisan motorlar bulundu. Once kapatin. PID: " +
      existing.map((item) => item.ProcessId).join(", ")
    );
  }

  log(
    "SYSTEM",
    "Duplicate process check: OK",
    COLORS.green
  );
}

function validateFiles(services) {
  for (const service of services) {
    const file = path.join(ROOT, service.file);

    if (!fs.existsSync(file)) {
      throw new Error(
        `Dosya bulunamadi: ${service.file}`
      );
    }
  }
}

function attachOutput(stream, service, isError) {
  if (!stream) return;

  const reader = readline.createInterface({
    input: stream,
    crlfDelay: Infinity,
    terminal: false,
  });

  reader.on("line", (line) => {
    if (!line.trim()) return;

    log(
      service.name,
      sanitize(line),
      isError ? COLORS.red : service.color
    );
  });
}

function scheduleRestart(service) {
  if (stopping) return;

  if (restartTimers.has(service.name)) {
    return;
  }

  const count =
    (restartCounts.get(service.name) ?? 0) + 1;

  restartCounts.set(service.name, count);

  if (count > MAX_RESTARTS) {
    log(
      service.name,
      "Yeniden baslatma limiti doldu. Motor durduruldu.",
      COLORS.red
    );

    return;
  }

  log(
    service.name,
    `${RESTART_DELAY / 1000} saniye sonra yeniden baslatilacak. ` +
      `Deneme: ${count}/${MAX_RESTARTS}`,
    COLORS.yellow
  );

  const timer = setTimeout(() => {
    restartTimers.delete(service.name);

    if (!stopping) {
      startService(service);
    }
  }, RESTART_DELAY);

  restartTimers.set(service.name, timer);
}

function startService(service) {
  if (stopping || children.has(service.name)) {
    return;
  }

  const file = path.join(ROOT, service.file);

  log(
    service.name,
    "Baslatiliyor...",
    service.color
  );

  let child;

  try {
    child = spawn(
      process.execPath,
      [file, ...service.args],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          FORCE_COLOR: "0",
        },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        detached: !IS_WINDOWS,
      }
    );
  } catch (error) {
    log(
      service.name,
      sanitize(error.message),
      COLORS.red
    );

    scheduleRestart(service);
    return;
  }

  children.set(service.name, child);
  updateLock();

  attachOutput(child.stdout, service, false);
  attachOutput(child.stderr, service, true);

  child.once("spawn", () => {
    log(
      service.name,
      `Process baslatildi. PID: ${child.pid}`,
      COLORS.green
    );
  });

  child.once("error", (error) => {
    log(
      service.name,
      sanitize(error.message),
      COLORS.red
    );
  });

  child.once("close", (code, signal) => {
    if (children.get(service.name) === child) {
      children.delete(service.name);
    }

    updateLock();

    log(
      service.name,
      `Kapandi. Code: ${code}, Signal: ${signal ?? "-"}`,
      stopping ? COLORS.gray : COLORS.yellow
    );

    if (!stopping) {
      scheduleRestart(service);
    }
  });
}

function stopChild(child, force = false) {
  if (!child.pid) return;

  try {
    if (IS_WINDOWS) {
      if (force) {
        spawnSync(
          "taskkill.exe",
          ["/PID", String(child.pid), "/T", "/F"],
          {
            stdio: "ignore",
            windowsHide: true,
            timeout: 5000,
          }
        );
      } else {
        spawnSync(
          "taskkill.exe",
          ["/PID", String(child.pid), "/T"],
          {
            stdio: "ignore",
            windowsHide: true,
            timeout: 5000,
          }
        );
      }
    } else {
      process.kill(
        -child.pid,
        force ? "SIGKILL" : "SIGTERM"
      );
    }
  } catch {
    // Process daha once kapanmis olabilir.
  }
}

async function shutdown(reason) {
  if (stopping) return;

  stopping = true;

  log(
    "SYSTEM",
    `Sistem kapatiliyor: ${reason}`,
    COLORS.yellow
  );

  for (const timer of restartTimers.values()) {
    clearTimeout(timer);
  }

  restartTimers.clear();

  for (const child of children.values()) {
    stopChild(child);
  }

  const deadline = Date.now() + 10000;

  while (
    children.size > 0 &&
    Date.now() < deadline
  ) {
    await sleep(250);
  }

  for (const child of children.values()) {
    stopChild(child, true);
  }

  await sleep(1000);

  if (children.size === 0) {
    releaseLock();

    log(
      "SYSTEM",
      "Butun takip edilen processler kapatildi.",
      COLORS.green
    );

    process.exit(0);
  }

  updateLock();

  log(
    "SYSTEM",
    "Bazi processler kapanmadi. Lock korundu.",
    COLORS.red
  );

  process.exit(1);
}

process.on("SIGINT", () => {
  void shutdown("CTRL+C");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

async function main() {
  console.clear();

  console.log(`
==================================================
              MEME RADAR PRO
          SYSTEM LAUNCHER V${VERSION}
==================================================
`);

  console.log(
    `Mode: ${OFFLINE ? "RPC DISABLED" : "FULL SYSTEM"}`
  );

  console.log("Trading: SIMULATION ONLY");
  console.log("Opportunity strategy: ENABLED IN FULL MODE");
  console.log("Signal strategy: ENABLED IN FULL MODE");
  console.log("Legacy strategy: ARCHIVED");
  console.log("Additional strategy RPC: ZERO");
  console.log("Independent Pump engine: DISABLED");
  console.log("Metadata engine: DISABLED");
  console.log("Central stream: ENABLED IN FULL MODE");
  console.log("Early opportunity engine: ENABLED IN FULL MODE");
  console.log("Early opportunity pricing: JUPITER");
  console.log("Early opportunity additional Helius RPC: ZERO");
  console.log("Duplicate protection: ACTIVE ON WINDOWS");
  console.log("Automatic restart: ACTIVE");
  console.log("Real transactions: DISABLED");
  console.log("Web: http://127.0.0.1:3000");
  console.log("Stop: CTRL+C");
  console.log("==================================================");

  const selected = SERVICES.filter(
    (service) =>
      !OFFLINE || (!service.requiresRpc && !service.requiresLiveData)
  );

  validateFiles(selected);
  acquireLock();
  checkExistingProcesses();

  log(
    "SYSTEM",
    `${selected.length} motor baslatilacak.`,
    COLORS.cyan
  );

  if (OFFLINE) {
    log(
      "SYSTEM",
      "Helius RPC motorlari devre disi.",
      COLORS.yellow
    );
  }

  for (const service of selected) {
    if (stopping) break;

    startService(service);

    await sleep(START_DELAY);
  }

  if (!stopping) {
    log(
      "SYSTEM",
      "Baslatma komutlari tamamlandi.",
      COLORS.green
    );

    log(
      "SYSTEM",
      "Web adresi: http://127.0.0.1:3000",
      COLORS.cyan
    );

    log(
      "SYSTEM",
      "Motorlarin gercek baglanti durumlarini loglardan kontrol edin.",
      COLORS.gray
    );
  }
}

main().catch((error) => {
  log(
    "SYSTEM",
    sanitize(error.message),
    COLORS.red
  );

  if (children.size > 0) {
    void shutdown("STARTUP ERROR");
  } else {
    releaseLock();
    process.exit(1);
  }
});
