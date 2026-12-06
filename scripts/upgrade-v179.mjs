
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();

const FILE = path.join(
  ROOT,
  "scripts",
  "start-all.mjs"
);

const BACKUP_DIR = path.join(
  ROOT,
  "backups",
  "before-v179-" + Date.now()
);

let code = fs.readFileSync(FILE, "utf8");

function replaceOnce(oldText, newText, label) {
  if (!code.includes(oldText)) {
    throw new Error("Upgrade aborted: " + label);
  }

  code = code.replace(oldText, newText);

  console.log("OK:", label);
}

replaceOnce(
  'const VERSION = "1.7.0";',
  'const VERSION = "1.7.9";',
  "Launcher version"
);

replaceOnce(
  "function validateFiles(services) {",
  `function checkExistingProcesses() {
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
    /(?:start-all|pump-monitor|wallet-monitor|curve-monitor|security-monitor|market-monitor|opportunity-monitor|strategy-monitor|metadata-monitor)\\.mjs/i;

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

function validateFiles(services) {`,
  "Duplicate process protection"
);

replaceOnce(
  "  validateFiles(selected);\n  acquireLock();",
  `  validateFiles(selected);
  acquireLock();
  checkExistingProcesses();`,
  "Startup protection"
);

replaceOnce(
  '  console.log("Trading: SIMULATION ONLY");',
  `  console.log("Trading: SIMULATION ONLY");
  console.log("Independent Pump engine: DISABLED");
  console.log("Metadata engine: DISABLED");
  console.log("Central stream: ENABLED IN FULL MODE");
  console.log("Duplicate protection: ACTIVE ON WINDOWS");
  console.log("Automatic restart: ACTIVE");`,
  "Startup information"
);

const tempFile = FILE + ".upgrade.mjs";

try {
  fs.writeFileSync(tempFile, code, "utf8");

  const check = spawnSync(
    process.execPath,
    ["--check", tempFile],
    {
      encoding: "utf8",
      windowsHide: true
    }
  );

  if (check.error || check.status !== 0) {
    throw new Error(
      check.stderr || "Syntax check failed"
    );
  }

  fs.mkdirSync(BACKUP_DIR, {
    recursive: true
  });

  fs.copyFileSync(
    FILE,
    path.join(BACKUP_DIR, "start-all.mjs")
  );

  fs.renameSync(tempFile, FILE);

  console.log("================================");
  console.log("MEME RADAR PRO V1.7.9");
  console.log("SYNTAX CHECK: OK");
  console.log("UPGRADE SUCCESS");
  console.log("Backup:", BACKUP_DIR);
  console.log("================================");

} finally {
  if (fs.existsSync(tempFile)) {
    fs.unlinkSync(tempFile);
  }
}
