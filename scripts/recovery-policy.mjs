export function decideRecovery(input) {
  const blocked = (reason) => ({
    action: "retain",
    reason,
    retryAllowed: false
  });

  if (!input || input.integrityVerified !== true) {
    return blocked("ORDER_INTEGRITY_UNVERIFIED");
  }

  if (input.operationLockHeld !== true) {
    return blocked("OPERATION_LOCK_REQUIRED");
  }

  if (input.walletLockExists !== true) {
    return blocked("NO_WALLET_LOCK");
  }

  if (input.walletLockMatches !== true) {
    return blocked("WALLET_LOCK_MISMATCH");
  }

  if (
    input.status === "confirmed" ||
    input.status === "failed"
  ) {
    return {
      action: "release-terminal",
      reason: "TERMINAL_ORDER",
      retryAllowed: false
    };
  }

  if (
    ["prepared", "expired"].includes(input.status) &&
    input.signature === null &&
    input.submittedAt === null &&
    input.confirmedAt === null &&
    input.submitLockExists === false
  ) {
    return {
      action: "expire-before-release",
      reason: "NO_SUBMISSION_EVIDENCE",
      retryAllowed: false
    };
  }

  return blocked("SUBMISSION_STATE_UNCERTAIN");
}
