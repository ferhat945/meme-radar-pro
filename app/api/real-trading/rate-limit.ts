type RateState = {
  nextAt: number;
  foregroundPending?: number;
  cooldownUntil?: number;
};

const shared = globalThis as typeof globalThis & {
  realTradingJupiterRate?: RateState;
};

const state =
  shared.realTradingJupiterRate ??
  (shared.realTradingJupiterRate = {
    nextAt: 0,
    foregroundPending: 0,
    cooldownUntil: 0,
  });

const MIN_INTERVAL = 1100;
const MAX_FOREGROUND_WAIT = 3000;

function sleep(ms: number) {
  return new Promise<void>((resolve) =>
    setTimeout(resolve, ms)
  );
}

export function reportJupiterRateLimit(
  retryAfter?: string | null
) {
  let delay = 5000;

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds) && seconds >= 0) {
      delay = Math.max(5000, seconds * 1000);
    } else {
      const date = Date.parse(retryAfter);

      if (Number.isFinite(date)) {
        delay = Math.max(5000, date - Date.now());
      }
    }
  }

  state.cooldownUntil = Math.max(
    state.cooldownUntil ?? 0,
    Date.now() + delay
  );
}

export async function waitForJupiterSlot(
  background = false
) {
  if (background) {
    const now = Date.now();

    if (
      (state.foregroundPending ?? 0) > 0 ||
      now < state.nextAt ||
      now < (state.cooldownUntil ?? 0)
    ) {
      throw new Error("JUPITER_BUSY");
    }

    state.nextAt = now + MIN_INTERVAL;
    return;
  }

  state.foregroundPending =
    (state.foregroundPending ?? 0) + 1;

  const deadline =
    Date.now() + MAX_FOREGROUND_WAIT;

  try {
    while (true) {
      const now = Date.now();

      const availableAt = Math.max(
        state.nextAt,
        state.cooldownUntil ?? 0
      );

      if (availableAt <= now) {
        state.nextAt = now + MIN_INTERVAL;
        return;
      }

      if (
        availableAt > deadline ||
        now >= deadline
      ) {
        throw new Error("JUPITER_BUSY");
      }

      await sleep(
        Math.min(
          100,
          Math.max(1, availableAt - now)
        )
      );
    }
  } finally {
    state.foregroundPending = Math.max(
      0,
      (state.foregroundPending ?? 1) - 1
    );
  }
}
