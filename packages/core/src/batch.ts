/** The most ids one bulk request may carry when the host does not say. */
export const DEFAULT_MAX_BATCH_SIZE = 100
/** The ceiling a host may raise `maxBatchSize` to. */
export const HARD_MAX_BATCH_SIZE = 500

/**
 * Checks a host's `maxBatchSize` at construction and returns the one to use.
 * Each id in a bulk request costs a few sequential queries, so the default
 * stays small enough for a serverless request; a host can lower it further
 * (for example on Workers) or raise it up to {@link HARD_MAX_BATCH_SIZE}.
 */
export function resolveMaxBatchSize(value: number | undefined, addon: string): number {
  if (value === undefined) return DEFAULT_MAX_BATCH_SIZE
  if (!Number.isInteger(value) || value < 1 || value > HARD_MAX_BATCH_SIZE) {
    throw new Error(
      `${addon}: maxBatchSize must be an integer from 1 to ${HARD_MAX_BATCH_SIZE}, got ${String(value)}`,
    )
  }
  return value
}
