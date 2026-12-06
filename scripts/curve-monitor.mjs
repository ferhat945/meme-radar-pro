
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import dotenv from "dotenv";

import {
  Connection,
  PublicKey,
} from "@solana/web3.js";

// ========================================
// ENV BAGLANTISI
// ========================================

dotenv.config({
  path: ".env.local",
});

// ========================================
// DOSYA YOLLARI
// ========================================

const DATA_DIR = path.join(
  process.cwd(),
  "data"
);

const TOKEN_FILE = path.join(
  DATA_DIR,
  "tokens.json"
);

const CURVE_FILE = path.join(
  DATA_DIR,
  "curves.json"
);

// ========================================
// RPC BAGLANTISI
// ========================================

const RPC_URL =
  process.env.HELIUS_RPC_URL ||
  process.env.SOLANA_RPC_URL ||
  process.env.RPC_URL ||
  (process.env.HELIUS_API_KEY
    ? `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`
    : null);

if (!RPC_URL) {
  console.error(
    ".env.local dosyasinda RPC adresi bulunamadi."
  );

  process.exit(1);
}

const connection = new Connection(
      RPC_URL,
      {
        commitment: "confirmed",
        disableRetryOnRateLimit: true,
      }
    );

// ========================================
// PUMP.FUN PROGRAM ADRESLERI
// ========================================

const PUMP_PROGRAM = new PublicKey(
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"
);

const WSOL =
  "So11111111111111111111111111111111111111112";

const DEFAULT_KEY =
  "11111111111111111111111111111111";

// ========================================
// ACCOUNT DISCRIMINATORS
// ========================================

const CURVE_DISCRIMINATOR = crypto
  .createHash("sha256")
  .update("account:BondingCurve")
  .digest()
  .subarray(0, 8);

const GLOBAL_DISCRIMINATOR = crypto
  .createHash("sha256")
  .update("account:Global")
  .digest()
  .subarray(0, 8);

// ========================================
// MOTOR AYARLARI
// ========================================

const REFRESH_INTERVAL = 30000;

const MAX_TOKENS = 100;

const BATCH_SIZE = 100;

const NEWEST_PRIORITY = 70;

const GLOBAL_REFRESH_INTERVAL =
  10 * 60 * 1000;

let stopping = false;

const RPC_COOLDOWN_MS = 15 * 60 * 1000;

let rpcCooldownUntil = 0;

function isRateLimit(error) {
  const message = String(error?.message ?? error);

  return /429|rate.limit|too many requests|credits exhausted/i
    .test(message);
}

function activateCooldown() {
  rpcCooldownUntil = Math.max(
    rpcCooldownUntil,
    Date.now() + RPC_COOLDOWN_MS
  );

  console.log(
    "RPC LIMIT: 15 dakika bekleme aktif."
  );
}

async function waitForCooldown() {
  while (
    !stopping &&
    Date.now() < rpcCooldownUntil
  ) {
    await sleep(
      Math.min(
        5000,
        rpcCooldownUntil - Date.now()
      )
    );
  }
}


let round = 0;

let cursor = 0;

let curves = {};

let initialRealTokenReserves = null;

let globalAddress = null;

let lastGlobalUpdate = 0;

const curveAddressCache = new Map();

// ========================================
// DATA KLASORU
// ========================================

fs.mkdirSync(DATA_DIR, {
  recursive: true,
});

// ========================================
// YARDIMCI FONKSIYONLAR
// ========================================

const sleep = (ms) =>
  new Promise((resolve) =>
    setTimeout(resolve, ms)
  );

function errorMessage(error) {
  let message =
    error instanceof Error
      ? error.message
      : String(error);

  message = message.replaceAll(
    RPC_URL,
    "[RPC_URL]"
  );

  message = message.replace(
    /([?&]api-key=)[^&\s"'<>]+/gi,
    "$1***"
  );

  if (process.env.HELIUS_API_KEY) {
    message = message.replaceAll(
      process.env.HELIUS_API_KEY,
      "***"
    );
  }

  return message;
}

// ========================================
// PUBLIC KEY BYTE DONUSUMU
// ========================================

function publicKeyToBuffer(publicKey) {
  if (
    typeof publicKey.toBytes ===
    "function"
  ) {
    return Buffer.from(
      publicKey.toBytes()
    );
  }

  if (
    typeof publicKey.toBuffer ===
    "function"
  ) {
    return Buffer.from(
      publicKey.toBuffer()
    );
  }

  throw new Error(
    "PublicKey byte donusumu desteklenmiyor."
  );
}

// ========================================
// PDA ADRESI HESAPLAMA
// ========================================

async function findProgramAddress(seeds) {
  let result;

  if (
    typeof PublicKey.findProgramAddress ===
    "function"
  ) {
    result =
      await PublicKey.findProgramAddress(
        seeds,
        PUMP_PROGRAM
      );
  } else if (
    typeof PublicKey.findProgramAddressSync ===
    "function"
  ) {
    result =
      PublicKey.findProgramAddressSync(
        seeds,
        PUMP_PROGRAM
      );
  } else {
    throw new Error(
      "PDA hesaplama fonksiyonu bulunamadi."
    );
  }

  if (
    !Array.isArray(result) ||
    !result[0]
  ) {
    throw new Error(
      "PDA hesaplama sonucu gecersiz."
    );
  }

  return result;
}

// ========================================
// TOKEN DOSYASINI OKU
// ========================================

function readTokens() {
  try {
    const content = fs.readFileSync(
      TOKEN_FILE,
      "utf8"
    );

    const tokens = JSON.parse(
      content
    );

    return Array.isArray(tokens)
      ? tokens
      : [];
  } catch (error) {
    console.error(
      "TOKEN DOSYASI OKUMA HATASI:",
      errorMessage(error)
    );

    return [];
  }
}

// ========================================
// MEVCUT CURVE VERILERINI OKU
// ========================================

function loadCurves() {
  try {
    const result = JSON.parse(
      fs.readFileSync(
        CURVE_FILE,
        "utf8"
      )
    );

    if (
      result &&
      typeof result === "object" &&
      !Array.isArray(result)
    ) {
      curves = result;
    }
  } catch {
    curves = {};
  }
}

// ========================================
// CURVE DOSYASINI KAYDET
// ========================================

function saveCurves() {
  const tempFile =
    CURVE_FILE + ".tmp";

  fs.writeFileSync(
    tempFile,
    JSON.stringify(
      curves,
      null,
      2
    ),
    "utf8"
  );

  fs.renameSync(
    tempFile,
    CURVE_FILE
  );
}

// ========================================
// GLOBAL PUMP.FUN AYARLARI
// ========================================

async function readGlobal() {
  if (!globalAddress) {
    const [address] =
      await findProgramAddress([
        Buffer.from("global"),
      ]);

    globalAddress = address;
  }

  console.log(
    "Global hesap:",
    globalAddress.toBase58()
  );

  const account =
    await connection.getAccountInfo(
      globalAddress,
      "confirmed"
    );

  if (!account) {
    throw new Error(
      "Pump.fun Global hesabi bulunamadi."
    );
  }

  if (
    !account.owner.equals(
      PUMP_PROGRAM
    )
  ) {
    throw new Error(
      "Global hesap sahibi gecersiz."
    );
  }

  const data = Buffer.from(
    account.data
  );

  if (data.length < 97) {
    throw new Error(
      `Global hesap veri uzunlugu gecersiz: ${data.length}`
    );
  }

  if (
    !data
      .subarray(0, 8)
      .equals(
        GLOBAL_DISCRIMINATOR
      )
  ) {
    throw new Error(
      "Global discriminator uyusmuyor."
    );
  }

  initialRealTokenReserves =
    data.readBigUInt64LE(89);

  if (
    initialRealTokenReserves <= 0n
  ) {
    initialRealTokenReserves =
      null;

    throw new Error(
      "Global baslangic rezervi gecersiz."
    );
  }

  lastGlobalUpdate = Date.now();

  console.log(
    "Baslangic token rezervi:",
    initialRealTokenReserves.toString()
  );

  console.log(
    "Global hesap basariyla okundu."
  );
}

// ========================================
// BONDING CURVE ADRESINI HESAPLA
// WEB3.JS 3.2.1 UYUMLULUGU
// ========================================

async function getCurveAddress(mint) {
  if (
    curveAddressCache.has(mint)
  ) {
    return curveAddressCache.get(
      mint
    );
  }

  const mintKey = new PublicKey(
    mint
  );

  const mintBuffer =
    publicKeyToBuffer(mintKey);

  if (mintBuffer.length !== 32) {
    throw new Error(
      "Mint adresi 32 byte degil."
    );
  }

  const [curveAddress] =
    await findProgramAddress([
      Buffer.from("bonding-curve"),
      mintBuffer,
    ]);

  curveAddressCache.set(
    mint,
    curveAddress
  );

  return curveAddress;
}

// ========================================
// BONDING CURVE VERISINI COZUMLE
// ========================================

function decodeCurve(
  account,
  curveAddress
) {
  if (!account) {
    return {
      curveStatus: "not_found",

      curveAddress:
        curveAddress.toBase58(),

      curveProgress: null,

      curveComplete: null,

      realSolReserves: null,

      virtualSolReserves: null,

      curvePriceSol: null,

      curveMarketCapSol: null,

      curveUpdatedAt:
        Date.now(),
    };
  }

  if (
    !account.owner.equals(
      PUMP_PROGRAM
    )
  ) {
    throw new Error(
      "Gecersiz bonding curve hesap sahibi."
    );
  }

  const data = Buffer.from(
    account.data
  );

  if (data.length < 49) {
    throw new Error(
      `Bonding curve veri uzunlugu gecersiz: ${data.length}`
    );
  }

  if (
    !data
      .subarray(0, 8)
      .equals(
        CURVE_DISCRIMINATOR
      )
  ) {
    throw new Error(
      "Bonding curve discriminator uyusmuyor."
    );
  }

  // ======================================
  // HAM REZERV VERILERI
  // ======================================

  const virtualTokenRaw =
    data.readBigUInt64LE(8);

  const virtualQuoteRaw =
    data.readBigUInt64LE(16);

  const realTokenRaw =
    data.readBigUInt64LE(24);

  const realQuoteRaw =
    data.readBigUInt64LE(32);

  const totalSupplyRaw =
    data.readBigUInt64LE(40);

  const complete =
    data.readUInt8(48) === 1;

  // ======================================
  // CREATOR CUZDANI
  // ======================================

  let creator = null;

  if (data.length >= 81) {
    const creatorKey =
      new PublicKey(
        data.subarray(49, 81)
      ).toBase58();

    if (
      creatorKey !== DEFAULT_KEY
    ) {
      creator = creatorKey;
    }
  }

  // ======================================
  // MAYHEM MODE
  // ======================================

  const isMayhemMode =
    data.length >= 82
      ? data.readUInt8(81) === 1
      : null;

  // ======================================
  // QUOTE MINT
  // ======================================

  let quoteMint = DEFAULT_KEY;

  if (data.length >= 115) {
    quoteMint = new PublicKey(
      data.subarray(83, 115)
    ).toBase58();
  }

  const isSolPair =
    quoteMint === DEFAULT_KEY ||
    quoteMint === WSOL;

  // ======================================
  // TOKEN VE SOL BIRIMLERI
  // ======================================

  const tokenScale = 1_000_000;

  const solScale = 1_000_000_000;

  const virtualTokenReserves =
    Number(virtualTokenRaw) /
    tokenScale;

  const realTokenReserves =
    Number(realTokenRaw) /
    tokenScale;

  const totalSupply =
    Number(totalSupplyRaw) /
    tokenScale;

  const virtualSolReserves =
    isSolPair
      ? Number(virtualQuoteRaw) /
        solScale
      : null;

  const realSolReserves =
    isSolPair
      ? Number(realQuoteRaw) /
        solScale
      : null;

  // ======================================
  // BONDING CURVE ILERLEMESI
  // ======================================

  let progress = null;

  if (complete) {
    progress = 100;
  } else if (
    initialRealTokenReserves !== null &&
    initialRealTokenReserves > 0n &&
    realTokenRaw <=
      initialRealTokenReserves &&
    isMayhemMode === false
  ) {
    progress =
      (
        1 -
        Number(realTokenRaw) /
          Number(
            initialRealTokenReserves
          )
      ) * 100;

    progress = Number(
      Math.max(
        0,
        Math.min(
          100,
          progress
        )
      ).toFixed(2)
    );
  }

  // ======================================
  // TEORIK TOKEN FIYATI
  // ======================================

  const curvePriceSol =
    !complete &&
    isSolPair &&
    virtualSolReserves !== null &&
    virtualTokenReserves > 0
      ? virtualSolReserves /
        virtualTokenReserves
      : null;

  // ======================================
  // SOL CINSINDEN TEORIK FDV
  // ======================================

  const curveMarketCapSol =
    curvePriceSol !== null
      ? curvePriceSol *
        totalSupply
      : null;

  // ======================================
  // SONUC
  // ======================================

  return {
    curveStatus: complete
      ? "completed"
      : "active",

    curveAddress:
      curveAddress.toBase58(),

    curveProgress:
      progress,

    curveProgressEstimated:
      !complete &&
      progress !== null,

    curveComplete:
      complete,

    curveCreator:
      creator,

    curveMayhemMode:
      isMayhemMode,

    curveQuoteMint:
      quoteMint,

    curveIsSolPair:
      isSolPair,

    realSolReserves,

    virtualSolReserves,

    realTokenReserves,

    virtualTokenReserves,

    curveTotalSupply:
      totalSupply,

    curvePriceSol,

    curveMarketCapSol,

    curveRawRealQuote:
      realQuoteRaw.toString(),

    curveRawVirtualQuote:
      virtualQuoteRaw.toString(),

    curveRawRealToken:
      realTokenRaw.toString(),

    curveRawVirtualToken:
      virtualTokenRaw.toString(),

    curveRawTotalSupply:
      totalSupplyRaw.toString(),

    curveAccountDataLength:
      data.length,

    curveUpdatedAt:
      Date.now(),
  };
}

// ========================================
// TAKIP EDILECEK TOKENLARI SEC
// ========================================

async function selectTokens(tokens) {
  const unique = new Map();

  let invalidMints = 0;

  let pdaFailed = 0;

  for (const token of tokens) {
    try {
      const mint = new PublicKey(
        token.mint
      ).toBase58();

      if (!unique.has(mint)) {
        unique.set(mint, {
          ...token,
          mint,
        });
      }
    } catch {
      invalidMints++;
    }
  }

  const sorted = [
    ...unique.values(),
  ].sort(
    (a, b) =>
      (b.detectedAt ?? 0) -
      (a.detectedAt ?? 0)
  );

  // ======================================
  // EN YENI TOKENLAR
  // ======================================


  const now = Date.now();

  let walletData = {};
  let opportunityData = {};

  try {
    walletData = JSON.parse(
      fs.readFileSync(
        path.join(DATA_DIR, "wallets.json"),
        "utf8"
      )
    );
  } catch {}

  try {
    opportunityData = JSON.parse(
      fs.readFileSync(
        path.join(DATA_DIR, "opportunities.json"),
        "utf8"
      )
    );
  } catch {}

  const walletFresh =
    walletData.confirmedConnected === true &&
    Number.isFinite(walletData.updatedAt) &&
    now - walletData.updatedAt <= 20000 &&
    walletData.updatedAt <= now + 1000;

  const opportunityFresh =
    Number.isFinite(opportunityData.updatedAt) &&
    now - opportunityData.updatedAt <= 30000 &&
    opportunityData.updatedAt <= now + 1000;

  const ranked = [];

  for (const token of sorted) {
    const previous = curves[token.mint];

    if (previous?.curveStatus === "completed") {
      continue;
    }

    const detectedAt =
      typeof token.detectedAt === "number"
        ? token.detectedAt
        : Date.parse(token.detectedAt ?? "");

    const age = Number.isFinite(detectedAt)
      ? Math.max(0, now - detectedAt)
      : Infinity;

    const wallet = walletFresh
      ? walletData.tokenStats?.[token.mint]
      : null;

    const opportunity = opportunityFresh
      ? opportunityData.tokenStats?.[token.mint]
      : null;

    const lastTrade = Number(
      wallet?.walletLastTradeAt ?? 0
    );

    const active =
      lastTrade > 0 &&
      lastTrade <= now + 1000 &&
      now - lastTrade <= 120000;

    const momentum = Number(
      opportunity?.momentumScore ?? 0
    );

    const nearCompletion =
      previous?.curveStatus === "active" &&
      Number(previous.curveProgress ?? 0) >= 70;

    let interval = 300000;
    let priority = 0;

    if (age <= 300000) {
      interval = 25000;
      priority += 100;
    } else if (age <= 1800000) {
      interval = 60000;
      priority += 40;
    }

    if (active) {
      interval = Math.min(interval, 25000);
      priority += 80;
    }

    if (momentum >= 15) {
      interval = Math.min(interval, 25000);
      priority += 60;
    }

    if (nearCompletion && active) {
      priority += 40;
    }

    if (!previous) {
      priority += 25;
    }

    const lastUpdate =
      Number(previous?.curveUpdatedAt ?? 0);

    const elapsed = Math.max(
      0,
      now - lastUpdate
    );

    if (previous && elapsed < interval) {
      continue;
    }

    ranked.push({
      token,
      priority,
      lastUpdate,
    });
  }

  ranked.sort(
    (a, b) =>
      b.priority - a.priority ||
      a.lastUpdate - b.lastUpdate
  );

  const urgent = ranked
    .slice(0, NEWEST_PRIORITY);

  const remaining = ranked
    .slice(NEWEST_PRIORITY)
    .sort(
      (a, b) =>
        a.lastUpdate - b.lastUpdate
    );

  const selected = [
    ...urgent,
    ...remaining.slice(
      0,
      MAX_TOKENS - urgent.length
    ),
  ].map((item) => item.token);

  console.log(
    "Guncelleme bekleyen curve:",
    ranked.length
  );

  const result = [];

  for (const token of selected) {
    if (stopping) {
      break;
    }

    try {
      const curveAddress =
        await getCurveAddress(
          token.mint
        );

      result.push({
        ...token,
        curveAddress,
      });
    } catch (error) {
      pdaFailed++;

      console.error(
        "PDA HATASI:",
        token.symbol ||
          token.mint,
        errorMessage(error)
      );
    }
  }

  return {
    tokens: result,

    selectedCount:
      selected.length,

    invalidMints,

    pdaFailed,
  };
}

// ========================================
// ESKI VERILERI TEMIZLE
// ========================================

function cleanupOldData(tokens) {
  const activeMints = new Set(
    tokens.map(
      (token) => token.mint
    )
  );

  for (
    const mint of Object.keys(curves)
  ) {
    if (!activeMints.has(mint)) {
      delete curves[mint];
    }
  }

  for (
    const mint of curveAddressCache.keys()
  ) {
    if (!activeMints.has(mint)) {
      curveAddressCache.delete(
        mint
      );
    }
  }
}

// ========================================
// ANA GUNCELLEME MOTORU
// ========================================

async function updateCurves() {
  const tokens = readTokens();

  if (tokens.length === 0) {
    console.log(
      "Henuz kayitli token yok."
    );

    return;
  }

  cleanupOldData(tokens);

  const selection =
    await selectTokens(tokens);

  const selected =
    selection.tokens;

  round++;

  let active = 0;

  let completed = 0;

  let missing = 0;

  let failed =
    selection.pdaFailed;

  let queried = 0;

  console.log(
    `\nTur ${round} baslatildi.`
  );

  console.log(
    "Secilen token:",
    selection.selectedCount
  );

  console.log(
    "PDA adresi hazir:",
    selected.length
  );

  console.log(
    "PDA hatasi:",
    selection.pdaFailed
  );

  console.log(
    "Gecersiz mint:",
    selection.invalidMints
  );

  if (selected.length === 0) {
    console.log(
      "Bu turda guncellenecek curve bulunamadi."
    );

    console.error(
      "Basarisiz PDA sayisi:",
      selection.pdaFailed
    );

    return;
  }

  // ======================================
  // TOPLU RPC SORGULARI
  // ======================================

  for (
    let i = 0;
    i < selected.length &&
    !stopping;
    i += BATCH_SIZE
  ) {
    const batch = selected.slice(
      i,
      i + BATCH_SIZE
    );

    const addresses = batch.map(
      (token) =>
        token.curveAddress
    );

    try {
      const accounts =
        await connection.getMultipleAccountsInfo(
          addresses,
          "confirmed"
        );

      if (
        !Array.isArray(accounts) ||
        accounts.length !==
          batch.length
      ) {
        throw new Error(
          "RPC hesap sonucu gecersiz."
        );
      }

      queried += batch.length;

      for (
        let index = 0;
        index < batch.length;
        index++
      ) {
        const token = batch[index];

        try {
          const result =
            decodeCurve(
              accounts[index],
              token.curveAddress
            );

          curves[token.mint] =
            result;

          if (
            result.curveStatus ===
            "active"
          ) {
            active++;
          } else if (
            result.curveStatus ===
            "completed"
          ) {
            completed++;
          } else {
            missing++;
          }
        } catch (error) {
          failed++;

          console.error(
            "CURVE COZUMLEME HATASI:",
            token.symbol ||
              token.mint,
            errorMessage(error)
          );
        }
      }
    } catch (error) {
      failed += batch.length;

      console.error(
        "RPC SORGU HATASI:",
        errorMessage(error)
      );


      if (isRateLimit(error)) {
        activateCooldown();
        break;
      }

      await sleep(10000);

    }

    saveCurves();

    if (
      i + BATCH_SIZE <
      selected.length
    ) {
      await sleep(1000);
    }
  }

  // ======================================
  // TERMINAL OZETI
  // ======================================

  console.log(
    "\n================================="
  );

  if (active + completed > 0) {
    console.log(
      "BONDING CURVE VERILERI GUNCELLENDI"
    );
  } else {
    console.log(
      "CURVE GUNCELLEMESI SONUCSUZ"
    );
  }

  console.log(
    "================================="
  );

  console.log(
    "Tur:",
    round
  );

  console.log(
    "Toplam kayitli token:",
    tokens.length
  );

  console.log(
    "Secilen token:",
    selection.selectedCount
  );

  console.log(
    "Sorgulanan token:",
    queried
  );

  console.log(
    "Aktif curve:",
    active
  );

  console.log(
    "Tamamlanan curve:",
    completed
  );

  console.log(
    "Curve bulunamadi:",
    missing
  );

  console.log(
    "PDA hatasi:",
    selection.pdaFailed
  );

  console.log(
    "Basarisiz:",
    failed
  );

  console.log(
    "Kayitli curve verisi:",
    Object.keys(curves).length
  );

  console.log(
    "PDA onbellek:",
    curveAddressCache.size
  );

  console.log(
    "Guncelleme:",
    new Date().toLocaleString(
      "tr-TR"
    )
  );

  console.log(
    "================================="
  );

  // ======================================
  // ORNEK TOKEN VERILERI
  // ======================================

  const examples = selected
    .filter(
      (token) =>
        curves[token.mint]
          ?.curveStatus ===
        "active"
    )
    .slice(0, 10);

  for (const token of examples) {
    const curve =
      curves[token.mint];

    const progress =
      curve.curveProgress == null
        ? "Bilinmiyor"
        : `${curve.curveProgress.toFixed(2)}%`;

    const sol =
      curve.realSolReserves == null
        ? "Bilinmiyor"
        : `${curve.realSolReserves.toFixed(4)} SOL`;

    const price =
      curve.curvePriceSol == null
        ? "Bilinmiyor"
        : `${curve.curvePriceSol.toFixed(12)} SOL`;

    const ageSeconds =
      Math.max(
        0,
        Math.floor(
          (
            Date.now() -
            curve.curveUpdatedAt
          ) / 1000
        )
      );

    console.log(
      `${
        token.symbol ||
        token.name ||
        token.mint
      } | Curve: ${progress} | Rezerv: ${sol} | Fiyat: ${price} | Veri: ${ageSeconds} sn`
    );
  }
}

// ========================================
// MOTORU BASLAT
// ========================================

async function start() {
  console.log(
    "================================="
  );

  console.log(
    "MEME RADAR PRO - CURVE ENGINE"
  );

  console.log(
    "VERSION 1.7.1"
  );

  console.log(
    "WEB3.JS 3.2.1 COMPATIBILITY"
  );

  console.log(
    "SOLANA ON-CHAIN ANALYSIS"
  );

  console.log(
    "================================="
  );

  console.log(
    "RPC istemcisi hazir."
  );

  console.log(
    "PDA async:",
    typeof PublicKey.findProgramAddress
  );

  console.log(
    "PDA sync:",
    typeof PublicKey.findProgramAddressSync
  );

  console.log(
    "PublicKey.toBytes:",
    typeof PublicKey.prototype.toBytes
  );

  console.log(
    "PublicKey.toBuffer:",
    typeof PublicKey.prototype.toBuffer
  );

  console.log(
    "getAccountInfo:",
    typeof connection.getAccountInfo
  );

  console.log(
    "getMultipleAccountsInfo:",
    typeof connection.getMultipleAccountsInfo
  );

  // GEREKLI RPC METOTLARINI KONTROL ET

  if (
    typeof connection.getAccountInfo !==
    "function"
  ) {
    throw new Error(
      "getAccountInfo fonksiyonu desteklenmiyor."
    );
  }

  if (
    typeof connection.getMultipleAccountsInfo !==
    "function"
  ) {
    throw new Error(
      "getMultipleAccountsInfo fonksiyonu desteklenmiyor."
    );
  }

  // BYTE DONUSUMUNU TEST ET

  const testBytes =
    publicKeyToBuffer(
      PUMP_PROGRAM
    );

  if (testBytes.length !== 32) {
    throw new Error(
      "PublicKey byte testi basarisiz."
    );
  }

  console.log(
    "PublicKey byte testi: BASARILI"
  );

  loadCurves();

  console.log(
    "Onceki curve kayitlari:",
    Object.keys(curves).length
  );

  while (!stopping) {
    try {

      await waitForCooldown();

      if (stopping) break;

      const shouldRefreshGlobal =
        initialRealTokenReserves ===
          null ||
        Date.now() -
          lastGlobalUpdate >=
          GLOBAL_REFRESH_INTERVAL;

      if (shouldRefreshGlobal) {
        await readGlobal();
      }

      await updateCurves();
    } catch (error) {
      console.error(
        "CURVE MOTORU HATA:",
        errorMessage(error)
      );

      if (isRateLimit(error)) {
        activateCooldown();
      }
    }

    if (!stopping) {
      console.log(
        "\nSonraki guncelleme 30 saniye sonra."
      );

      await sleep(
        REFRESH_INTERVAL
      );
    }
  }
}

// ========================================
// MOTORU DURDUR
// ========================================

function stopEngine() {
  stopping = true;

  console.log(
    "\nCurve motoru durduruldu."
  );

  process.exit(0);
}

process.on(
  "SIGINT",
  stopEngine
);

process.on(
  "SIGTERM",
  stopEngine
);

// ========================================
// BASLAT
// ========================================

start().catch((error) => {
  console.error(
    "KRITIK HATA:",
    errorMessage(error)
  );

  process.exit(1);
});
