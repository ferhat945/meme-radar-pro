import fs from "node:fs/promises";
import path from "node:path";
import { connection, NextResponse } from "next/server";

const DATA_FILE = path.join(
  process.cwd(),
  "data",
  "opportunities.json"
);

const HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

export async function GET() {
  await connection();

  try {
    const content = await fs.readFile(DATA_FILE, "utf8");
    const data = JSON.parse(content);

    if (
      !data ||
      typeof data !== "object" ||
      !data.tokenStats ||
      typeof data.tokenStats !== "object" ||
      Array.isArray(data.tokenStats) ||
      typeof data.updatedAt !== "number" ||
      !Number.isFinite(data.updatedAt)
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Fırsat motorunun veri formatı geçersiz.",
        },
        { status: 503, headers: HEADERS }
      );
    }

    const now = Date.now();
    const ageMs = now - data.updatedAt;

    return NextResponse.json(
      {
        ...data,
        success: true,
        serverTime: now,
        dataAgeMs: Math.max(0, ageMs),
        stale: ageMs > 20000 || ageMs < -1000,
      },
      { headers: HEADERS }
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;

    return NextResponse.json(
      {
        success: false,
        message:
          code === "ENOENT"
            ? "Fırsat motoru henüz veri üretmedi."
            : "Fırsat motorunun verileri okunamadı.",
      },
      { status: 503, headers: HEADERS }
    );
  }
}