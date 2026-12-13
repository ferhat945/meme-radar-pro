import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const file = "app/api/real-trading/simulation.ts";
const helper = "app/api/real-trading/atomic-tokens.ts";

const original = fs.readFileSync(file, "utf8");
let source = original.replace(/\r\n/g, "\n");

function replace(before, after) {
  if (source.split(before).length !== 2) {
    throw new Error("PATCH_TARGET_INVALID: " + before);
  }

  source = source.replace(before, after);
}

if (fs.existsSync(helper)) {
  throw new Error("ATOMIC_MODULE_ALREADY_EXISTS");
}

const moduleSource = `
import "server-only";
import { PublicKey } from "@solana/web3.js";

const PROGRAMS = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
]);

type Entry = {
  accountIndex: number;
  mint: string;
  owner: string;
  programId: string;
  uiTokenAmount: {
    amount: string;
    decimals: number;
  };
};

type Input = {
  address: string;
  mint: string;
  accountKeys: string[];
  pre: unknown;
  post: unknown;
  rawPre: string;
  rawPost: string;
};

export function verifyAtomicTokens(input: Input) {
  const reasons: string[] = [];

  let pre = BigInt(0);
  let post = BigInt(0);

  try {
    const read = (value: unknown) => {
      if (!Array.isArray(value)) {
        throw new Error("ATOMIC_TOKEN_BALANCES_MISSING");
      }

      const entries = new Map<number, Entry>();

      for (const entry of value as Entry[]) {
        if (
          !entry ||
          !Number.isSafeInteger(entry.accountIndex) ||
          entry.accountIndex < 0 ||
          entry.accountIndex >= input.accountKeys.length ||
          entries.has(entry.accountIndex) ||
          typeof entry.owner !== "string" ||
          typeof entry.mint !== "string" ||
          !PROGRAMS.has(entry.programId) ||
          typeof entry.uiTokenAmount?.amount !== "string" ||
          !/^[0-9]{1,20}$/.test(entry.uiTokenAmount.amount) ||
          BigInt(entry.uiTokenAmount.amount) >
            BigInt("18446744073709551615") ||
          !Number.isInteger(entry.uiTokenAmount.decimals) ||
          entry.uiTokenAmount.decimals < 0 ||
          entry.uiTokenAmount.decimals > 255
        ) {
          throw new Error("INVALID_ATOMIC_TOKEN_ENTRY");
        }

        if (
          new PublicKey(entry.owner).toString() !== entry.owner ||
          new PublicKey(entry.mint).toString() !== entry.mint
        ) {
          throw new Error("INVALID_ATOMIC_TOKEN_IDENTITY");
        }

        entries.set(entry.accountIndex, entry);
      }

      return entries;
    };

    const before = read(input.pre);
    const after = read(input.post);

    const indexes = new Set([
      ...before.keys(),
      ...after.keys()
    ]);

    let inspected = 0;

    for (const index of indexes) {
      const a = before.get(index);
      const b = after.get(index);

      const ownedBefore = a?.owner === input.address;
      const ownedAfter = b?.owner === input.address;

      if (!ownedBefore && !ownedAfter) {
        continue;
      }

      inspected++;

      if (
        a && b &&
        (
          a.owner !== b.owner ||
          a.mint !== b.mint ||
          a.programId !== b.programId ||
          a.uiTokenAmount.decimals !== b.uiTokenAmount.decimals
        )
      ) {
        reasons.push("ATOMIC_TOKEN_IDENTITY_CHANGED");
      }

      const x = ownedBefore && a
        ? BigInt(a.uiTokenAmount.amount)
        : BigInt(0);

      const y = ownedAfter && b
        ? BigInt(b.uiTokenAmount.amount)
        : BigInt(0);

      const mint = a?.mint ?? b?.mint;

      if (mint === input.mint) {
        pre += x;
        post += y;
      } else if (x !== y) {
        reasons.push("ATOMIC_OTHER_TOKEN_CHANGED");
      }
    }

    if (inspected === 0) {
      reasons.push("ATOMIC_WALLET_TOKENS_MISSING");
    }

    if (
      pre.toString() !== input.rawPre ||
      post.toString() !== input.rawPost
    ) {
      reasons.push("ATOMIC_RAW_TOKEN_MISMATCH");
    }
  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "ATOMIC_TOKEN_CHECK_FAILED"
    );
  }

  return {
    passed: reasons.length === 0,
    reasons: [...new Set(reasons)],
    preTokenRaw: pre.toString(),
    postTokenRaw: post.toString(),
    tokenDeltaRaw: (post - pre).toString(),
    version: "1.0.0"
  };
}
`;

replace(
  'const VERSION = "3.1.3";',
  'const VERSION = "3.1.4";'
);

replace(
  'import { verifyEconomics } from "./economics";',
  `import { verifyEconomics } from "./economics";
import { verifyAtomicTokens } from "./atomic-tokens";`
);

replace(
  '  let rpcRequests = 0;',
  `  let rpcRequests = 0;

  const countedRpc = (
    method: string,
    params: unknown[]
  ) => rpc(method, params, () => {
    rpcRequests++;
  });`
);

replace(
  '  params: unknown[]\n) {',
  '  params: unknown[],\n  onRequest: () => void\n) {'
);

replace(
  '    const response = await fetch(rpcUrl, {',
  `    onRequest();

    const response = await fetch(rpcUrl, {`
);

replace(
  `    if (lookups.length > 0) {
      rpcRequests++;
    }`,
  ''
);

replace(
  `        lookups,
        rpc`,
  `        lookups,
        countedRpc`
);

replace(
  `      rpcRequests++;

      const accounts = await rpc("getMultipleAccounts", [`,
  `      const accounts = await countedRpc("getMultipleAccounts", [`
);

replace(
  `      rpcRequests++;

      const simulated = await rpc("simulateTransaction", [`,
  `      const simulated = await countedRpc("simulateTransaction", [`
);

replace(
  '  let simulatedWsolClosureVerified = false;',
  `  let simulatedWsolClosureVerified = false;

  let atomicTokens:
    ReturnType<typeof verifyAtomicTokens> | null = null;

  let atomicEconomics:
    ReturnType<typeof verifyEconomics> | null = null;`
);

replace(
  '      reasons.push(...tokenSnapshot.reasons);',
  `      reasons.push(...tokenSnapshot.reasons);

      if (
        simulationPassed &&
        atomicBalanceVerified &&
        tokenSnapshot.passed &&
        preSolLamports !== null &&
        postSolLamports !== null &&
        feeLamports !== null &&
        simulationSlot !== null &&
        Number.isSafeInteger(simulationSlot)
      ) {
        atomicTokens = verifyAtomicTokens({
          address,
          mint: input.mint,
          accountKeys,
          pre: simulation?.preTokenBalances,
          post: simulation?.postTokenBalances,
          rawPre: tokenSnapshot.preTokenRaw,
          rawPost: tokenSnapshot.postTokenRaw
        });

        if (atomicTokens.passed) {
          atomicEconomics = verifyEconomics({
            side: input.side,
            inAmount: input.inAmount,
            minimumOutAmount: input.minimumOutAmount,
            preSolLamports,
            postSolLamports,
            preTokenRaw: atomicTokens.preTokenRaw,
            postTokenRaw: atomicTokens.postTokenRaw,
            feeLamports,
            preSlot: simulationSlot,
            simulationSlot
          });
        }
      }`
);

replace(
  '    atomicBalanceVerified,',
  `    atomicBalanceVerified,
    atomicTokens,
    atomicEconomics,

    atomicEconomicLimitsPassed:
      atomicTokens?.passed === true &&
      atomicEconomics?.passed === true,

    accountAuthoritySlotMatched:
      accountSnapshotSlot !== null &&
      accountSnapshotSlot === simulationSlot,`
);

const execution = fs.readFileSync(
  "app/api/real-trading/execute/route.ts",
  "utf8"
);

if (!execution.includes("const EXECUTION_READY = false;")) {
  throw new Error("EXECUTION_GATE_NOT_SAFE");
}

const backup = path.join(
  "backups",
  "v370-" + Date.now(),
  file
);

fs.mkdirSync(path.dirname(backup), {
  recursive: true
});

fs.writeFileSync(backup, original, "utf8");

try {
  fs.writeFileSync(helper, moduleSource, {
    encoding: "utf8",
    flag: "wx"
  });

  fs.writeFileSync(file, source, "utf8");

  execSync("npx tsc --noEmit", {
    stdio: "inherit"
  });

  execSync(
    "npx eslint app/api/real-trading/simulation.ts app/api/real-trading/atomic-tokens.ts",
    { stdio: "inherit" }
  );

  execSync(
    "node scripts/test-real-economics.mjs",
    { stdio: "inherit" }
  );
} catch (error) {
  fs.writeFileSync(file, original, "utf8");
  fs.rmSync(helper, { force: true });

  console.error(error);

  throw new Error("VALIDATION_FAILED_BACKUP_RESTORED");
}

console.log("===== V3.7.0 INSTALLED =====");
console.log("ATOMIC TOKEN VALIDATOR: CONNECTED");
console.log("ATOMIC ECONOMICS: CONNECTED");
console.log("RPC RETRY ACCOUNTING: ENABLED");
console.log("AUTHORITY CHECKS: PRESERVED");
console.log("SLOT PROTECTION: PRESERVED");
console.log("ADDITIONAL RPC REQUESTS: 0");
console.log("TYPESCRIPT: PASSED");
console.log("ESLINT: PASSED");
console.log("LIVE EXECUTION: DISABLED");
console.log("Backup:", backup);
