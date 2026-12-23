/**
 * Guarded STAGING permission repair — applies ONLY the Data API role grants to the EXISTING staging
 * database. Does NOT migrate, seed, reset, or alter data/RLS. Fail-closed + read-only preflight.
 *
 * Runs the grant block (single source of truth: the __GRANTS_BEGIN__..__GRANTS_END__ section of
 * migrations/supabase/staging-permission-repair.sql) inside ONE transaction, with read-only
 * privilege diagnostics printed BEFORE and AFTER.
 *
 * Usage:
 *   MIGRATION_ENV=staging ALLOW_STAGING_MIGRATION=true \
 *   STAGING_DB_HOST_ALLOWLIST=<ref> STAGING_SUPABASE_PROJECT_REF=<ref> \
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   DATABASE_URL="<staging session pooler 5432>" \
 *   npx tsx server/supabase/repair-permissions.ts
 */
import pg from "pg";
import { readFileSync } from "fs";
import { resolve } from "path";
import { assertStagingTarget } from "./guards";
import { preflightReadOnly } from "./preflight";

const DIAG_SQL = `
  select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as privs
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('service_role','authenticated','anon')
  group by grantee, table_name order by grantee, table_name
`;

function grantsBlock(): string {
  const sql = readFileSync(resolve("migrations/supabase/staging-permission-repair.sql"), "utf8");
  const m = sql.match(/-- __GRANTS_BEGIN__([\s\S]*?)-- __GRANTS_END__/);
  if (!m) throw new Error("[repair] Could not locate __GRANTS_BEGIN__/__GRANTS_END__ block.");
  return m[1].trim();
}

async function diag(client: pg.PoolClient, phase: string) {
  const { rows } = await client.query(DIAG_SQL);
  console.log(`\n=== privilege diagnostics (${phase}) — ${rows.length} grant rows ===`);
  for (const r of rows) console.log(`  ${r.grantee.padEnd(14)} ${String(r.table_name).padEnd(20)} ${r.privs}`);
}

async function main() {
  const identity = assertStagingTarget({ requirePort: "5432", requireApiTarget: true });
  await preflightReadOnly(identity);

  const block = grantsBlock();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: true }, max: 1 });
  const client = await pool.connect();
  try {
    await diag(client, "BEFORE");
    console.log("\n[repair] applying Data API role grants in one transaction …");
    await client.query("BEGIN");
    try {
      await client.query(block);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    }
    await diag(client, "AFTER");
    console.log("\n[repair] done. Grants applied; RLS policies and column restrictions unchanged.");
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
