import fs from "node:fs";

const file = "app/api/real-trading/simulation.ts";
const original = fs.readFileSync(file, "utf8");

const target = '`RPC_${method.toUpperCase()}_FAILED`';

if (original.split(target).length !== 2) {
  throw new Error("TARGET_NOT_UNIQUE");
}

const updated = original.replace(
  target,
  '`RPC_${method.toUpperCase()}_FAILED_HTTP_${response.status}_CODE_${typeof data.error?.code === "number" ? data.error.code : "UNKNOWN"}`'
);

fs.writeFileSync(
  file + ".rpc-debug.bak",
  original,
  "utf8"
);

fs.writeFileSync(file, updated, "utf8");

console.log("RPC ERROR DIAGNOSTICS ENABLED");
