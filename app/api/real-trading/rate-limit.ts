type RateState = {
  nextAt: number;
};

const shared = globalThis as typeof globalThis & {
  realTradingJupiterRate?: RateState;
};

const state =
  shared.realTradingJupiterRate ??
  (shared.realTradingJupiterRate = {
    nextAt: 0,
  });

export async function waitForJupiterSlot(
  background = false
) {
  const now = Date.now();
  const scheduled = Math.max(now, state.nextAt);
  const delay = scheduled - now;

  if (delay > (background ? 0 : 3000)) {
    throw new Error("JUPITER_BUSY");
  }

  state.nextAt = scheduled + 1100;

  if (delay > 0) {
    await new Promise<void>((resolve) =>
      setTimeout(resolve, delay)
    );
  }
}
