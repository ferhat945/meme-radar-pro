import { writeFile, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { checkBuySafety } from "./safety";

export async function requestSecurity(mint: string) {
  const safety = await checkBuySafety(mint, "simulation");

  if (!safety.reasons.includes("SECURITY_DATA_UNAVAILABLE")) {
    return false;
  }

  const target = path.join(
    process.cwd(),
    "data",
    "real-security-request.json"
  );

  const temp = target + "." + randomUUID() + ".tmp";

  try {
    await writeFile(
      temp,
      JSON.stringify({
        mint,
        requestedAt: Date.now()
      }),
      { flag: "wx" }
    );

    await rename(temp, target);

    return true;
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function waitForBuySafety(
  mint: string,
  signal: AbortSignal
) {
  let safety = await checkBuySafety(mint, "simulation");

  if (!safety.reasons.includes("SECURITY_DATA_UNAVAILABLE")) {
    return safety;
  }

  await requestSecurity(mint);

  const deadline = Date.now() + 12000;

  while (!signal.aborted && Date.now() < deadline) {
    await new Promise<void>(
      resolve => setTimeout(resolve, 250)
    );

    safety = await checkBuySafety(mint, "simulation");

    if (!safety.reasons.includes("SECURITY_DATA_UNAVAILABLE")) {
      break;
    }
  }

  return safety;
}
