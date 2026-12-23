/**
 * Fail-closed, ATOMIC migration runner for the Supabase STAGING database.
 *
 * Usage (only after the owner confirms the staging env is configured):
 *   MIGRATION_ENV=staging ALLOW_STAGING_MIGRATION=true \
 *   STAGING_DB_HOST_ALLOWLIST=<ref> STAGING_SUPABASE_PROJECT_REF=<ref> \
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   DATABASE_URL="<staging session pooler 5432>" \
 *   npx tsx server/supabase/migrate.ts
 *
 * - Refuses unless assertStagingTarget() passes (positive identity; no production).
 * - Read-only preflight before any write.
 * - Schema + RLS/privilege policies applied in ONE transaction (all-or-nothing).
 * - Does NOT import customer records or production auth accounts.
 */
import pg from "pg";
import { assertStagingTarget } from "./guards";
import { preflightReadOnly } from "./preflight";
import { composeAtomicStatements, applyAtomic } from "./migrateAtomic";

async function main() {
  const identity = assertStagingTarget({ requirePort: "5432", requireApiTarget: true });
  const snap = await preflightReadOnly(identity);

  // Abort if the database already contains application tables — the atomic apply uses plain
  // CREATE TABLE (no IF NOT EXISTS) and re-running would error+rollback. Re-init requires a
  // fresh/empty staging database (the owner confirmed public tables = 0).
  if (snap.publicTableCount > 0) {
    throw new Error(
      `[migrate] Refusing to run: the target already has ${snap.publicTableCount} public table(s). ` +
      `Atomic migration expects an empty staging database. Reset the staging DB (or use a fresh ` +
      `staging project) before re-running.`,
    );
  }

  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true },
    max: 1,
  });
  const client = await pool.connect();
  try {
    const statements = composeAtomicStatements();
    console.log(`[migrate] applying schema + RLS atomically (${statements.length - 1} statements, one transaction) …`);
    await applyAtomic(client, statements);
    console.log("[migrate] done. Schema + RLS committed together. Synthetic-only; no customer data imported.");
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error(String(e?.message || e));
  process.exit(1);
});
