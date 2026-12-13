const rpcUrl = process.env.SOLANA_RPC_URL;
const apiKey = process.env.JUPITER_API_KEY;

if (!rpcUrl || !apiKey) {
  throw new Error("ENV_CONFIGURATION_MISSING");
}

const params = new URLSearchParams({
  inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  outputMint: "So11111111111111111111111111111111111111112",
  amount: "56974",
  taker: "HnVJ79j5kwNcejnm6Ja62JFqg2TrJ9o3TxM5LWY7nTAj"
});

const response = await fetch(
  "https://api.jup.ag/swap/v2/order?" + params,
  {
    headers: {
      "x-api-key": apiKey
    }
  }
);

const order = await response.json();

if (!response.ok || !order.transaction) {
  console.log("JUPITER ORDER FAILED");
  console.log("HTTP:", response.status);
  console.log("Error:", order.errorCode ?? order.error ?? "UNKNOWN");
  process.exit(1);
}

console.log("===== JUPITER ORDER =====");

console.log(JSON.stringify({
  inAmount: order.inAmount,
  outAmount: order.outAmount,
  otherAmountThreshold: order.otherAmountThreshold,
  router: order.router,
  signatureFeeLamports: order.signatureFeeLamports,
  prioritizationFeeLamports: order.prioritizationFeeLamports,
  rentFeeLamports: order.rentFeeLamports
}, null, 2));

const simulationResponse = await fetch(rpcUrl, {
  method: "POST",
  headers: {
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "simulateTransaction",
    params: [
      order.transaction,
      {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: false,
        replaceRecentBlockhash: false,
        innerInstructions: true
      }
    ]
  })
});

const simulation = await simulationResponse.json();
const value = simulation.result?.value;

console.log("");
console.log("===== SIMULATION CAPABILITIES =====");

console.log(JSON.stringify({
  rpcError: simulation.error ?? null,
  slot: simulation.result?.context?.slot,
  simulationError: value?.err,
  availableFields: Object.keys(value ?? {}),
  innerInstructions: value?.innerInstructions ?? null,
  preBalances: value?.preBalances ?? null,
  postBalances: value?.postBalances ?? null,
  preTokenBalances: value?.preTokenBalances ?? null,
  postTokenBalances: value?.postTokenBalances ?? null,
  loadedAddresses: value?.loadedAddresses ?? null,
  fee: value?.fee ?? null,
  unitsConsumed: value?.unitsConsumed ?? null,
  logs: value?.logs ?? null
}, null, 2));

console.log("");
console.log("===== DIAGNOSTIC FINISHED =====");
console.log("Jupiter requests: 1");
console.log("Helius RPC requests: 1");
console.log("Transactions submitted: 0");
console.log("Production files modified: 0");
