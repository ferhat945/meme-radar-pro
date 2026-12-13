import { PublicKey, VersionedTransaction } from "@solana/web3.js";

const SPL_TOKEN =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

type ClosureInput = {
  transaction: string;
  address: string;
  accountKeys: string[];
  temporaryAccounts: string[];
};

export function verifyWsolClosure(input: ClosureInput) {
  const reasons: string[] = [];
  const closedAccounts = new Set<string>();

  try {
    const address = new PublicKey(input.address).toString();

    if (address !== input.address) {
      throw new Error("INVALID_WALLET_ADDRESS");
    }

    if (
      !input.transaction ||
      input.transaction.length > 10000
    ) {
      throw new Error("INVALID_TRANSACTION");
    }

    const tx = VersionedTransaction.deserialize(
      Buffer.from(input.transaction, "base64")
    );

    const message = tx.message;

    const staticKeys = message.staticAccountKeys.map(
      key => key.toString()
    );

    if (
      staticKeys[0] !== address ||
      message.header.numRequiredSignatures !== 1
    ) {
      throw new Error("INVALID_SIGNER_LAYOUT");
    }

    if (
      input.accountKeys.length < staticKeys.length ||
      new Set(input.accountKeys).size !==
        input.accountKeys.length ||
      staticKeys.some(
        (key, index) => input.accountKeys[index] !== key
      )
    ) {
      throw new Error("ACCOUNT_KEY_MISMATCH");
    }

    const temporary = new Set(input.temporaryAccounts);

    if (temporary.size === 0) {
      throw new Error("WSOL_ACCOUNT_MISSING");
    }

    for (const account of temporary) {
      if (
        account === address ||
        !input.accountKeys.includes(account)
      ) {
        throw new Error("INVALID_TEMPORARY_ACCOUNT");
      }
    }

    for (const instruction of message.compiledInstructions) {
      const program =
        input.accountKeys[instruction.programIdIndex];

      if (!program) {
        throw new Error("INVALID_PROGRAM_INDEX");
      }

      if (program !== SPL_TOKEN) {
        continue;
      }

      const data = Buffer.from(instruction.data);

      // SPL Token CloseAccount instruction.
      if (data.length !== 1 || data[0] !== 9) {
        continue;
      }

      const indexes = Array.from(
        instruction.accountKeyIndexes
      );

      if (indexes.length !== 3) {
        throw new Error("INVALID_CLOSE_ACCOUNT_LAYOUT");
      }

      const account = input.accountKeys[indexes[0]];
      const destination = input.accountKeys[indexes[1]];
      const authority = input.accountKeys[indexes[2]];

      if (!temporary.has(account)) {
        continue;
      }

      if (
        destination !== address ||
        authority !== address
      ) {
        reasons.push("UNSAFE_WSOL_CLOSE_DESTINATION");
        continue;
      }

      if (closedAccounts.has(account)) {
        reasons.push("DUPLICATE_WSOL_CLOSE");
        continue;
      }

      closedAccounts.add(account);
    }

    for (const account of temporary) {
      if (!closedAccounts.has(account)) {
        reasons.push("WSOL_CLOSE_INSTRUCTION_MISSING");
      }
    }
  } catch (error) {
    reasons.push(
      error instanceof Error
        ? error.message
        : "WSOL_CLOSURE_CHECK_FAILED"
    );
  }

  return {
    passed: reasons.length === 0,
    reasons: [...new Set(reasons)],
    closedAccounts: [...closedAccounts],
    closureInstructionVerified: reasons.length === 0,
    actualClosureVerified: false,
    realTradeExecuted: false,
    version: "1.0.0",
  };
}
