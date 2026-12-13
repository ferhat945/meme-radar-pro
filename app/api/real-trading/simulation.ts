import "server-only";

import {
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";

import { compareTokenSnapshots } from "./token-snapshot";
import { verifyEconomics } from "./economics";
import { verifyAtomicTokens } from "./atomic-tokens";
import { inspectSellOutput } from "./sell-output";
import { verifyWsolClosure } from "./wsol-closure";
import { resolveAddressTables } from "./address-tables";

const VERSION = "3.1.6";

const RPC_TIMEOUT_MS = 8000;

type SimulationInput = {
  transaction: string;
  address: string;
  side: "buy" | "sell";
  inAmount: string;
  mint?: string;
  minimumOutAmount?: string;
};

async function rpc(
  method: string,
  params: unknown[],
  onRequest: () => void
) {
  const rpcUrl = process.env.SOLANA_RPC_URL;

  if (!rpcUrl) {
    throw new Error("SOLANA_RPC_URL_MISSING");
  }

  const deadline = Date.now() + RPC_TIMEOUT_MS;

  for (let attempt = 0; attempt < 3; attempt++) {
    const remaining = deadline - Date.now();

    if (remaining <= 0) {
      throw new Error("RPC_DEADLINE_EXCEEDED");
    }

    onRequest();

    const response = await fetch(rpcUrl, {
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
      signal: AbortSignal.timeout(remaining),
    });

    const data = await response.json();

    if (
      response.ok &&
      !data.error &&
      data.result !== undefined
    ) {
      return data.result;
    }

    const retryable =
      response.ok &&
      data.error?.code === -32016 &&
      (
        method === "simulateTransaction" ||
        method === "getMultipleAccounts"
      );

    if (retryable && attempt < 2) {
      await new Promise(resolve =>
        setTimeout(resolve, 200 * (attempt + 1))
      );

      continue;
    }

    throw new Error(
      "RPC_" +
      method.toUpperCase() +
      "_FAILED_HTTP_" +
      response.status +
      "_CODE_" +
      (
        typeof data.error?.code === "number"
          ? data.error.code
          : "UNKNOWN"
      )
    );
  }

  throw new Error("RPC_RETRY_EXHAUSTED");
}

export async function simulatePreparedTransaction(
  input: SimulationInput
) {
  const startedAt = Date.now();

  let rpcRequests = 0;

  const countedRpc = (
    method: string,
    params: unknown[]
  ) => rpc(method, params, () => {
    rpcRequests++;
  });

  const reasons: string[] = [];
  const warnings: string[] = [];

  let balanceLamports: string | null = null;
  let feeLamports: string | null = null;

  let unitsConsumed: number | null = null;
  let simulationSlot: number | null = null;

  let simulationPassed = false;

  let wsolClosure:
    ReturnType<typeof verifyWsolClosure> | null = null;

  let sellOutput:
    ReturnType<typeof inspectSellOutput> | null = null;

  let tokenSnapshot:
    ReturnType<typeof compareTokenSnapshots> | null = null;

  let economics:
    ReturnType<typeof verifyEconomics> | null = null;

  let accountKeys: string[] = [];

  let accountSnapshotSlot: number | null = null;

  let preSolLamports: string | null = null;
  let postSolLamports: string | null = null;
  let solDeltaLamports: string | null = null;
  let preSlot: number | null = null;
  let solSnapshotPassed = false;
  let atomicBalanceVerified = false;
  let simulatedWsolClosureVerified = false;
  let wsolDiagnostics: unknown = null;

  let atomicTokens:
    ReturnType<typeof verifyAtomicTokens> | null = null;

  let atomicEconomics:
    ReturnType<typeof verifyEconomics> | null = null;

  try {
    if (
      typeof input.transaction !== "string" ||
      !input.transaction ||
      input.transaction.length > 10000
    ) {
      throw new Error("INVALID_TRANSACTION");
    }

    if (
      !/^[1-9][0-9]{0,19}$/.test(input.inAmount) ||
      BigInt(input.inAmount) >
        BigInt("18446744073709551615")
    ) {
      throw new Error("INVALID_INPUT_AMOUNT");
    }

    if (
      input.side !== "buy" &&
      input.side !== "sell"
    ) {
      throw new Error("INVALID_SIDE");
    }

    const address = new PublicKey(
      input.address
    ).toString();

    if (address !== input.address) {
      throw new Error("INVALID_WALLET_ADDRESS");
    }

    const transaction =
      VersionedTransaction.deserialize(
        Buffer.from(
          input.transaction,
          "base64"
        )
      );

    const signerCount =
      transaction.message.header
        .numRequiredSignatures;

    const signers =
      transaction.message.staticAccountKeys
        .slice(0, signerCount)
        .map((key) => key.toString());

    if (!signers.includes(address)) {
      throw new Error(
        "WALLET_SIGNER_MISMATCH"
      );
    }

    const feePayer =
      transaction.message.staticAccountKeys[0]
        ?.toString();

    const walletPaysFee =
      feePayer === address;

    const message = transaction.message;

    if (
      !("addressTableLookups" in message) ||
      !Array.isArray(message.addressTableLookups)
    ) {
      throw new Error(
        "UNSUPPORTED_MESSAGE_VERSION"
      );
    }

    const lookups = message.addressTableLookups;



    const resolvedTables =
      await resolveAddressTables(
        lookups,
        countedRpc
      );

    accountKeys = [
      ...message.staticAccountKeys.map(
        (key) => key.toString()
      ),
      ...resolvedTables.writable,
      ...resolvedTables.readonly,
    ];

    if (
      accountKeys.length === 0 ||
      accountKeys.length > 64 ||
      new Set(accountKeys).size !== accountKeys.length
    ) {
      throw new Error(
        "UNSUPPORTED_ACCOUNT_COUNT"
      );
    }

    if (!walletPaysFee || signerCount !== 1) {
      throw new Error(
        "UNSUPPORTED_SIGNER_LAYOUT"
      );
    }

    const MAX_SNAPSHOT_ATTEMPTS = 3;

    const walletIndexForSnapshot =
      accountKeys.indexOf(address);

    async function readSnapshot() {
      const accountsPromise = countedRpc("getMultipleAccounts", [
        accountKeys,
        {
          commitment: "confirmed",
          encoding: "base64",
          minContextSlot: resolvedTables.slot ?? 0,
        },
      ]);

      const simulationPromise = countedRpc("simulateTransaction", [
        input.transaction,
        {
          encoding: "base64",
          commitment: "confirmed",
          minContextSlot: resolvedTables.slot ?? 0,
          sigVerify: false,
          replaceRecentBlockhash: false,
          innerInstructions: true,

          accounts: {
            encoding: "base64",
            addresses: accountKeys,
          },
        },
      ]);

      const [accounts, simulated] =
        await Promise.all([
          accountsPromise,
          simulationPromise
        ]);

      const wallet =
        accounts?.value?.[walletIndexForSnapshot];

      if (
        !wallet ||
        wallet.owner !== "11111111111111111111111111111111" ||
        wallet.executable !== false ||
        !Number.isSafeInteger(wallet.lamports) ||
        wallet.lamports < 0
      ) {
        throw new Error("INVALID_WALLET_SNAPSHOT");
      }

      const balance = {
        context: accounts.context,
        value: wallet.lamports,
      };

      const slots = [
        accounts?.context?.slot,
      ];

      if (
        !slots.every(
          slot => Number.isSafeInteger(slot) && slot >= 0
        )
      ) {
        throw new Error("RPC_SNAPSHOT_SLOT_UNAVAILABLE");
      }





      const fee = {
        context: simulated?.context,
        value: simulated?.value?.fee,
      };

      return {
        balance,
        fee,
        accounts,
        simulated,
      };
    }

    let snapshot = await readSnapshot();

    for (
      let attempt = 1;
      attempt < MAX_SNAPSHOT_ATTEMPTS;
      attempt++
    ) {
      if (snapshot.simulated?.value?.err !== null) {
        break;
      }

      const slot = snapshot.simulated?.context?.slot;

      if (
        Number.isSafeInteger(slot) &&
        snapshot.accounts?.context?.slot === slot
      ) {
        break;
      }

      snapshot = await readSnapshot();
    }

    const balanceResult = snapshot.balance;
    const feeResult = snapshot.fee;
    const accountResult = snapshot.accounts;
    const simulationResult = snapshot.simulated;

    if (
      !Number.isSafeInteger(
        balanceResult?.value
      ) ||
      balanceResult.value < 0
    ) {
      reasons.push("BALANCE_UNKNOWN");
    } else {
      balanceLamports = String(
        balanceResult.value
      );
    }

    if (
      !Number.isSafeInteger(
        feeResult?.value
      ) ||
      feeResult.value < 0
    ) {
      reasons.push(
        "FEE_OR_BLOCKHASH_UNAVAILABLE"
      );
    } else {
      feeLamports = String(
        feeResult.value
      );
    }

    if (
      balanceLamports !== null &&
      feeLamports !== null
    ) {
      const balance = BigInt(
        balanceLamports
      );

      const fee = walletPaysFee
        ? BigInt(feeLamports)
        : BigInt(0);

      const required =
        input.side === "buy"
          ? BigInt(input.inAmount) + fee
          : fee;

      if (balance < required) {
        reasons.push(
          "INSUFFICIENT_SOL_BALANCE"
        );
      }
    }

    const simulation =
      simulationResult?.value;

    simulationSlot =
      typeof simulationResult?.context?.slot
        === "number"
        ? simulationResult.context.slot
        : null;

    if (
      !simulation ||
      !Object.prototype.hasOwnProperty.call(
        simulation,
        "err"
      )
    ) {
      reasons.push(
        "SIMULATION_RESULT_MISSING"
      );

    } else if (simulation.err !== null) {
      reasons.push(
        "TRANSACTION_SIMULATION_FAILED"
      );

      warnings.push(
        JSON.stringify(simulation.err)
      );

    } else {
      simulationPassed = true;
    }

    if (
      typeof simulation?.unitsConsumed
        === "number"
    ) {
      unitsConsumed =
        simulation.unitsConsumed;
    }

    const walletIndex =
      accountKeys.indexOf(address);

    if (simulationPassed) {
      const preBalances = simulation?.preBalances;
      const postBalances = simulation?.postBalances;

      const validBalances = (values: unknown): values is number[] =>
        Array.isArray(values) &&
        values.length === accountKeys.length &&
        values.every(value =>
          Number.isSafeInteger(value) && value >= 0
        );

      if (
        !validBalances(preBalances) ||
        !validBalances(postBalances)
      ) {
        reasons.push("ATOMIC_BALANCES_UNAVAILABLE");
      } else {
        const preWallet = accountResult?.value?.[walletIndex];
        const postWallet = simulation?.accounts?.[walletIndex];

        if (
          preWallet?.lamports !== preBalances[walletIndex] ||
          postWallet?.lamports !== postBalances[walletIndex]
        ) {
          reasons.push("ATOMIC_WALLET_BALANCE_MISMATCH");
        } else {
          atomicBalanceVerified = true;
        }
      }

      const loaded = simulation?.loadedAddresses;

      if (
        !Array.isArray(loaded?.writable) ||
        !Array.isArray(loaded?.readonly) ||
        JSON.stringify(loaded.writable) !==
          JSON.stringify(resolvedTables.writable) ||
        JSON.stringify(loaded.readonly) !==
          JSON.stringify(resolvedTables.readonly)
      ) {
        reasons.push("SIMULATION_LOADED_ADDRESSES_MISMATCH");
      }
    }

    const postAccount =
      simulation?.accounts?.[walletIndex];

    const snapshotSlot =
      balanceResult?.context?.slot;

    if (
      Number.isSafeInteger(snapshotSlot) &&
      snapshotSlot >= 0
    ) {
      preSlot = snapshotSlot;
    }

    if (atomicBalanceVerified) {
      preSolLamports = String(
        simulation.preBalances[walletIndex]
      );
    }

    if (
      atomicBalanceVerified &&
      postAccount &&
      Number.isSafeInteger(
        postAccount.lamports
      ) &&
      postAccount.lamports >= 0 &&
      postAccount.owner ===
        "11111111111111111111111111111111" &&
      postAccount.executable === false
    ) {
      postSolLamports =
        String(simulation.postBalances[walletIndex]);
    }

    if (
      preSolLamports !== null &&
      postSolLamports !== null
    ) {
      solDeltaLamports = (
        BigInt(postSolLamports) -
        BigInt(preSolLamports)
      ).toString();
    }

    solSnapshotPassed =
      simulationPassed &&
      atomicBalanceVerified &&
      walletPaysFee &&
      preSlot !== null &&
      preSlot === simulationSlot &&
      preSolLamports !== null &&
      postSolLamports !== null;

    if (!solSnapshotPassed) {
      warnings.push(
        "SOL_SNAPSHOT_NOT_VERIFIED"
      );
    }

    if (
      Number.isSafeInteger(
        accountResult?.context?.slot
      )
    ) {
      accountSnapshotSlot =
        accountResult.context.slot;
    }

    if (
      resolvedTables.slot !== null &&
      (
        accountSnapshotSlot === null ||
        accountSnapshotSlot < resolvedTables.slot ||
        simulationSlot === null ||
        simulationSlot < resolvedTables.slot
      )
    ) {
      reasons.push(
        "ADDRESS_TABLE_SNAPSHOT_MISMATCH"
      );
    }

    const preWallet =
      accountResult?.value?.[walletIndex];

    if (
      !preWallet ||
      preWallet.owner !==
        "11111111111111111111111111111111" ||
      preWallet.executable !== false ||
      !Number.isSafeInteger(preWallet.lamports) ||
      String(preWallet.lamports) !== preSolLamports
    ) {
      reasons.push(
        "PRE_WALLET_SNAPSHOT_MISMATCH"
      );
    }

    if (
      !solSnapshotPassed ||
      accountSnapshotSlot !== simulationSlot
    ) {
      reasons.push(
        "ECONOMIC_SNAPSHOT_SLOT_MISMATCH"
      );
    }

    if (!input.mint || !input.minimumOutAmount) {
      reasons.push(
        "ECONOMIC_INPUT_REQUIRED"
      );
    } else if (
      !Array.isArray(accountResult?.value) ||
      !Array.isArray(simulation?.accounts)
    ) {
      reasons.push(
        "TOKEN_SNAPSHOT_UNAVAILABLE"
      );
    } else {
      tokenSnapshot = compareTokenSnapshots({
        address,
        mint: input.mint,
        accountKeys,
        before: accountResult.value,
        after: simulation.accounts,
      });

      reasons.push(...tokenSnapshot.reasons);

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
      }

      if (
        tokenSnapshot.passed &&
        solSnapshotPassed &&
        accountSnapshotSlot === simulationSlot &&
        preSolLamports !== null &&
        postSolLamports !== null &&
        feeLamports !== null &&
        preSlot !== null &&
        simulationSlot !== null
      ) {
        economics = verifyEconomics({
          side: input.side,
          inAmount: input.inAmount,
          minimumOutAmount: input.minimumOutAmount,
          preSolLamports,
          postSolLamports,
          preTokenRaw: tokenSnapshot.preTokenRaw,
          postTokenRaw: tokenSnapshot.postTokenRaw,
          feeLamports,
          preSlot,
          simulationSlot,
        });

        reasons.push(...economics.reasons);
      }
    }

    if (
      input.side === "sell" &&
      simulationPassed &&
      input.minimumOutAmount &&
      preSolLamports !== null &&
      postSolLamports !== null &&
      feeLamports !== null
    ) {
      sellOutput = inspectSellOutput({
        address,
        minimumOutAmount: input.minimumOutAmount,
        preSolLamports,
        postSolLamports,
        feeLamports,
        innerInstructions: simulation?.innerInstructions ?? [],
      });
    }

    if (
      input.side === "sell" &&
      simulationPassed &&
      sellOutput?.candidatePassed
    ) {
      wsolClosure = verifyWsolClosure({
        transaction: input.transaction,
        address,
        accountKeys,
        temporaryAccounts: sellOutput.temporaryAccounts,
      });
    }

    if (
      input.side === "sell" &&
      simulationPassed &&
      atomicBalanceVerified &&
      solSnapshotPassed &&
      accountSnapshotSlot === simulationSlot &&
      sellOutput?.candidatePassed === true &&
      wsolClosure?.passed === true
    ) {
      const temporaryAccounts =
        sellOutput.temporaryAccounts;

      const before = accountResult?.value;
      const after = simulation?.accounts;
      const preBalances = simulation?.preBalances;
      const postBalances = simulation?.postBalances;

      console.log(
        "===== WSOL CLOSURE DIAGNOSTICS =====",
        JSON.stringify({
          candidatePassed: sellOutput.candidatePassed,
          closurePassed: wsolClosure.passed,
          accountCount: accountKeys.length,
          beforeLength: before?.length,
          afterLength: after?.length,
          accounts: temporaryAccounts.map(account => {
            const index = accountKeys.indexOf(account);

            return {
              account,
              index,
              beforeNull: before?.[index] === null,
              afterNull: after?.[index] === null,
              beforeLamports: before?.[index]?.lamports ?? null,
              afterLamports: after?.[index]?.lamports ?? null,
              preBalance: preBalances?.[index],
              postBalance: postBalances?.[index],
              closureFound: wsolClosure?.closedAccounts.includes(account)
            };
          })
        }, null, 2)
      );

      simulatedWsolClosureVerified =
        temporaryAccounts.length > 0 &&
        Array.isArray(before) &&
        Array.isArray(after) &&
        Array.isArray(preBalances) &&
        Array.isArray(postBalances) &&
        before.length === accountKeys.length &&
        after.length === accountKeys.length &&
        preBalances.length === accountKeys.length &&
        postBalances.length === accountKeys.length &&
        temporaryAccounts.every(account => {
          const index = accountKeys.indexOf(account);

          return (
            index >= 0 &&
            account !== address &&
            before[index] === null &&
            (
              after[index] === null ||
              (
                after[index]?.lamports === 0 &&
                after[index]?.executable === false &&
                after[index]?.owner ===
                  "11111111111111111111111111111111" &&
                Array.isArray(after[index]?.data) &&
                after[index].data[0] === "" &&
                after[index].data[1] === "base64"
              )
            ) &&
            preBalances[index] === 0 &&
            postBalances[index] === 0 &&
            wsolClosure?.closedAccounts.includes(account)
          );
        });
    }

    if (
      input.side === "sell" &&
      !simulatedWsolClosureVerified
    ) {
      warnings.push("SIMULATED_WSOL_CLOSURE_NOT_VERIFIED");
    }

    wsolDiagnostics = {
      simulationSlot,
      accountSnapshotSlot,
      atomicBalanceVerified,
      solSnapshotPassed,
      candidatePassed: sellOutput?.candidatePassed ?? false,
      closurePassed: wsolClosure?.passed ?? false,
      accounts: (sellOutput?.temporaryAccounts ?? []).map(account => {
        const index = accountKeys.indexOf(account);
        return {
          account,
          index,
          beforeNull: accountResult?.value?.[index] === null,
          afterNull: simulation?.accounts?.[index] === null,
          afterOwner: simulation?.accounts?.[index]?.owner ?? null,
          afterExecutable: simulation?.accounts?.[index]?.executable ?? null,
          afterDataEmpty:
            simulation?.accounts?.[index]?.data?.[0] === "",
          beforeLamports: accountResult?.value?.[index]?.lamports ?? null,
          afterLamports: simulation?.accounts?.[index]?.lamports ?? null,
          preBalance: simulation?.preBalances?.[index] ?? null,
          postBalance: simulation?.postBalances?.[index] ?? null
        };
      })
    };

    if (!economics?.passed) {
      reasons.push(
        "ECONOMIC_VALIDATION_NOT_PASSED"
      );
    }

    if (!walletPaysFee) {
      warnings.push(
        "EXTERNAL_FEE_PAYER"
      );
    }

  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "SIMULATION_CHECK_FAILED"
    );
  }

  return {
    passed:
      simulationPassed &&
      reasons.length === 0,

    simulationPassed,

    reasons: [...new Set(reasons)],
    warnings: [...new Set(warnings)],

    balanceLamports,
    feeLamports,

    unitsConsumed,
    simulationSlot,

    checkedAt: Date.now(),

    durationMs:
      Date.now() - startedAt,

    heliusRpcRequests: rpcRequests,

    signaturesVerified: false,

    preSolLamports,
    postSolLamports,
    solDeltaLamports,
    preSlot,
    solSnapshotPassed,
    atomicBalanceVerified,
    atomicTokens,
    atomicEconomics,

    atomicEconomicLimitsPassed:
      atomicTokens?.passed === true &&
      atomicEconomics?.passed === true,

    accountAuthoritySlotMatched:
      accountSnapshotSlot !== null &&
      accountSnapshotSlot === simulationSlot,
    simulatedWsolClosureVerified,
    wsolDiagnostics,

    sellOutputSafetyPassed:
      input.side === "sell" &&
      simulatedWsolClosureVerified &&
      sellOutput?.candidatePassed === true &&
      wsolClosure?.passed === true &&
      economics?.passed === true &&
      reasons.length === 0,

    economicBalanceSource: atomicBalanceVerified
      ? "simulation"
      : null,

    tokenSnapshot,
    economics,
    sellOutput,
    wsolClosure,

    sellOutputCandidatePassed:
      sellOutput?.candidatePassed === true &&
      wsolClosure?.passed === true,

    accountSnapshotSlot,

    economicLimitsPassed:
      economics?.passed === true &&
      reasons.length === 0,

    transactionEconomicsVerified: false,

    networkFeesFullyIncluded: false,

    sellabilityVerified: false,

    realTradeExecuted: false,

    version: VERSION,
  };
}
