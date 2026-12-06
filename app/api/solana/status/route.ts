
import { NextResponse } from "next/server";

export async function GET() {
  const rpcUrl = process.env.SOLANA_RPC_URL?.trim();

  if (!rpcUrl) {
    return NextResponse.json(
      {
        connected: false,
        error: "SOLANA_RPC_URL bulunamadı.",
      },
      { status: 500 }
    );
  }

  try {
    const start = Date.now();

    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSlot",
        params: [],
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      return NextResponse.json(
        {
          connected: false,
          error: `HTTP ${response.status}`,
        },
        { status: 503 }
      );
    }

    const data = await response.json();

    if (data.error || typeof data.result !== "number") {
      return NextResponse.json(
        {
          connected: false,
          error: "RPC geçerli bir slot döndürmedi.",
          rpcCode: data.error?.code ?? null,
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      connected: true,
      network: "Solana Mainnet",
      provider: "Helius",
      slot: data.result,
      latency: Date.now() - start,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        connected: false,
        error: "RPC isteği başarısız.",
        errorType:
          error instanceof Error
            ? error.name
            : "UnknownError",
      },
      { status: 503 }
    );
  }
}
