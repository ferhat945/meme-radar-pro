
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();

const TARGET = path.join(
  ROOT,
  "scripts",
  "pump-monitor.mjs"
);

const BACKUP = path.join(
  ROOT,
  "backups",
  `before-v173-${Date.now()}`
);

let source = fs.readFileSync(TARGET, "utf8");

if (source.includes("PUMP_METADATA_DECODER_V173")) {
  console.log("V1.7.3 zaten kurulu.");
  process.exit(0);
}

function replaceOnce(search, replacement) {
  if (!source.includes(search)) {
    throw new Error(
      `Beklenen kod bulunamadi: ${search.slice(0, 100)}`
    );
  }

  source = source.replace(search, replacement);
}

source = 'import crypto from "node:crypto";\n' + source;

const decoder = `
// =========================================
// PUMP_METADATA_DECODER_V173
// =========================================

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const CREATE_DISCRIMINATORS = [
  "create",
  "create_v2"
].map((name) =>
  crypto
    .createHash("sha256")
    .update("global:" + name)
    .digest()
    .subarray(0, 8)
);

function decodeBase58(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 4096
  ) {
    throw new Error("Gecersiz base58 veri");
  }

  let number = 0n;

  for (const char of value) {
    const index = BASE58_ALPHABET.indexOf(char);

    if (index < 0) {
      throw new Error("Gecersiz base58 karakteri");
    }

    number = number * 58n + BigInt(index);
  }

  const bytes = [];

  while (number > 0n) {
    bytes.push(Number(number & 255n));
    number >>= 8n;
  }

  bytes.reverse();

  let leadingZeros = 0;

  while (value[leadingZeros] === "1") {
    leadingZeros++;
  }

  return Buffer.concat([
    Buffer.alloc(leadingZeros),
    Buffer.from(bytes)
  ]);
}

function decodeCreateInstruction(ix) {
  try {
    if (
      ix?.programId !== PUMP_PROGRAM_ID ||
      typeof ix.data !== "string" ||
      !Array.isArray(ix.accounts)
    ) {
      return null;
    }

    const data = decodeBase58(ix.data);

    if (data.length < 20) {
      return null;
    }

    const discriminator = data.subarray(0, 8);

    const matched = CREATE_DISCRIMINATORS.some(
      (item) => item.equals(discriminator)
    );

    if (!matched) {
      return null;
    }

    let offset = 8;

    function readString(maxBytes) {
      if (offset + 4 > data.length) {
        throw new Error("String length eksik");
      }

      const length = data.readUInt32LE(offset);

      offset += 4;

      if (
        length > maxBytes ||
        offset + length > data.length
      ) {
        throw new Error("String siniri gecersiz");
      }

      const result = new TextDecoder(
        "utf-8",
        { fatal: true }
      ).decode(
        data.subarray(offset, offset + length)
      );

      offset += length;

      return result
        .replace(/[\\u0000-\\u001F\\u007F]/g, "")
        .trim();
    }

    const name = readString(128);
    const symbol = readString(64);
    const uri = readString(800);

    const mint = ix.accounts[0];

    if (
      typeof mint !== "string" ||
      decodeBase58(mint).length !== 32
    ) {
      return null;
    }

    return {
      mint,
      name: name || null,
      symbol: symbol || null,
      uri: uri || null,
      source: "pump_create_instruction"
    };

  } catch {
    return null;
  }
}

function findCreationMetadata(instructions) {
  const results = instructions
    .map(decodeCreateInstruction)
    .filter(Boolean);

  const unique = new Map();

  for (const result of results) {
    unique.set(result.mint, result);
  }

  // Birden fazla mint varsa yanlis eslestirme yapma.
  if (unique.size !== 1) {
    return null;
  }

  return unique.values().next().value;
}

`;

replaceOnce(
  "async function analyzeToken(signature, slot, detectedAt) {",
  decoder +
  "\nasync function analyzeToken(signature, slot, detectedAt) {"
);

replaceOnce(
  "const mint = mintInstruction?.parsed?.info?.mint;",
  `const creationMetadata =
    findCreationMetadata(instructions);

  const mint =
    creationMetadata?.mint ??
    mintInstruction?.parsed?.info?.mint;`
);

replaceOnce(
  "const metadata = null;",
  `const metadata = creationMetadata;`
);

replaceOnce(
  'asset?.content?.json_uri ?? "Bulunamadı";',
  'metadata?.uri ?? "Bulunamadı";'
);

replaceOnce(
  "    metadataUrl,\n    imageUrl,",
  `    metadataUrl,
    imageUrl,

    metadataSource:
      creationMetadata?.source ?? "unknown",

    metadataDecodedAt:
      creationMetadata ? Date.now() : null,`
);

// getAsset sadece eksik metadata icin kullanilabilir.
// Varsayilan olarak kapali kalir.

replaceOnce(
  "if (ENABLE_ASSET_RPC) {",
  `if (
    ENABLE_ASSET_RPC &&
    (!creationMetadata?.name ||
     !creationMetadata?.symbol)
  ) {`
);

replaceOnce(
  'console.log("PUMP CONSUMER V1.7.2");',
  'console.log("PUMP CONSUMER V1.7.3");\n' +
  'console.log("On-chain metadata decoder: ACTIVE");'
);

// Once yedek al.

fs.mkdirSync(BACKUP, {
  recursive: true
});

fs.copyFileSync(
  TARGET,
  path.join(BACKUP, "pump-monitor.mjs")
);

const TEMP = path.join(
  ROOT,
  "scripts",
  "pump-monitor-v173-check.mjs"
);

fs.writeFileSync(TEMP, source, "utf8");

const check = spawnSync(
  process.execPath,
  ["--check", TEMP],
  { encoding: "utf8" }
);

if (check.status !== 0) {
  fs.rmSync(TEMP, { force: true });

  console.error(check.stderr);
  console.error("Guncelleme iptal edildi.");

  process.exit(1);
}

fs.renameSync(TEMP, TARGET);

console.log("=================================");
console.log("MEME RADAR PRO - UPGRADE V1.7.3");
console.log("=================================");
console.log("SYNTAX CHECK: OK");
console.log("UPGRADE V1.7.3 SUCCESS");
console.log("=================================");
console.log("Pump Create decoder: ACTIVE");
console.log("Pump CreateV2 decoder: ACTIVE");
console.log("Token name decoder: ACTIVE");
console.log("Token symbol decoder: ACTIVE");
console.log("Metadata URI decoder: ACTIVE");
console.log("Additional RPC requests: NONE");
console.log("Independent WebSocket: DISABLED");
console.log("Backup:", BACKUP);
console.log("=================================");
