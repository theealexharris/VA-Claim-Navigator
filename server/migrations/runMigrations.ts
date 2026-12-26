/**
 * Guarded migration runner (M7 Part 2) — DRY-RUN BY DEFAULT.
 *
 * Applies the PREPARED additive migrations to the EXISTING Supabase STAGING project only, with layered
 * safety. It NEVER runs against the owner's project without all of: --apply, MIGRATION_CONFIRM=APPLY_STAGING,
 * a valid STAGING_SUPABASE_PROJECT_REF, and a DATABASE_URL whose project ref matches staging (and is not a
 * production ref). It performs additive-only + transactional validation, captures BEFORE/AFTER schema and
 * privilege snapshots, and verifies the sensitive tables are service-role only. Rollback via companion
 * *.down.sql with --rollback.
 *
 * Usage:
 *   npm run migrate:dry                      # validate + print plan only (no DB writes)
 *   MIGRATION_CONFIRM=APPLY_STAGING \
 *     STAGING_SUPABASE_PROJECT_REF=<ref> \
 *     DATABASE_URL=<staging pooler> \
 *     npx tsx server/migrations/runMigrations.ts --apply      # apply (owner-run, staging only)
 *   ... --rollback                           # run the down migrations
 *
 * This file performs NO action at import; it only runs from the CLI entrypoint below.
 */
import fs from "node:fs";
import path from "node:path";
import { assertAdditiveOnly, assertTransactional, validateStagingIdentity, assertServiceRoleOnly } from "./guards";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "migrations");
const FILES = ["0002_stripe_webhook_events.sql", "0003_affiliates.sql"];
const SENSITIVE_TABLES = ["stripe_webhook_events", "affiliates", "affiliate_clicks", "affiliate_referrals"];
// Production project ref is intentionally NOT hard-coded here; pass via PRODUCTION_SUPABASE_PROJECT_REFS (comma-sep).
const PRODUCTION_REFS = (process.env.PRODUCTION_SUPABASE_PROJECT_REFS || "").split(",").map((s) => s.trim()).filter(Boolean);

function read(file: string): string { return fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"); }

export function validateAll(): { ok: boolean; report: string[] } {
  const report: string[] = [];
  let ok = true;
  for (const f of FILES) {
    const sql = read(f);
    const add = assertAdditiveOnly(sql);
    const tx = assertTransactional(sql);
    report.push(`${f}: additive=${add.ok ? "OK" : "VIOLATION"} transactional=${tx ? "OK" : "MISSING"}`);
    if (!add.ok) { ok = false; add.violations.forEach((v) => report.push(`    ✗ destructive: ${v}`)); }
    if (!tx) { ok = false; report.push("    ✗ not wrapped in begin/commit"); }
  }
  return { ok, report };
}

async function snapshot(client: any) {
  const cols = await client.query(
    `select table_name, column_name, data_type from information_schema.columns
      where table_schema='public' and table_name = any($1) order by table_name, ordinal_position`, [SENSITIVE_TABLES]);
  const grants = await client.query(
    `select table_name, grantee, privilege_type from information_schema.role_table_grants
      where table_schema='public' and table_name = any($1) order by table_name, grantee`, [SENSITIVE_TABLES]);
  const rls = await client.query(
    `select relname, relrowsecurity from pg_class where relname = any($1)`, [SENSITIVE_TABLES]);
  return { cols: cols.rows, grants: grants.rows, rls: rls.rows };
}

async function runSql(client: any, sql: string) {
  // Each migration file wraps its own begin/commit; run as a single multi-statement query.
  await client.query(sql);
}

async function main() {
  const apply = process.argv.includes("--apply");
  const rollback = process.argv.includes("--rollback");
  const mode = rollback ? "ROLLBACK" : apply ? "APPLY" : "DRY-RUN";
  console.log(`\n=== Guarded migration runner — mode: ${mode} ===\n`);

  // 1. Static validation (always).
  const v = validateAll();
  v.report.forEach((l) => console.log("  " + l));
  if (!v.ok) { console.error("\nABORT: migration files failed additive/transactional validation."); process.exit(1); }
  console.log("  ✓ All migrations are additive + transactional.\n");

  if (mode === "DRY-RUN") {
    console.log("DRY-RUN complete — no database connection opened, no changes made.");
    console.log("To apply (owner-run, staging only): set MIGRATION_CONFIRM=APPLY_STAGING, STAGING_SUPABASE_PROJECT_REF,");
    console.log("DATABASE_URL (staging pooler), then re-run with --apply.");
    return;
  }

  // 2. Hard gates for any DB write.
  if (process.env.MIGRATION_CONFIRM !== "APPLY_STAGING") {
    console.error("ABORT: MIGRATION_CONFIRM must equal 'APPLY_STAGING' to touch a database."); process.exit(1);
  }
  const ident = validateStagingIdentity(process.env.DATABASE_URL, process.env.STAGING_SUPABASE_PROJECT_REF, PRODUCTION_REFS);
  console.log(`  identity: ${ident.reason}`);
  if (!ident.ok) { console.error("ABORT: staging identity validation failed."); process.exit(1); }

  // 3. Connect (pg is a project dependency).
  const pg = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    console.log("\n-- BEFORE snapshot --");
    const before = await snapshot(client);
    console.log(`  tables with columns: ${new Set(before.cols.map((c: any) => c.table_name)).size}; grant rows: ${before.grants.length}`);

    const files = rollback ? FILES.map((f) => f.replace(/\.sql$/, ".down.sql")).reverse() : FILES;
    for (const f of files) {
      const p = path.join(MIGRATIONS_DIR, f);
      if (!fs.existsSync(p)) { console.error(`ABORT: missing ${f}`); process.exit(1); }
      const sql = fs.readFileSync(p, "utf8");
      if (!rollback) {
        const add = assertAdditiveOnly(sql);
        if (!add.ok) { console.error(`ABORT: ${f} is destructive.`); process.exit(1); }
      }
      console.log(`  applying ${f} ...`);
      await runSql(client, sql);
    }

    console.log("\n-- AFTER snapshot --");
    const after = await snapshot(client);
    const present = new Set(after.rls.map((r: any) => r.relname));
    const rlsOn = after.rls.filter((r: any) => r.relrowsecurity).map((r: any) => r.relname);

    if (!rollback) {
      // Verify presence, RLS, and service-role-only privileges.
      for (const t of SENSITIVE_TABLES) {
        if (!present.has(t)) { console.error(`  ✗ table ${t} missing after apply`); process.exit(1); }
        if (!rlsOn.includes(t)) { console.error(`  ✗ RLS not enabled on ${t}`); process.exit(1); }
        const grantsForT = after.grants.filter((g: any) => g.table_name === t);
        const svc = assertServiceRoleOnly(grantsForT);
        if (!svc.ok) { console.error(`  ✗ ${t} leaks privileges to: ${svc.leaked.join(", ")}`); process.exit(1); }
        console.log(`  ✓ ${t}: present, RLS on, service-role only`);
      }
    }
    console.log(`\n${mode} complete.`);
  } finally {
    await client.end();
  }
}

// CLI entrypoint only.
if (process.argv[1] && process.argv[1].includes("runMigrations")) {
  main().catch((e) => { console.error("Migration runner error:", e?.message || e); process.exit(1); });
}
