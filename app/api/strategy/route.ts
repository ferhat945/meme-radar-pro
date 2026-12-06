import { NextResponse, connection } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";

const STATE_FILE = path.join(
  process.cwd(),
  "data",
  "strategy.json"
);

export async function GET() {
  await connection();

  const headers = {
    "Cache-Control": "no-store, max-age=0",
  };

  try {
    const raw = await fs.readFile(
      STATE_FILE,
      "utf8"
    );

    const data = JSON.parse(raw);

    if (
      data.simulation !== true ||
      typeof data.updatedAt !== "number" ||
      !Number.isFinite(data.updatedAt) ||
      !data.metrics ||
      !Array.isArray(data.positions) ||
      !Array.isArray(data.closedTrades) ||
      !Array.isArray(data.equityHistory)
    ) {
      throw new Error("Invalid strategy data.");
    }

    const now = Date.now();
    const age = now - data.updatedAt;

    const interval =
      typeof data.config?.refreshIntervalMs === "number"
        ? data.config.refreshIntervalMs
        : 5000;

    return NextResponse.json(
      {
        ...data,
        success: true,
        serverTime: now,
        dataAgeMs: Math.max(0, age),
        stale:
          age > Math.max(20000, interval * 3) ||
          age < -1000,
      },
      { headers }
    );
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: "Strateji motoru verisi okunamadı.",
      },
      {
        status: 503,
        headers,
      }
    );
  }
}