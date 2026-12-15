/** Small async utilities for E2E tests. */

export class FatalPollError extends Error {}

/**
 * Polls `probe` until it returns a non-undefined value. `probe` may throw FatalPollError to stop at
 * once (e.g. an upload row went to "error"); other exceptions are retried until the timeout.
 */
export async function pollUntil<T>(
  probe: () => Promise<T | undefined>,
  {
    timeout = 60_000,
    interval = 250,
    message = 'condition'
  }: { timeout?: number; interval?: number; message?: string } = {}
): Promise<T> {
  const deadline = Date.now() + timeout
  let lastError: unknown

  for (;;) {
    try {
      const v = await probe()

      if (v !== undefined) {
        return v
      }

      lastError = undefined
    } catch (err) {
      if (err instanceof FatalPollError) {
        throw err
      }

      lastError = err
    }

    if (Date.now() > deadline) {
      const detail =
        lastError instanceof Error ? ` (last error: ${lastError.message})` : ''

      throw new Error(
        `timed out after ${timeout} ms waiting for ${message}${detail}`
      )
    }

    await sleep(interval)
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Escapes a string for use inside a double-quoted CSS attribute selector value. */
export function cssString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ')}"`
}

/** 1..n */
export function range1(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i + 1)
}
