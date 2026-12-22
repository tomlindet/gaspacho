// Explicit Result union for expected backend failures and invariant assert helper.

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E }

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value }
}

export function err<E>(error: E): Result<never, E> {
  return { error, ok: false }
}

export function assert(condition: unknown, reason: string): asserts condition {
  if (!condition) {
    throw new Error(`Invariant failed: ${reason}`)
  }
}
