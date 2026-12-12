import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { requestSecurity } from "../security-refresh";

export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") !==
      new URL(request.url).origin
    ) {
      return NextResponse.json(
        { success: false },
        { status: 403 }
      );
    }

    const { mint } = await request.json();

    if (
      typeof mint !== "string" ||
      new PublicKey(mint).toBase58() !== mint
    ) {
      return NextResponse.json(
        { success: false },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      queued: await requestSecurity(mint)
    });
  } catch {
    return NextResponse.json(
      { success: false },
      { status: 503 }
    );
  }
}
