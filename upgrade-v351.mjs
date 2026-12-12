import fs from "node:fs";
import path from "node:path";

const file = "app/api/real-trading/economics.ts";
const original = fs.readFileSync(file, "utf8");
const source = original.replace(/\r\n/g, "\n");

const target = "    solDeltaLamports:\n      solDelta.toString(),";

if (!source.includes(target)) {
  throw new Error("PATCH_TARGET_NOT_FOUND");
}

const replacement = `    minimumOutAmount:
      input.minimumOutAmount,

    feeLamports:
      input.feeLamports,

    inputAmount:
      input.inAmount,

    solDeltaLamports:
      solDelta.toString(),`;

const backup = path.join(
  "backups",
  "v351-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");

fs.writeFileSync(
  file,
  source.replace(target, replacement),
  "utf8"
);

console.log("V3.5.1 ECONOMIC DIAGNOSTICS INSTALLED");
console.log("Security checks unchanged.");
console.log("Live execution unchanged.");
console.log("Backup:", backup);
