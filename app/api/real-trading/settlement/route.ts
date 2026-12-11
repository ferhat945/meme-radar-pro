
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { getOrder } from "../order-store";

const VERSION = "3.0.0";

const ZERO = BigInt(0);

type TokenBalance = {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: {
    amount: string;
    decimals: number;
  };
};

function respond(
  data: unknown,
  status = 200
) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function validAddress(value: unknown) {
  if (typeof value !== "string") {
    return false;
  }

  try {
    return (
      new PublicKey(value).toString() === value
    );
  } catch {
    return false;
  }
}

function formatRaw(
  raw: bigint,
  decimals: number
) {
  const negative = raw < ZERO;

  const absolute =
    negative ? -raw : raw;

  const text = absolute.toString();

  if (decimals === 0) {
    return (
      (negative ? "-" : "") + text
    );
  }

  const padded = text.padStart(
    decimals + 1,
    "0"
  );

  const whole = padded.slice(
    0,
    -decimals
  );

  const fraction = padded
    .slice(-decimals)
    .replace(/0+$/, "");

  return (
    (negative ? "-" : "") +
    whole +
    (fraction ? "." + fraction : "")
  );
}

async function getFinalizedTransaction(
  signature: string
) {
  const url = process.env.SOLANA_RPC_URL;

  if (!url) {
    throw new Error("RPC_MISSING");
  }

  const response = await fetch(url, {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",

      params: [
        signature,
        {
          encoding: "jsonParsed",
          commitment: "finalized",
          maxSupportedTransactionVersion: 0,
        },
      ],
    }),

    cache: "no-store",

    signal: AbortSignal.timeout(10000),
  });

  const data = await response.json();

  if (
    !response.ok ||
    data.error ||
    data.result === undefined
  ) {
    throw new Error(
      "TRANSACTION_RPC_FAILED"
    );
  }

  return data.result;
}

function readTokenBalances(
  balances: TokenBalance[],
  address: string,
  mint: string
) {
  let total = ZERO;

  let decimals: number | null = null;

  const seen = new Set<number>();

  for (const balance of balances) {
    if (balance.mint !== mint) {
      continue;
    }

    if (
      typeof balance.owner !== "string"
    ) {
      throw new Error(
        "TOKEN_OWNER_UNVERIFIED"
      );
    }

    if (balance.owner !== address) {
      continue;
    }

    const raw =
      balance.uiTokenAmount?.amount;

    const precision =
      balance.uiTokenAmount?.decimals;

    if (
      typeof raw !== "string" ||
      !/^\d{1,20}$/.test(raw) ||
      BigInt(raw) >
        BigInt("18446744073709551615") ||

      !Number.isInteger(precision) ||
      precision < 0 ||
      precision > 255 ||

      !Number.isInteger(
        balance.accountIndex
      ) ||

      balance.accountIndex < 0 ||

      seen.has(balance.accountIndex)
    ) {
      throw new Error(
        "INVALID_TOKEN_BALANCE"
      );
    }

    seen.add(balance.accountIndex);

    if (
      decimals !== null &&
      decimals !== precision
    ) {
      throw new Error(
        "TOKEN_DECIMALS_MISMATCH"
      );
    }

    decimals = precision;

    total += BigInt(raw);
  }

  return {
    total,
    decimals,
  };
}

export async function GET(
  request: Request
) {
  let rpcRequests = 0;

  try {
    const params = new URL(
      request.url
    ).searchParams;

    const orderId =
      params.get("orderId");

    const address =
      params.get("address");

    if (
      !orderId ||
      !/^[a-f0-9-]{36}$/.test(orderId) ||
      !address ||
      !validAddress(address)
    ) {
      return respond({
        success: false,
        error: "INVALID_REQUEST",
      }, 400);
    }

    const order = await getOrder(
      orderId
    );

    if (
      !order ||
      order.address !== address
    ) {
      return respond({
        success: false,
        error: "ORDER_NOT_FOUND",
      }, 404);
    }

    if (
      order.status !== "confirmed" &&
      order.status !== "failed"
    ) {
      return respond({
        success: false,
        error: "ORDER_NOT_FINALIZED",
        balanceChangesVerified: false,
      }, 409);
    }

    if (
      !order.signature ||
      !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/
        .test(order.signature)
    ) {
      return respond({
        success: false,
        error: "SIGNATURE_UNAVAILABLE",
      }, 409);
    }

    rpcRequests++;

    const transaction =
      await getFinalizedTransaction(
        order.signature
      );

    if (!transaction) {
      return respond({
        success: false,
        error: "FINALIZED_TRANSACTION_UNAVAILABLE",
        balanceChangesVerified: false,
        heliusRpcRequests: rpcRequests,
      }, 409);
    }

    const signatures =
      transaction.transaction?.signatures;

    if (
      !Array.isArray(signatures) ||
      signatures[0] !== order.signature
    ) {
      throw new Error(
        "SIGNATURE_MISMATCH"
      );
    }

    const meta = transaction.meta;

    if (
      !meta ||
      meta.err === undefined
    ) {
      throw new Error(
        "TRANSACTION_METADATA_UNAVAILABLE"
      );
    }

    const chainSuccess =
      meta.err === null;

    if (
      chainSuccess !==
      (order.status === "confirmed")
    ) {
      throw new Error(
        "ORDER_STATUS_MISMATCH"
      );
    }

    const accounts =
      transaction.transaction
        ?.message?.accountKeys;

    if (
      !Array.isArray(accounts) ||
      !Array.isArray(meta.preBalances) ||
      !Array.isArray(meta.postBalances)
    ) {
      throw new Error(
        "SOL_BALANCES_UNAVAILABLE"
      );
    }

    const walletIndex =
      accounts.findIndex(
        (
          account:
            | string
            | { pubkey?: string }
        ) =>
          typeof account === "string"
            ? account === address
            : account.pubkey === address
      );

    if (walletIndex < 0) {
      throw new Error(
        "WALLET_NOT_IN_TRANSACTION"
      );
    }

    const walletAccount =
      accounts[walletIndex];

    if (
      typeof walletAccount !== "object" ||
      walletAccount.signer !== true
    ) {
      throw new Error(
        "WALLET_SIGNER_UNVERIFIED"
      );
    }

    const preSol =
      meta.preBalances[walletIndex];

    const postSol =
      meta.postBalances[walletIndex];

    const fee = meta.fee;

    if (
      !Number.isSafeInteger(preSol) ||
      !Number.isSafeInteger(postSol) ||
      !Number.isSafeInteger(fee) ||
      preSol < 0 ||
      postSol < 0 ||
      fee < 0
    ) {
      throw new Error(
        "INVALID_SOL_BALANCE"
      );
    }

    const solDelta =
      BigInt(postSol) -
      BigInt(preSol);

    const walletFee =
      walletIndex === 0
        ? BigInt(fee)
        : ZERO;

    if (
      !Array.isArray(
        meta.preTokenBalances
      ) ||
      !Array.isArray(
        meta.postTokenBalances
      )
    ) {
      throw new Error(
        "TOKEN_BALANCES_UNAVAILABLE"
      );
    }

    const before =
      readTokenBalances(
        meta.preTokenBalances,
        address,
        order.mint
      );

    const after =
      readTokenBalances(
        meta.postTokenBalances,
        address,
        order.mint
      );

    if (
      before.decimals !== null &&
      after.decimals !== null &&
      before.decimals !== after.decimals
    ) {
      throw new Error(
        "TOKEN_DECIMALS_MISMATCH"
      );
    }

    const decimals =
      after.decimals ??
      before.decimals;

    const tokenDelta =
      after.total -
      before.total;

    if (
      chainSuccess &&
      (
        decimals === null ||
        (
          order.side === "buy" &&
          tokenDelta <= ZERO
        ) ||
        (
          order.side === "sell" &&
          tokenDelta >= ZERO
        )
      )
    ) {
      throw new Error(
        "UNEXPECTED_TOKEN_BALANCE_CHANGE"
      );
    }

    const tokenAmount =
      tokenDelta < ZERO
        ? -tokenDelta
        : tokenDelta;

    const expectedInput =
      BigInt(order.inAmount);

    const minimumOutput =
      BigInt(order.minimumOutAmount);

    const warnings: string[] = [];

    if (
      chainSuccess &&
      order.side === "buy" &&
      tokenAmount < minimumOutput
    ) {
      warnings.push(
        "TOKEN_OUTPUT_BELOW_MINIMUM"
      );
    }

    if (
      chainSuccess &&
      order.side === "sell" &&
      tokenAmount !== expectedInput
    ) {
      warnings.push(
        "TOKEN_INPUT_AMOUNT_MISMATCH"
      );
    }

    if (
      chainSuccess &&
      order.side === "buy" &&
      solDelta >= ZERO
    ) {
      warnings.push(
        "UNEXPECTED_SOL_BALANCE_CHANGE"
      );
    }

    if (
      chainSuccess &&
      order.side === "sell" &&
      solDelta <= ZERO
    ) {
      warnings.push(
        "NO_POSITIVE_NET_SOL_RECEIVED"
      );
    }

    return respond({
      success: true,

      orderId: order.id,

      address,

      mint: order.mint,

      side: order.side,

      signature: order.signature,

      status: order.status,

      finalized: true,

      chainSuccess,

      slot: transaction.slot,

      blockTime:
        transaction.blockTime ?? null,

      sol: {
        beforeLamports:
          String(preSol),

        afterLamports:
          String(postSol),

        deltaLamports:
          solDelta.toString(),

        deltaSol:
          formatRaw(solDelta, 9),

        walletFeeLamports:
          walletFee.toString(),

        walletFeeSol:
          formatRaw(walletFee, 9),

        feeIncludedInDelta: true,

        rentMayBeIncluded: true,
      },

      token: {
        mint: order.mint,

        decimals,

        beforeRaw:
          before.total.toString(),

        afterRaw:
          after.total.toString(),

        deltaRaw:
          tokenDelta.toString(),

        deltaAmount:
          decimals === null
            ? null
            : formatRaw(
                tokenDelta,
                decimals
              ),

        tradedAmountRaw:
          tokenAmount.toString(),

        tradedAmount:
          decimals === null
            ? null
            : formatRaw(
                tokenAmount,
                decimals
              ),
      },

      quote: {
        expectedInput:
          order.inAmount,

        expectedOutput:
          order.outAmount,

        minimumOutput:
          order.minimumOutAmount,
      },

      warnings,

      balanceChangesVerified: true,

      transactionEconomicsVerified: false,

      realizedPnlVerified: false,

      realizedPnlSol: null,

      heliusRpcRequests: rpcRequests,

      checkedAt: Date.now(),

      version: VERSION,
    });

  } catch (error) {
    return respond({
      success: false,

      error:
        error instanceof Error
          ? error.message
          : "SETTLEMENT_FAILED",

      balanceChangesVerified: false,

      realizedPnlVerified: false,

      heliusRpcRequests: rpcRequests,

      version: VERSION,
    }, 502);
  }
}
