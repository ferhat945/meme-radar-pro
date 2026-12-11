
import { VersionedTransaction } from "@solana/web3.js";
import { createPublicKey, verify } from "node:crypto";

const EXECUTE_URL =
  "https://api.jup.ag/swap/v2/execute";

const SPKI_PREFIX = Buffer.from(
  "302a300506032b6570032100",
  "hex"
);

type PreparedOrder = {
  requestId: string;
  transaction: string;
  address: string;
  mint: string;
  side: "buy" | "sell";
  expiresAt: number;
};

type ExecutionResult = {
  status:
    | "confirmed"
    | "failed"
    | "pending"
    | "unknown";

  signature: string | null;
  error: string | null;
  jupiterStatus: string | null;
  checkedAt: number;
};

function deserialize(value: string) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 10000 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    throw new Error("INVALID_TRANSACTION");
  }

  return VersionedTransaction.deserialize(
    Buffer.from(value, "base64")
  );
}

function encodeBase58(bytes: Uint8Array): string {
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

export function validateSignedTransaction(
  order: PreparedOrder,
  signedTransaction: string
) {
  if (Date.now() >= order.expiresAt) {
    throw new Error("ORDER_EXPIRED");
  }

  const original = deserialize(
    order.transaction
  );

  const signed = deserialize(
    signedTransaction
  );

  const originalMessage = Buffer.from(
    original.message.serialize()
  );

  const signedMessage = Buffer.from(
    signed.message.serialize()
  );

  if (!originalMessage.equals(signedMessage)) {
    throw new Error("TRANSACTION_MESSAGE_MISMATCH");
  }

  const signerCount =
    signed.message.header.numRequiredSignatures;

  const signerKeys =
    signed.message.staticAccountKeys.slice(
      0,
      signerCount
    );

  const signerIndex = signerKeys.findIndex(
    (key) => key.toString() === order.address
  );

  if (signerIndex < 0) {
    throw new Error("WALLET_SIGNER_MISMATCH");
  }

  if (
    signed.signatures.length !== signerCount ||
    original.signatures.length !== signerCount
  ) {
    throw new Error("SIGNATURE_COUNT_MISMATCH");
  }

  const signature =
    signed.signatures[signerIndex];

  if (
    !signature ||
    signature.length !== 64 ||
    signature.every((byte) => byte === 0)
  ) {
    throw new Error("WALLET_SIGNATURE_MISSING");
  }

  const publicKey = createPublicKey({
    key: Buffer.concat([
      SPKI_PREFIX,
      Buffer.from(
        signerKeys[signerIndex].toBytes()
      ),
    ]),
    format: "der",
    type: "spki",
  });

  const valid = verify(
    null,
    signedMessage,
    publicKey,
    Buffer.from(signature)
  );

  if (!valid) {
    throw new Error("INVALID_WALLET_SIGNATURE");
  }

  for (
    let index = 0;
    index < signerCount;
    index++
  ) {
    if (index === signerIndex) continue;

    const previous = Buffer.from(
      original.signatures[index]
    );

    const current = Buffer.from(
      signed.signatures[index]
    );

    if (!previous.equals(current)) {
      throw new Error("OTHER_SIGNATURE_CHANGED");
    }
  }

  if (signerIndex !== 0 || signerCount !== 1) {
    throw new Error("UNSUPPORTED_SIGNER_LAYOUT");
  }

  return encodeBase58(signature);
}

export async function checkChainStatus(
  signature: string
): Promise<ExecutionResult> {
  const rpc = process.env.SOLANA_RPC_URL;

  if (!rpc) {
    return {
      status: "unknown",
      signature,
      error: "RPC_MISSING",
      jupiterStatus: null,
      checkedAt: Date.now(),
    };
  }

  try {
    const response = await fetch(rpc, {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
      },

      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSignatureStatuses",
        params: [
          [signature],
          {
            searchTransactionHistory: true,
          },
        ],
      }),

      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    const data = await response.json();

    if (!response.ok || data.error) {
      throw new Error("RPC_STATUS_FAILED");
    }

    const result = data.result?.value?.[0];

    if (!result) {
      return {
        status: "pending",
        signature,
        error: null,
        jupiterStatus: null,
        checkedAt: Date.now(),
      };
    }

    const confirmed =
      result.confirmationStatus === "finalized";

    if (confirmed && result.err) {
      return {
        status: "failed",
        signature,
        error: JSON.stringify(result.err),
        jupiterStatus: null,
        checkedAt: Date.now(),
      };
    }

    return {
      status:
        confirmed && result.err === null
          ? "confirmed"
          : "pending",

      signature,
      error: null,
      jupiterStatus: null,
      checkedAt: Date.now(),
    };

  } catch {
    return {
      status: "unknown",
      signature,
      error: "CHAIN_STATUS_UNAVAILABLE",
      jupiterStatus: null,
      checkedAt: Date.now(),
    };
  }
}

export async function executePreparedOrder(
  order: PreparedOrder,
  signedTransaction: string
): Promise<ExecutionResult> {
  // Live execution remains disabled until
  // persistent order tracking is connected.

  if (
    process.env.REAL_TRADING_ENABLED !== "true"
  ) {
    throw new Error("REAL_TRADING_DISABLED");
  }

  const expectedSignature = validateSignedTransaction(
    order,
    signedTransaction
  );

  const apiKey = process.env.JUPITER_API_KEY;

  if (!apiKey) {
    throw new Error("JUPITER_API_KEY_MISSING");
  }

  try {
    const response = await fetch(EXECUTE_URL, {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        Accept: "application/json",
      },

      body: JSON.stringify({
        requestId: order.requestId,
        signedTransaction,
      }),

      cache: "no-store",
      signal: AbortSignal.timeout(60000),
    });

    const data = await response.json();

    const signature =
      typeof data.signature === "string" &&
      /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(
        data.signature
      )
        ? data.signature
        : null;

    const jupiterStatus =
      typeof data.status === "string"
        ? data.status
        : null;

    if (signature && signature !== expectedSignature) {
      return {
        status: "unknown",
        signature: expectedSignature,
        error: "JUPITER_SIGNATURE_MISMATCH",
        jupiterStatus,
        checkedAt: Date.now(),
      };
    }

    if (signature) {
      const chain = await checkChainStatus(
        signature
      );

      return {
        ...chain,
        jupiterStatus,
      };
    }

    return {
      status: "unknown",
      signature: expectedSignature,

      error:
        typeof data.error === "string"
          ? data.error
          : "EXECUTION_NOT_VERIFIED",

      jupiterStatus,
      checkedAt: Date.now(),
    };

  } catch {
    // Never automatically submit another order
    // after a timeout or ambiguous response.

    return {
      status: "unknown",
      signature: expectedSignature,
      error: "EXECUTION_RESULT_UNKNOWN",
      jupiterStatus: null,
      checkedAt: Date.now(),
    };
  }
}
