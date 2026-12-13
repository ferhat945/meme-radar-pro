const SPL_TOKEN =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

const WSOL =
  "So11111111111111111111111111111111111111112";

type Transfer = {
  programId?: string;
  parsed?: {
    type?: string;
    info?: {
      account?: string;
      owner?: string;
      mint?: string;
      source?: string;
      destination?: string;
      amount?: string;
      tokenAmount?: {
        amount?: string;
        decimals?: number;
      };
    };
  };
};

type Input = {
  address: string;
  minimumOutAmount: string;
  preSolLamports: string;
  postSolLamports: string;
  feeLamports: string;
  innerInstructions: {
    index: number;
    instructions: Transfer[];
  }[];
};

function amount(value: unknown): bigint {
  if (
    typeof value !== "string" ||
    !/^[0-9]{1,20}$/.test(value)
  ) {
    throw new Error("INVALID_AMOUNT");
  }

  const result = BigInt(value);

  if (result > BigInt("18446744073709551615")) {
    throw new Error("AMOUNT_OVERFLOW");
  }

  return result;
}

export function inspectSellOutput(input: Input) {
  const reasons: string[] = [];
  const accounts = new Set<string>();

  let received = BigInt(0);
  let net = BigInt(0);
  let fee = BigInt(0);

  try {
    const minimum = amount(input.minimumOutAmount);

    fee = amount(input.feeLamports);

    net =
      amount(input.postSolLamports) -
      amount(input.preSolLamports);

    if (minimum === BigInt(0)) {
      throw new Error("INVALID_MINIMUM_OUTPUT");
    }

    if (!Array.isArray(input.innerInstructions)) {
      throw new Error("INNER_INSTRUCTIONS_MISSING");
    }

    const groups = [...input.innerInstructions]
      .sort((a, b) => a.index - b.index);

    if (
      groups.some(group =>
        !Number.isSafeInteger(group.index) ||
        group.index < 0 ||
        !Array.isArray(group.instructions)
      ) ||
      new Set(groups.map(group => group.index)).size !==
        groups.length
    ) {
      throw new Error("INVALID_INSTRUCTION_GROUPS");
    }

    for (const group of groups) {
      for (const instruction of group.instructions) {
        if (instruction.programId !== SPL_TOKEN) {
          continue;
        }

        const type = instruction.parsed?.type;
        const info = instruction.parsed?.info;

        if (!info) {
          continue;
        }

        if (
          type === "initializeAccount3" ||
          type === "initializeAccount2" ||
          type === "initializeAccount"
        ) {
          if (
            info.owner === input.address &&
            info.mint === WSOL &&
            info.account
          ) {
            accounts.add(info.account);
          }
        }

        if (
          type === "transfer" ||
          type === "transferChecked"
        ) {
          const incoming =
            accounts.has(info.destination ?? "");

          const outgoing =
            accounts.has(info.source ?? "");

          if (incoming === outgoing) {
            continue;
          }

          if (
            type === "transferChecked" &&
            (
              info.mint !== WSOL ||
              info.tokenAmount?.decimals !== 9
            )
          ) {
            throw new Error("INVALID_WSOL_TRANSFER");
          }

          const transferred = amount(
            type === "transferChecked"
              ? info.tokenAmount?.amount
              : info.amount
          );

          received += incoming
            ? transferred
            : -transferred;
        }
      }
    }

    if (accounts.size === 0) {
      reasons.push("WSOL_ACCOUNT_NOT_IDENTIFIED");
    }

    if (received < minimum) {
      reasons.push("WSOL_OUTPUT_BELOW_MINIMUM");
    }

    if (fee >= minimum) {
      reasons.push("SELL_FEE_TOO_HIGH");
    }

    if (net <= BigInt(0)) {
      reasons.push("NO_POSITIVE_SOL_RECEIVED");
    }

    if (received !== net + fee) {
      reasons.push("SELL_CASH_FLOW_MISMATCH");
    }
  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "SELL_OUTPUT_CHECK_FAILED"
    );
  }

  return {
    candidatePassed: reasons.length === 0,
    reasons: [...new Set(reasons)],
    observedWsolOutputLamports: received.toString(),
    netWalletLamports: net.toString(),
    feeLamports: fee.toString(),
    temporaryAccounts: [...accounts],
    accountClosureVerified: false,
    grossSwapOutputVerified: false,
    realTradeExecuted: false,
    version: "1.0.0",
  };
}
