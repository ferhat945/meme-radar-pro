import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const files = new Map();

function edit(p, fn) {
  const s = fs.readFileSync(p, "utf8");
  files.set(p, fn(s));
}

function replace(s, a, b) {
  if (s.split(a).length !== 2) {
    throw Error(
      "Expected exactly one match: " + a.slice(0, 100)
    );
  }

  return s.replace(a, b);
}

const helper = `import { writeFile, rename, unlink } from "node:fs/promises";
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
`;

files.set(
  "app/api/real-trading/security-refresh.ts",
  helper
);

files.set(
  "app/api/real-trading/security-refresh/route.ts",
  `import { NextResponse } from "next/server";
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
`
);

edit("app/api/real-trading/order/route.ts", s => {
  s = replace(
    s,
    'import { checkBuySafety } from "../safety";',
    'import { checkBuySafety } from "../safety";\nimport { waitForBuySafety } from "../security-refresh";'
  );

  s = replace(
    s,
    'const safety =\n      side === "buy"\n        ? await checkBuySafety(mint, "simulation")',
    'const safety =\n      side === "buy"\n        ? await waitForBuySafety(mint, request.signal)'
  );

  return s;
});

edit("app/components/RealTradingDashboard.tsx", s =>
  replace(
    s,
    "    setSelectedMint(mint);",
    `    setSelectedMint(mint);

    void fetch("/api/real-trading/security-refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ mint }),
      cache: "no-store"
    }).catch(() => {});`
  )
);

edit("scripts/security-monitor.mjs", s => {
  s = replace(
    s,
    'now - (prior?.securityAttemptAt ?? 0) >= 30000 &&\n      !isFresh(prior?.securityUpdatedAt, 120000, now) &&\n      priorityCount < MAX_PRIORITY_PER_ROUND;',
    'now - (prior?.securityAttemptAt ?? 0) >= 10000 &&\n      (prior?.securityStatus !== "analyzed" || !isFresh(prior?.securityUpdatedAt, 120000, now));'
  );

  s = replace(
    s,
    "  // PRIORITY QUOTA",
    `  const manual = priorityCandidates.find(
    item =>
      item.token.mint === requestedMint &&
      item.priority.score === 101
  );

  if (manual) {
    return {
      token: manual.token,
      type: "priority",
      score: 101,
      reason: "manual_security_priority",
      opportunityUpdatedAt: manual.priority.updatedAt
    };
  }

  // PRIORITY QUOTA`
  );

  s = replace(
    s,
    "      await sleep(\n        REFRESH_INTERVAL\n      );",
    `      const deadline = Date.now() + REFRESH_INTERVAL;

      while (!stopping && Date.now() < deadline) {
        const req = safeObject(
          readJson(
            path.join(
              DATA_DIR,
              "real-security-request.json"
            ),
            {}
          )
        );

        const prior = security[req.mint];

        if (
          validAddress(req.mint) &&
          isFresh(req.requestedAt, 60000) &&
          Date.now() - (prior?.securityAttemptAt ?? 0) >= 10000 &&
          (
            prior?.securityStatus !== "analyzed" ||
            !isFresh(prior?.securityUpdatedAt, 120000)
          )
        ) {
          break;
        }

        await sleep(250);
      }`
  );

  return s;
});

const backup = path.join(
  root,
  "backups",
  "v344-" + Date.now()
);

for (const [p, s] of files) {
  if (fs.existsSync(p)) {
    const b = path.join(backup, p);

    fs.mkdirSync(path.dirname(b), {
      recursive: true
    });

    fs.copyFileSync(p, b);
  }
}

for (const [p, s] of files) {
  fs.mkdirSync(path.dirname(p), {
    recursive: true
  });

  fs.writeFileSync(p, s, "utf8");
}

console.log(
  "V3.4.4 installed. Backup:",
  backup
);