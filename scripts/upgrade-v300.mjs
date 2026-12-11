import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const base = "app/api/real-trading/";

const changes = new Map();

function edit(file, callback) {
  const original = fs.readFileSync(
    path.join(root, file), "utf8"
  );

  changes.set(
    file,
    callback(original.replace(/\r\n/g, "\n"))
  );
}

function replace(source, before, after) {
  if (!source.includes(before)) {
    throw new Error("Beklenen kod bulunamadi: " + before);
  }

  return source.replace(before, after);
}

edit(base + "execution.ts", (s) => {
  s = replace(
    s,
    "export function validateSignedTransaction(",
    `function encodeBase58(bytes: Uint8Array): string {
  const alphabet =
    "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

  let value = BigInt(0);

  for (const byte of bytes) {
    value = value * BigInt(256) + BigInt(byte);
  }

  let result = "";

  while (value > BigInt(0)) {
    result = alphabet[Number(value % BigInt(58))] + result;
    value /= BigInt(58);
  }

  for (const byte of bytes) {
    if (byte !== 0) break;
    result = "1" + result;
  }

  return result;
}

export function validateSignedTransaction(`
  );

  s = replace(
    s,
    "  return true;",
    `  if (signerIndex !== 0 || signerCount !== 1) {
    throw new Error("UNSUPPORTED_SIGNER_LAYOUT");
  }

  return encodeBase58(signature);`
  );

  s = replace(
    s,
    `result.confirmationStatus === "confirmed" ||
      result.confirmationStatus === "finalized"`,
    `result.confirmationStatus === "finalized"`
  );

  s = replace(
    s,
    `  validateSignedTransaction(
    order,
    signedTransaction
  );`,
    `  const expectedSignature = validateSignedTransaction(
    order,
    signedTransaction
  );`
  );

  s = replace(
    s,
    `    if (signature) {`,
    `    if (signature && signature !== expectedSignature) {
      return {
        status: "unknown",
        signature: expectedSignature,
        error: "JUPITER_SIGNATURE_MISMATCH",
        jupiterStatus,
        checkedAt: Date.now(),
      };
    }

    if (signature) {`
  );

  s = s.replaceAll(
    "signature: null,",
    "signature: expectedSignature,"
  );

  return s;
});

edit(base + "order-store.ts", (s) => {
  s = replace(
    s,
    `export async function claimOrder(
  id: string
)`,
    `export async function claimOrder(
  id: string,
  signature: string
)`
  );

  s = replace(
    s,
    `  order.status = "submitting";`,
    `  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) {
    throw new Error("INVALID_SIGNATURE");
  }

  order.signature = signature;
  order.status = "submitting";`
  );

  s = replace(
    s,
    `  await rename(
    temporary,
    destination
  );`,
    `  const handle = await open(temporary, "r+");

  try {
    await handle.sync();
  } finally {
    await handle.close();
  }

  await rename(temporary, destination);`
  );

  return s;
});

edit(base + "execute/route.ts", (s) => {
  s = replace(
    s,
    `    try {
      validateSignedTransaction(`,
    `    let expectedSignature: string;

    try {
      expectedSignature = validateSignedTransaction(`
  );

  s = replace(
    s,
    "await claimOrder(orderId)",
    "await claimOrder(orderId, expectedSignature)"
  );

  return s;
});

edit(base + "safety.ts", (s) => {
  return replace(
    s,
    `  } else if (
    opportunityFresh &&
    opportunity.marketFresh === true`,
    `  } else if (
    curveFresh &&
    curve.curveComplete === true &&
    opportunityFresh &&
    opportunity.marketFresh === true`
  );
});

const backup = path.join(
  root,
  "backups",
  "real-trading-v300-" + Date.now()
);

for (const file of changes.keys()) {
  const target = path.join(backup, file);

  fs.mkdirSync(path.dirname(target), {
    recursive: true,
  });

  fs.copyFileSync(
    path.join(root, file),
    target
  );
}

try {
  for (const [file, content] of changes) {
    fs.writeFileSync(
      path.join(root, file),
      content,
      "utf8"
    );

    console.log("UPDATED:", file);
  }
} catch (error) {
  for (const file of changes.keys()) {
    fs.copyFileSync(
      path.join(backup, file),
      path.join(root, file)
    );
  }

  throw error;
}

console.log("BACKUP:", backup);
console.log("EXECUTION SAFETY PATCH INSTALLED");
console.log("LIVE TRADING REMAINS DISABLED");