/**
 * Atomic staging migration: applies the schema AND the RLS/privilege policies inside ONE
 * database transaction. If RLS installation fails, the CREATE TABLE statements roll back too,
 * so newly created tables can never be left exposed or partially initialized.
 *
 * The SQL composition and transaction control are separated from the DB driver so they can be
 * unit-tested with failure injection (see testMigrateAtomic.ts) without a real database.
 */
import { readFileSync } from "fs";
import { resolve } from "path";

export const RLS_MARKER = "-- __RLS_SECTION__";

/** Minimal query runner interface (satisfied by a pg.PoolClient). */
export interface SqlRunner {
  query(sql: string): Promise<unknown>;
}

/** Build the ordered statement list: schema first, then RLS/privilege policies. */
export function composeAtomicStatements(): string[] {
  const schema = readFileSync(resolve("migrations/0000_supabase_baseline.sql"), "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);

  // RLS file is itself wrapped in begin/commit for standalone psql use; strip those here
  // because we run everything inside ONE outer transaction.
  const rlsRaw = readFileSync(resolve("migrations/supabase/rls-policies.sql"), "utf8");
  const rls = rlsRaw
    .replace(/^\s*begin\s*;/im, "")
    .replace(/commit\s*;\s*$/im, "")
    .trim();

  return [...schema, RLS_MARKER, rls];
}

/**
 * Apply the statements atomically: BEGIN → all statements → COMMIT. Any error triggers ROLLBACK
 * and is rethrown. Returns nothing; throws on failure (fail-closed).
 */
export async function applyAtomic(runner: SqlRunner, statements: string[]): Promise<void> {
  await runner.query("BEGIN");
  try {
    for (const stmt of statements) {
      if (stmt === RLS_MARKER) continue; // marker only; not executable SQL
      await runner.query(stmt);
    }
    await runner.query("COMMIT");
  } catch (err) {
    try { await runner.query("ROLLBACK"); } catch { /* ignore rollback error */ }
    throw err;
  }
}
