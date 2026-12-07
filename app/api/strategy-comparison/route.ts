import fs from "node:fs/promises";
import path from "node:path";

export async function GET() {
  const modes = ["opportunity", "signal", "realistic"];

  const portfolios = await Promise.all(
    modes.map(async (mode) => {
      try {
        const file = path.join(
          process.cwd(),
          "data",
          "strategy-" + mode + ".json"
        );

        const data = JSON.parse(
          await fs.readFile(file, "utf8")
        );

        if (
          data.simulation !== true ||
          data.strategyMode !== mode
        ) {
          throw new Error("Invalid simulation");
        }

        return {
          mode,
          available: true,
          version: data.version,
          updatedAt: data.updatedAt,
          status: data.status,
          sourceStatus: data.sourceStatus,
          metrics: data.metrics,
          positions: data.positions ?? [],
          closedTrades: data.closedTrades ?? [],
          candidateCount: data.candidateCount,
          dailyPerformance: data.dailyPerformance ?? [],
          diagnostics: data.diagnostics ?? null,
        };
      } catch {
        return {
          mode,
          available: false,
        };
      }
    })
  );

  return Response.json(
    { success: true, portfolios },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}