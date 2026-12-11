
import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function GET() {
  try {
    const file = path.join(
      process.cwd(),
      "data",
      "early-opportunity-history.json"
    );

    const raw = await readFile(file, "utf8");
    const data = JSON.parse(raw);

    const records = Array.isArray(data.records)
      ? data.records
      : [];

    return NextResponse.json(
      {
        available: true,
        version: data.version,
        updatedAt: data.updatedAt,
        totalDetected: data.totalDetected ?? 0,
        measuredCount: data.measuredCount ?? 0,
        completedCount: data.completedCount ?? 0,
        quoteDiagnostics: data.quoteDiagnostics ?? {},
        records: records.slice(0, 100)
      },
      {
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );

  } catch {
    return NextResponse.json(
      {
        available: false,
        records: [],
        error: "Erken fırsat verisi okunamadı."
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  }
}
