import { expect } from 'bun:test';

export async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!predicate() && performance.now() < deadline) await Bun.sleep(5);
  expect(predicate()).toBe(true);
}

/** Deps override that makes the tool -> thinking status edge synchronous in tests. */
export const SYNC_STATUS_DEPS = { toolEndDebounceMs: 0 } as const;
