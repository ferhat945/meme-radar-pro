import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const file = "app/api/real-trading/order/route.ts";
const original = fs.readFileSync(file, "utf8");

let source = original.replace(/\r\n/g, "\n");

const pattern = /(\btaker:\s*address,)(\s*\}\s*\))/g;
const matches = [...source.matchAll(pattern)];

if (matches.length !== 1) {
  throw new Error(
    "ORDER_PARAMETER_TARGET_NOT_UNIQUE"
  );
}

source = source.replace(
  pattern,
  '$1\n      excludeRouters: "jupiterz",$2'
);

const backup = path.join(
  "backups",
  "v367-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");
fs.writeFileSync(file, source, "utf8");

try {
  execSync("npx tsc --noEmit", {
    stdio: "inherit"
  });

  execSync(
    "npx eslint app/api/real-trading/order/route.ts",
    { stdio: "inherit" }
  );
} catch {
  fs.writeFileSync(file, original, "utf8");
  throw new Error("VALIDATION_FAILED_BACKUP_RESTORED");
}

console.log("===== V3.6.7 INSTALLED =====");
console.log("JUPITERZ ROUTER: EXCLUDED");
console.log("SIGNER SECURITY: PRESERVED");
console.log("TYPESCRIPT: PASSED");
console.log("ESLINT: PASSED");
console.log("Backup:", backup);
