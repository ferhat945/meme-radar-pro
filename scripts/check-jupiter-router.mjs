import { VersionedTransaction } from "@solana/web3.js";

const wallet = "HnVJ79j5kwNcejnm6Ja62JFqg2TrJ9o3TxM5LWY7nTAj";

const params = new URLSearchParams({
  inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  outputMint: "So11111111111111111111111111111111111111112",
  amount: "56974",
  taker: wallet,
  excludeRouters: "jupiterz"
});

const apiKey = process.env.JUPITER_API_KEY;

if (!apiKey) {
  throw new Error("JUPITER_API_KEY_MISSING");
}

const response = await fetch(
  "https://api.jup.ag/swap/v2/order?" + params,
  {
    headers: {
      "x-api-key": apiKey
    },
    signal: AbortSignal.timeout(15000)
  }
);

const order = await response.json();

console.log("===== JUPITER ROUTER CHECK =====");
console.log("HTTP:", response.status);
console.log("Router:", order.router ?? null);
console.log("Gasless:", order.gasless ?? null);
console.log("Error:", order.errorCode ?? order.error ?? null);

if (!response.ok || !order.transaction) {
  console.log("TRANSACTION NOT AVAILABLE");
  process.exit(1);
}

const tx = VersionedTransaction.deserialize(
  Buffer.from(order.transaction, "base64")
);

const signerCount =
  tx.message.header.numRequiredSignatures;

const feePayer =
  tx.message.staticAccountKeys[0].toString();

console.log("Signer count:", signerCount);
console.log("Wallet pays fee:", feePayer === wallet);

console.log(
  "Compatible:",
  signerCount === 1 && feePayer === wallet
);

console.log("Jupiter requests: 1");
console.log("Helius requests: 0");
console.log("Transactions submitted: 0");
