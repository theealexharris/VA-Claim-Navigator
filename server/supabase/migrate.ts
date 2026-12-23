/**
 * Fail-closed migration runner for the Supabase STAGING database.
 *
 * Usage (only after the owner confirms the staging env is configured):
 *   MIGRATION_ENV=staging ALLOW_STAGING_MIGRATION=true \
 *   DATABASE_URL="<staging DIRECT 5432 connection>" \
 *   npx tsx server/supabase/migrate.ts
 *
 * - Refuses to run unless assertStagingTarget() passes (no production targets).
 * - Uses the DIRECT/session connection for DDL (not the runtime transaction pooler).
 * - Applies version-controlled migrations from ./migrations.
 * This script does NOT import customer records or migrate production auth accounts.
 */
import pg from "pg";
import { readFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { assertStagingTarget } from "./guards";
import { preflightReadOnly } from "./preflight";

async function main() {
  const identity = assertStagingTarget(); // throws fail-closed unless confirmed staging
  await preflightReadOnly(identity);      // read-only verification BEFORE any DDL

  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true },
    max: 1,
  });
  const db = drizzle(pool);
  console.log("[migrate] applying migrations from ./migrations to the STAGING database …");
  await migrate(db, { migrationsFolder: "./migrations" });

  // Apply RLS + privilege lockdown in the SAME run so tables never exist un-protected.
  // The SQL file is one atomic transaction (begin/commit): any failure rolls it back.
  const rlsPath = resolve("migrations/supabase/rls-policies.sql");
  console.log(`[migrate] applying RLS + privilege policies from ${rlsPath} …`);
  await pool.query(readFileSync(rlsPath, "utf8"));

  console.log("[migrate] done. Schema + RLS applied. Synthetic-only; no customer data imported.");
  await pool.end();
}

main().catch((e) => {
  console.error(String(e?.message || e));
  process.exit(1);
});
