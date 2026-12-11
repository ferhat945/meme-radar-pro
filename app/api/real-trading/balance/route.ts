
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";

const VERSION = "3.0.0";

const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];

type Holding = {
  mint: string;
  rawAmount: string;
  decimals: number;
  amount: string;
  tokenProgram: string;
  accountCount: number;
  frozen: boolean;
};

function respond(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

async function rpc(
  method: string,
  params: unknown[]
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
      method,
      params,
    }),

    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });

  const data = await response.json();

  if (
    !response.ok ||
    data.error ||
    data.result === undefined
  ) {
    throw new Error(
      "RPC_" + method.toUpperCase() + "_FAILED"
    );
  }

  return data.result;
}

function formatAmount(
  raw: string,
  decimals: number
) {
  if (decimals === 0) return raw;

  const padded = raw.padStart(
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

  return fraction
    ? whole + "." + fraction
    : whole;
}

export async function GET(request: Request) {
  let rpcRequests = 0;

  try {
    const params = new URL(
      request.url
    ).searchParams;

    const address = params.get("address");

    const includeHoldings =
      params.get("holdings") === "true";

    try {
      if (
        !address ||
        new PublicKey(address).toString() !== address
      ) {
        throw new Error("INVALID_ADDRESS");
      }
    } catch {
      return respond({
        success: false,
        error: "INVALID_WALLET_ADDRESS",
      }, 400);
    }

    if (!process.env.SOLANA_RPC_URL) {
      return respond({
        success: false,
        error: "RPC_MISSING",
      }, 503);
    }

    rpcRequests++;

    const balance = await rpc(
      "getBalance",
      [
        address,
        { commitment: "confirmed" },
      ]
    );

    const lamports = balance?.value;

    if (
      !Number.isSafeInteger(lamports) ||
      lamports < 0
    ) {
      throw new Error("BALANCE_UNAVAILABLE");
    }

    const holdings: Holding[] = [];

    let holdingsComplete = false;

    let holdingErrors = 0;

    if (includeHoldings) {
      rpcRequests += TOKEN_PROGRAMS.length;

      const results = await Promise.allSettled(
        TOKEN_PROGRAMS.map((programId) =>
          rpc("getTokenAccountsByOwner", [
            address,
            { programId },
            {
              encoding: "jsonParsed",
              commitment: "confirmed",
            },
          ])
        )
      );

      const grouped = new Map<string, Holding>();

      for (
        let index = 0;
        index < results.length;
        index++
      ) {
        const result = results[index];

        if (
          result.status !== "fulfilled" ||
          !Array.isArray(result.value?.value)
        ) {
          holdingErrors++;
          continue;
        }

        const program = TOKEN_PROGRAMS[index];

        for (const item of result.value.value) {
          try {
            const info =
              item?.account?.data?.parsed?.info;

            if (
              !info ||
              info.owner !== address ||
              item.account.owner !== program
            ) {
              throw new Error("ACCOUNT_MISMATCH");
            }

            const mint = info.mint;

            const raw =
              info.tokenAmount?.amount;

            const decimals =
              info.tokenAmount?.decimals;

            if (
              typeof mint !== "string" ||
              new PublicKey(mint).toString() !== mint ||

              typeof raw !== "string" ||
              !/^[0-9]{1,20}$/.test(raw) ||

              BigInt(raw) >
                BigInt("18446744073709551615") ||

              !Number.isInteger(decimals) ||
              decimals < 0 ||
              decimals > 255 ||

              !["initialized", "frozen"]
                .includes(info.state)
            ) {
              throw new Error("INVALID_TOKEN_ACCOUNT");
            }

            if (BigInt(raw) === BigInt(0)) {
              continue;
            }

            const existing = grouped.get(mint);

            if (existing) {
              if (
                existing.decimals !== decimals ||
                existing.tokenProgram !== program
              ) {
                throw new Error("TOKEN_MISMATCH");
              }

              existing.rawAmount = (
                BigInt(existing.rawAmount) +
                BigInt(raw)
              ).toString();

              existing.amount = formatAmount(
                existing.rawAmount,
                decimals
              );

              existing.accountCount++;

              existing.frozen =
                existing.frozen ||
                info.state === "frozen";

            } else {
              grouped.set(mint, {
                mint,

                rawAmount: raw,

                decimals,

                amount: formatAmount(
                  raw,
                  decimals
                ),

                tokenProgram: program,

                accountCount: 1,

                frozen:
                  info.state === "frozen",
              });
            }

          } catch {
            holdingErrors++;
          }
        }
      }

      holdings.push(...grouped.values());

      holdings.sort((a, b) =>
        a.mint.localeCompare(b.mint)
      );

      holdingsComplete = holdingErrors === 0;
    }

    return respond({
      success: true,

      address,

      lamports: String(lamports),

      sol: lamports / 1000000000,

      holdings,

      holdingsRequested: includeHoldings,

      holdingsComplete,

      holdingErrors,

      holdingCount: holdings.length,

      heliusRpcRequests: rpcRequests,

      observedAt: Date.now(),

      version: VERSION,
    });

  } catch (error) {
    return respond({
      success: false,

      error:
        error instanceof Error
          ? error.message
          : "BALANCE_REQUEST_FAILED",

      heliusRpcRequests: rpcRequests,

      version: VERSION,
    }, 502);
  }
}
