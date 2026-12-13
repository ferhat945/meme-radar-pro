import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");
let source = original;

function replace(before, after) {
  if (source.split(before).length !== 2) {
    throw new Error("TARGET_NOT_UNIQUE: " + before);
  }
  source = source.replace(before, after);
}

replace(
  'const VERSION = "3.1.4";',
  'const VERSION = "3.1.5";'
);

replace(
  'after[index] === null &&',
  `(
              after[index] === null ||
              (
                after[index]?.lamports === 0 &&
                after[index]?.executable === false &&
                after[index]?.owner ===
                  "11111111111111111111111111111111" &&
                Array.isArray(after[index]?.data) &&
                after[index].data[0] === "" &&
                after[index].data[1] === "base64"
              )
            ) &&`
);

replace(
  'afterNull: simulation?.accounts?.[index] === null,',
  `afterNull: simulation?.accounts?.[index] === null,
          afterOwner: simulation?.accounts?.[index]?.owner ?? null,
          afterExecutable: simulation?.accounts?.[index]?.executable ?? null,
          afterDataEmpty:
            simulation?.accounts?.[index]?.data?.[0] === "",`
);

const backup = path.join(
  "backups",
  "v371-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original);
fs.writeFileSync(file, source, "utf8");

try {
  execSync("npx tsc --noEmit", {
    stdio: "inherit"
  });

  execSync(
    "npx eslint app/api/real-trading/simulation.ts",
    { stdio: "inherit" }
  );
} catch {
  fs.writeFileSync(file, original);
  throw new Error("VALIDATION_FAILED_BACKUP_RESTORED");
}

console.log("===== V3.7.1 INSTALLED =====");
console.log("ZERO LAMPORT ACCOUNT CHECK: ENABLED");
console.log("EMPTY ACCOUNT DATA CHECK: ENABLED");
console.log("SYSTEM OWNER CHECK: ENABLED");
console.log("EXISTING SECURITY: PRESERVED");
console.log("ADDITIONAL RPC REQUESTS: 0");
console.log("TYPESCRIPT: PASSED");
console.log("ESLINT: PASSED");
console.log("Backup:", backup);
