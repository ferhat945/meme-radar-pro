"use client";

import {
  signJupiterTransaction,
} from "./realTradingSigner";

type PreparedExecution = {
  orderId: string;
  address: string;
  transaction: string;
  expiresAt: number;
};

type ExecutionResult = {
  success: boolean;
  status: string;
  signature: string | null;
  error: string | null;
  blockchainConfirmed: boolean;
  retryAllowed: false;
};

let executionInProgress = false;

function unknownResult(
  error: string
): ExecutionResult {
  return {
    success: false,
    status: "unknown",
    signature: null,
    error,
    blockchainConfirmed: false,
    retryAllowed: false,
  };
}

export async function signAndExecuteOrder(
  input: PreparedExecution
): Promise<ExecutionResult> {

  if (executionInProgress) {
    throw new Error(
      "EXECUTION_ALREADY_IN_PROGRESS"
    );
  }

  executionInProgress = true;

  let submissionStarted = false;

  try {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(input.orderId)
    ) {
      throw new Error("INVALID_ORDER_ID");
    }

    if (
      !Number.isSafeInteger(input.expiresAt) ||
      Date.now() >= input.expiresAt
    ) {
      throw new Error("ORDER_EXPIRED");
    }

    const signedTransaction =
      await signJupiterTransaction(
        input.transaction,
        input.address
      );

    if (Date.now() >= input.expiresAt) {
      throw new Error(
        "ORDER_EXPIRED_AFTER_SIGNING"
      );
    }

    submissionStarted = true;

    const response = await fetch(
      "/api/real-trading/execute",
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
        },

        body: JSON.stringify({
          orderId: input.orderId,
          signedTransaction,
        }),

        cache: "no-store",

        signal: AbortSignal.timeout(90000),
      }
    );

    const data = await response.json();

    if (
      !data ||
      typeof data !== "object"
    ) {
      return unknownResult(
        "INVALID_EXECUTION_RESPONSE"
      );
    }

    const signature =
      typeof data.signature === "string" &&
      /^[1-9A-HJ-NP-Za-km-z]{64,88}$/
        .test(data.signature)
        ? data.signature
        : null;

    const confirmed =
      response.ok &&
      data.success === true &&
      data.status === "confirmed" &&
      data.blockchainConfirmed === true &&
      signature !== null &&
      data.order?.id === input.orderId &&
      data.order?.address === input.address;

    if (confirmed) {
      return {
        success: true,
        status: "confirmed",
        signature,
        error: null,
        blockchainConfirmed: true,
        retryAllowed: false,
      };
    }

    if (
      data.error === "REAL_TRADING_DISABLED"
    ) {
      return {
        success: false,
        status: "disabled",
        signature: null,
        error: "REAL_TRADING_DISABLED",
        blockchainConfirmed: false,
        retryAllowed: false,
      };
    }

    return {
      success: false,

      status:
        ["pending", "unknown", "submitting"]
          .includes(data.status)
          ? data.status
          : "unverified",

      signature,

      error:
        typeof data.error === "string"
          ? data.error
          : "EXECUTION_NOT_CONFIRMED",

      blockchainConfirmed: false,

      retryAllowed: false,
    };

  } catch (error) {

    if (submissionStarted) {
      return unknownResult(
        "SUBMISSION_RESULT_UNKNOWN"
      );
    }

    throw error;

  } finally {
    executionInProgress = false;
  }
}

export function describeExecutionResult(
  result: ExecutionResult
): string {

  if (result.blockchainConfirmed) {
    return (
      "İşlem blockchain üzerinde kesinleşti. " +
      "İmza: " +
      result.signature
    );
  }

  if (result.status === "disabled") {
    return (
      "Gerçek gönderim kapalı. " +
      "İşlem blockchain ağına gönderilmedi."
    );
  }

  return (
    "İşlem sonucu doğrulanamadı. " +
    "Tekrar gönderme. İşlem kurtarma " +
    "panelinden durumunu kontrol et. " +
    (result.error ?? "") +
    (
      result.signature
        ? " İmza: " + result.signature
        : ""
    )
  );
}