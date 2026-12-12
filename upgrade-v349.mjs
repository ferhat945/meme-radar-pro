import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const file = "app/api/real-trading/order/route.ts";
const original = fs.readFileSync(file, "utf8");

const start = original.indexOf("function resolveExpiry(");
const end = original.indexOf("async function fetchJupiterOrder(", start);

if (start < 0 || end < 0) {
  throw new Error("Expiry function not found.");
}

const replacement = `function resolveExpiry(
  observedAt: number,
  expireAt: unknown
): number {
  const localExpiry =
    observedAt + MAX_ORDER_LIFETIME_MS;

  if (expireAt === undefined || expireAt === null) {
    return localExpiry;
  }

  let jupiterExpiry: number;

  if (
    typeof expireAt === "number" ||
    (
      typeof expireAt === "string" &&
      /^\\d{10}$|^\\d{13}$/.test(expireAt)
    )
  ) {
    const value = Number(expireAt);

    if (
      !Number.isSafeInteger(value) ||
      value <= 0
    ) {
      throw new Error("INVALID_ORDER_EXPIRY");
    }

    if (value >= 1000000000 && value < 10000000000) {
      jupiterExpiry = value * 1000;
    } else if (
      value >= 1000000000000 &&
      value < 10000000000000
    ) {
      jupiterExpiry = value;
    } else {
      throw new Error("INVALID_ORDER_EXPIRY");
    }
  } else if (typeof expireAt === "string") {
    jupiterExpiry = Date.parse(expireAt);
  } else {
    throw new Error("INVALID_ORDER_EXPIRY");
  }

  if (!Number.isFinite(jupiterExpiry)) {
    throw new Error("INVALID_ORDER_EXPIRY");
  }

  if (jupiterExpiry <= observedAt) {
    throw new Error("ORDER_EXPIRED");
  }

  return Math.min(localExpiry, jupiterExpiry);
}

`;

const ts = await import("typescript");

const compiled = ts.transpileModule(
  replacement,
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020
    }
  }
).outputText;

const resolve = new Function(
  "MAX_ORDER_LIFETIME_MS",
  compiled + "\nreturn resolveExpiry;"
)(30000);

const now = 1797090000000;
const future = now + 20000;

assert.equal(resolve(now, undefined), now + 30000);
assert.equal(resolve(now, null), now + 30000);
assert.equal(resolve(now, future), future);
assert.equal(resolve(now, future / 1000), future);
assert.equal(resolve(now, String(future)), future);
assert.equal(resolve(now, String(future / 1000)), future);
assert.equal(resolve(now, new Date(future).toISOString()), future);
assert.equal(resolve(now, now + 60000), now + 30000);

assert.throws(() => resolve(now, "invalid"));
assert.throws(() => resolve(now, {}));
assert.throws(() => resolve(now, -1));
assert.throws(() => resolve(now, now - 1000));
assert.throws(() => resolve(now, NaN));
assert.throws(() => resolve(now, Infinity));

console.log("EXPIRY TESTS: 14/14 PASSED");

const backup = path.join(
  "backups",
  "v349-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");

fs.writeFileSync(
  file,
  original.slice(0, start) +
  replacement +
  original.slice(end),
  "utf8"
);

console.log("V3.4.9 EXPIRY FIX INSTALLED");
console.log("Backup:", backup);
console.log("Live execution unchanged.");
