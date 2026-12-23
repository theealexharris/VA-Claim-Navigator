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
import { pathToFileURL } from "url";
import { assertStagingTarget } from "./guards";
import { preflightReadOnly } from "./preflight";

const DIAG_SQL = `
  select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as privs
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('service_role','authenticated','anon','PUBLIC')
  group by grantee, table_name order by grantee, table_name
`;

// Effective privileges (resolves inherited/PUBLIC grants, which role_table_grants does not).
const EFFECTIVE_SQL = `
  select r.rolname as role, t.rel as table_name, t.priv,
         has_table_privilege(r.rolname, 'public.'||t.rel, t.priv) as allowed
  from (values ('service_role'),('authenticated'),('anon')) r(rolname)
  cross join (values
    ('users','SELECT'),('users','INSERT'),('users','UPDATE'),('users','DELETE'),
    ('service_history','SELECT'),('service_history','INSERT'),
    ('referrals','SELECT'),('referrals','DELETE'),('referrals','TRUNCATE'),
    ('site_stats','SELECT'),
    ('documents','SELECT'),('documents','TRIGGER'),('documents','REFERENCES')
  ) t(rel, priv)
  order by r.rolname, t.rel, t.priv
`;

// Column-level grants on the privilege-restricted tables (confirms column locks survive the repair).
const COLUMN_SQL = `
  select grantee, table_name, column_name, privilege_type
  from information_schema.role_column_grants
  where table_schema = 'public' and grantee in ('authenticated')
    and table_name in ('users','referrals')
  order by table_name, privilege_type, column_name
`;

export function extractGrantsBlock(sql: string): string {
  // Capture only the lines BETWEEN the marker lines. The `.*` consumes any trailing text on the
  // BEGIN marker line (e.g. an inline comment) so it can never leak into the executed SQL — the
  // original bug fed "(single source of truth...)" to Postgres because the capture started
  // mid-comment-line. We also drop whole-line SQL comments defensively.
  const m = sql.match(/^[^\n]*__GRANTS_BEGIN__[^\n]*\n([\s\S]*?)\n[^\n]*__GRANTS_END__/m);
  if (!m) throw new Error("[repair] Could not locate __GRANTS_BEGIN__/__GRANTS_END__ block.");
  const block = m[1]
    .split("\n")
    .filter((line) => !/^\s*--/.test(line)) // strip comment-only lines
    .join("\n")
    .trim();
  if (!/^(grant|revoke|alter)\b/i.test(block)) {
    throw new Error(`[repair] Extracted grants block does not begin with a GRANT/REVOKE/ALTER statement: "${block.slice(0, 40)}"`);
  }
  return block;
}

function grantsBlock(): string {
  const sql = readFileSync(resolve("migrations/supabase/staging-permission-repair.sql"), "utf8");
  return extractGrantsBlock(sql);
}

async function diag(client: pg.PoolClient, phase: string) {
  const { rows } = await client.query(DIAG_SQL);
  console.log(`\n=== privilege diagnostics (${phase}) — ${rows.length} direct grant rows ===`);
  for (const r of rows) console.log(`  ${String(r.grantee).padEnd(14)} ${String(r.table_name).padEnd(20)} ${r.privs}`);

  const eff = await client.query(EFFECTIVE_SQL);
  console.log(`  -- effective privileges (has_table_privilege; resolves inherited/PUBLIC) --`);
  for (const r of eff.rows) {
    console.log(`  ${String(r.role).padEnd(14)} ${String(r.table_name).padEnd(16)} ${String(r.priv).padEnd(10)} ${r.allowed ? "ALLOW" : "deny"}`);
  }

  const cols = await client.query(COLUMN_SQL);
  console.log(`  -- authenticated column grants on users/referrals (${cols.rows.length}) --`);
  for (const r of cols.rows) {
    console.log(`  ${String(r.table_name).padEnd(12)} ${String(r.privilege_type).padEnd(8)} ${r.column_name}`);
  }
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

/**
 * True when this module is the process entry point (run directly), false when imported by a test.
 * Uses pathToFileURL() for correct cross-platform comparison — a hand-built `file://${argv[1]}` URL
 * mishandles Windows paths (backslashes, spaces, drive letters), which would make the CLI silently
 * no-op on the owner's machine. Exported so tests can assert the detection logic.
 */
export function isDirectInvocation(
  moduleUrl: string = import.meta.url,
  entryPath: string | undefined = process.argv[1],
): boolean {
  if (!entryPath) return false;
  return moduleUrl === pathToFileURL(entryPath).href;
}

if (isDirectInvocation()) {
  main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
}
