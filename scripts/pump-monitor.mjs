import crypto from "node:crypto";


import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

dotenv.config({ path: ".env.local" });

// =========================================
// MEME RADAR PRO V0.4
// =========================================

const rpcUrl = (
      process.env.HELIUS_RPC_URL ||
      process.env.SOLANA_RPC_URL ||
      process.env.RPC_URL ||
      (process.env.HELIUS_API_KEY
        ? `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`
        : "")
    ).trim();

if (!rpcUrl) {
  console.error("RPC adresi bulunamadı.");
  process.exit(1);
}



const PUMP_PROGRAM_ID =
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

// =========================================
// VERİ KAYIT SİSTEMİ
// =========================================

const dataDir = path.join(process.cwd(), "data");
const dataFile = path.join(dataDir, "tokens.json");

fs.mkdirSync(dataDir, { recursive: true });

let tokens = [];

if (fs.existsSync(dataFile)) {
  try {
    const saved = JSON.parse(
      fs.readFileSync(dataFile, "utf8")
    );

    if (Array.isArray(saved)) {
      tokens = saved.slice(0, 500);
    }

    console.log(
      "Önceki kayıtlar yüklendi:",
      tokens.length
    );
  } catch {
    console.log("Önceki kayıtlar okunamadı.");
  }
}

function saveToken(token) {
  const existing = tokens.findIndex(
    (item) => item.mint === token.mint
  );

  if (existing !== -1) {
    tokens.splice(existing, 1);
  }

  tokens.unshift(token);

  if (tokens.length > 500) {
    tokens.length = 500;
  }

  const tempFile = dataFile + ".tmp";

  fs.writeFileSync(
    tempFile,
    JSON.stringify(tokens, null, 2),
    "utf8"
  );

  fs.renameSync(tempFile, dataFile);
}

// =========================================
// SİSTEM DEĞİŞKENLERİ
// =========================================

const seen = new Set();
const queue = [];

let total = 0;
let failed = 0;
let skipped = 0;

let processing = false;
let stopping = false;

let rpcBlockedUntil = 0;

const ENABLE_ASSET_RPC =
  process.env.RADAR_ENABLE_ASSET_RPC === "true";

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

// =========================================
// API ANAHTARI GÜVENLİĞİ
// =========================================

function safeMessage(message) {
  let text = String(message ?? "Bilinmeyen hata");

  const apiKey = new URL(rpcUrl)
    .searchParams.get("api-key");

  if (apiKey) {
    text = text.split(apiKey).join("[GIZLENDI]");
  }

  return text
    .replace(
      /https?:\/\/[^\s"'<>]+/gi,
      "[URL GIZLENDI]"
    )
    .replace(
      /api-key=[^\s&"']+/gi,
      "api-key=[GIZLENDI]"
    );
}

// =========================================
// HELIUS RPC İSTEKLERİ
// =========================================

async function rpc(method, params) {
  if (Date.now() < rpcBlockedUntil) {
    throw new Error("RPC_COOLDOWN");
  }
  const response = await fetch(rpcUrl, {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),

    signal: AbortSignal.timeout(15000),
  });

  if (response.status === 429) {
    rpcBlockedUntil = Date.now() + 15 * 60 * 1000;

    console.error(
      "RPC 429: 15 dakika bekleme baslatildi."
    );

    throw new Error("HTTP 429");
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();

  if (data.error) {
    console.error("\n--- RPC HATA DETAYI ---");
    console.error("RPC METODU:", method);
    console.error("RPC HATA KODU:", data.error.code);

    console.error(
      "RPC HATA MESAJI:",
      safeMessage(data.error.message)
    );

    console.error("-----------------------");

    const error = new Error(
      `RPC hata kodu: ${data.error.code}`
    );

    error.code = data.error.code;

    throw error;
  }

  return data.result;
}

// =========================================
// TOKEN ANALİZ MOTORU
// =========================================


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
        .replace(/[\u0000-\u001F\u007F]/g, "")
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


async function analyzeToken(signature, slot, detectedAt) {
  let tx = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    tx = await rpc("getTransaction", [
      signature,
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
        maxSupportedTransactionVersion: 1,
      },
    ]);

    if (tx) break;

    await sleep(1000);
  }

  if (!tx || tx.meta?.err) {
    skipped++;

    console.log("İşlem doğrulanamadı.");

    return;
  }

  // Ana işlem talimatları

  const outer =
    tx.transaction?.message?.instructions ?? [];

  // İç işlem talimatları

  const inner =
    tx.meta?.innerInstructions?.flatMap(
      (group) => group.instructions ?? []
    ) ?? [];

  const instructions = [...outer, ...inner];

  // Token mint adresini bul

  const mintInstruction = instructions.find(
    (ix) =>
      ["spl-token", "spl-token-2022"].includes(ix.program) &&
      ["initializeMint", "initializeMint2"].includes(
        ix.parsed?.type
      )
  );

  const creationMetadata =
    findCreationMetadata(instructions);

  const mint =
    creationMetadata?.mint ??
    mintInstruction?.parsed?.info?.mint;

  if (!mint) {
    skipped++;

    console.log("Token adresi doğrulanamadı.");

    return;
  }

  // İşlem imzalayan cüzdanlar

  const accounts =
    tx.transaction?.message?.accountKeys ?? [];

  const signers = accounts
    .filter((account) => account.signer)
    .map((account) => account.pubkey);

  // =========================================
  // TOKEN METADATA BİLGİLERİ
  // =========================================

  let asset = null;

  // Metadata is optional and disabled by default.
  // Token discovery must not wait for getAsset.

  const metadata = creationMetadata;

  const tokenName =
    metadata?.name ?? "Bekleniyor";

  const tokenSymbol =
    metadata?.symbol ?? "Bekleniyor";

  const metadataUrl =
    metadata?.uri ?? "Bulunamadı";

  const imageUrl =
    asset?.content?.links?.image ?? "Bulunamadı";

  const createdAt = tx.blockTime
    ? tx.blockTime * 1000
    : null;

  // =========================================
  // TOKEN VERİSİNİ HAZIRLA
  // =========================================

  const token = {
    mint,
    name: tokenName,
    symbol: tokenSymbol,

    platform: "Pump.fun",

    signature,
    slot,
    signers,

    metadataUrl,
    imageUrl,

    metadataSource:
      creationMetadata?.source ?? "unknown",

    metadataDecodedAt:
      creationMetadata ? Date.now() : null,

    createdAt,
    detectedAt,

    price: null,
    marketCap: null,
    liquidity: null,
    volume: null,

    riskScore: null,

    solscanUrl:
      `https://solscan.io/token/${mint}`,

    dexScreenerUrl:
      `https://dexscreener.com/solana/${mint}`,

    pumpUrl:
      `https://pump.fun/coin/${mint}`,

    jupiterUrl:
      `https://jup.ag/swap/SOL-${mint}`,
  };

  // Tokenı JSON dosyasına kaydet

  saveToken(token);

  if (
    ENABLE_ASSET_RPC &&
    (!creationMetadata?.name ||
     !creationMetadata?.symbol)
  ) {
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
  }

  total++;

  // =========================================
  // TERMİNAL ÇIKTISI
  // =========================================

  console.log("\n=================================");
  console.log("YENİ TOKEN TESPİT EDİLDİ");
  console.log("=================================");

  console.log("Toplam başarılı:", total);
  console.log("Başarısız analiz:", failed);
  console.log("Atlanan işlem:", skipped);
  console.log("Bekleyen analiz:", queue.length);
  console.log("Kayıtlı token:", tokens.length);

  console.log("---------------------------------");

  console.log("Platform:", token.platform);
  console.log("Token adı:", token.name);
  console.log("Sembol:", token.symbol);
  console.log("CA:", token.mint);

  console.log(
    "İşlem imzalayanlar:",
    token.signers.join(", ")
  );

  console.log("Slot:", token.slot);

  console.log(
    "Oluşturulma zamanı:",
    token.createdAt
      ? new Date(token.createdAt).toLocaleString("tr-TR")
      : "Bilinmiyor"
  );

  console.log(
    "Tespit zamanı:",
    new Date(token.detectedAt).toLocaleString("tr-TR")
  );

  console.log("Metadata:", token.metadataUrl);
  console.log("Logo:", token.imageUrl);

  console.log("---------------------------------");

  console.log("Solscan:", token.solscanUrl);
  console.log("DEX Screener:", token.dexScreenerUrl);
  console.log("Pump.fun:", token.pumpUrl);
  console.log("Jupiter:", token.jupiterUrl);

  console.log("---------------------------------");

  console.log("TOKEN JSON DOSYASINA KAYDEDİLDİ");

  console.log("=================================");
}

// =========================================
// API İSTEK KUYRUĞU
// =========================================

async function processQueue() {
  if (processing || stopping) return;

  processing = true;

  try {
    while (queue.length > 0 && !stopping) {
      if (Date.now() < rpcBlockedUntil) {
        skipped += queue.length;
        queue.length = 0;
        break;
      }

      const item = queue.shift();

      try {
        await analyzeToken(
          item.signature,
          item.slot,
          item.detectedAt
        );
      } catch (error) {
        failed++;

        console.error(
          "Analiz başarısız:",
          safeMessage(error.message)
        );

        console.log(
          "Başarısız işlem:",
          item.signature
        );

        if (error.message === "HTTP 429") {
          console.log(
            "API limiti. 10 saniye bekleniyor."
          );

          await sleep(10000);
        }
      }

      await sleep(1000);
    }
  } finally {
    processing = false;
  }
}

// =========================================
// WEBSOCKET BAĞLANTISI
// =========================================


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
      /^Program (\S+) invoke \[(\d+)\]$/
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
      /^Program (\S+) (success|failed:.*)$/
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

console.log("PUMP CONSUMER V1.7.3");
console.log("On-chain metadata decoder: ACTIVE");
console.log("Independent WebSocket: DISABLED");
console.log(
  "Metadata RPC:",
  ENABLE_ASSET_RPC ? "ENABLED" : "DISABLED"
);
