/**
 * Pure comparison/verification helpers for the live CRUD suite (M8). Kept in a side-effect-free module
 * so they can be unit-tested offline without triggering the live run in testCrudLive.ts.
 */
import { isDeepStrictEqual } from "node:util";

/**
 * Semantic deep equality for a round-tripped nested value (e.g. a jsonb `deployments` array).
 * - IGNORES object-key order (Postgres jsonb returns keys in canonical order), so a correct round-trip
 *   is not reported as a failure.
 * - ENFORCES value + type equality, object nesting, ARRAY order and length, detection of missing/extra
 *   properties, and key-casing differences (a different key name is not equal).
 */
export function nestedValueEquals(actual: unknown, expected: unknown): boolean {
  return isDeepStrictEqual(actual, expected);
}

/**
 * Classify a scoped cleanup as confirmed-removed. A delete error OR a verifying-read error must NOT be
 * treated as success merely because the read returned no row. Removal is confirmed ONLY when the delete
 * succeeded, the verifying read succeeded, and no row remains.
 */
export function isCleanupConfirmed(
  del: { error?: unknown } | null | undefined,
  sel: { error?: unknown; data?: unknown } | null | undefined,
): boolean {
  if (!del || del.error) return false;
  if (!sel || sel.error) return false;
  return !sel.data;
}
