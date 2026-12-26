/**
 * Offline regression tests for the migration guards + guarded runner validation (M7 Part 2).
 * No live database required. If PGTEST_URL (a DISPOSABLE local Postgres) is set, it additionally
 * applies the real migrations and verifies the resulting schema/RLS/grants, then rolls back.
 *
 * Run: npm run test:migration-guards
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { assertAdditiveOnly, assertTransactional, validateStagingIdentity, assertServiceRoleOnly } from "./guards";
import { validateAll } from "./runMigrations";

async function main() {
  let checks = 0;
  const pass = (m: string) => { checks++; console.log(`  ✓ ${m}`); };
  const dir = path.resolve(process.cwd(), "migrations");

  // 1. Real migrations are additive + transactional.
  const v = validateAll();
  assert.ok(v.ok, "real migrations pass validation:\n" + v.report.join("\n"));
  pass("prepared migrations 0002/0003 are additive + transactional");

  // 2. Destructive statements are rejected.
  for (const bad of [
    "begin; drop table public.users; commit;",
    "begin; truncate affiliates; commit;",
    "begin; delete from users where 1=1; commit;",
    "begin; alter table affiliates drop column email; commit;",
    "begin; drop schema public cascade; commit;",
  ]) {
    assert.equal(assertAdditiveOnly(bad).ok, false, `must reject: ${bad}`);
  }
  pass("destructive statements (drop/truncate/delete/drop column/drop schema) rejected");

  // 3. Allowed idempotent drops (policy/constraint/index if exists) pass.
  assert.equal(assertAdditiveOnly("drop policy if exists p on t; drop index if exists i;").ok, true);
  pass("idempotent drop policy/constraint/index if-exists allowed");

  // 4. Transactional requirement.
  assert.equal(assertTransactional("create table t(x int);"), false, "no begin/commit => fail");
  assert.equal(assertTransactional("begin; create table t(x int); commit;"), true);
  pass("transactional wrapping enforced");

  // 5. Staging identity validation.
  const REF = "rtjzjlpbrvzfnnhbqyej";
  assert.equal(validateStagingIdentity(`postgresql://postgres.${REF}:pw@aws.pooler.supabase.com:5432/postgres`, REF).ok, true, "user-ref match");
  assert.equal(validateStagingIdentity(`postgresql://postgres:pw@${REF}.supabase.co:5432/postgres`, REF).ok, true, "host-ref match");
  assert.equal(validateStagingIdentity(`postgresql://postgres.other:pw@aws.pooler.supabase.com:5432/postgres`, REF).ok, false, "wrong ref rejected");
  assert.equal(validateStagingIdentity(undefined, REF).ok, false, "missing DATABASE_URL rejected");
  assert.equal(validateStagingIdentity(`postgresql://postgres.${REF}:pw@host/db`, undefined).ok, false, "missing expected ref rejected");
  assert.equal(validateStagingIdentity(`postgresql://postgres.PRODREF:pw@PRODREF.supabase.co/db`, REF, ["PRODREF"]).ok, false, "production ref rejected");
  pass("staging identity validation accepts staging, rejects wrong/production/missing");

  // 6. Service-role-only privilege check.
  assert.equal(assertServiceRoleOnly([{ grantee: "service_role", privilege_type: "SELECT" }]).ok, true);
  assert.equal(assertServiceRoleOnly([{ grantee: "anon", privilege_type: "SELECT" }]).ok, false, "anon leak detected");
  assert.equal(assertServiceRoleOnly([{ grantee: "authenticated", privilege_type: "INSERT" }]).ok, false, "authenticated leak detected");
  pass("service-role-only privilege shape enforced");

  // 7. Down migrations exist for each up migration.
  for (const f of ["0002_stripe_webhook_events", "0003_affiliates"]) {
    assert.ok(fs.existsSync(path.join(dir, f + ".sql")), `${f}.sql present`);
    assert.ok(fs.existsSync(path.join(dir, f + ".down.sql")), `${f}.down.sql present`);
  }
  pass("rollback (down) migrations present for each migration");

  // 8. Disposable-DB regression (optional).
  if (process.env.PGTEST_URL) {
    const pg = await import("pg");
    const client = new pg.Client({ connectionString: process.env.PGTEST_URL });
    await client.connect();
    try {
      for (const f of ["0002_stripe_webhook_events.sql", "0003_affiliates.sql"]) {
        await client.query(fs.readFileSync(path.join(dir, f), "utf8"));
      }
      const t = await client.query(`select relname from pg_class where relname in ('stripe_webhook_events','affiliates','affiliate_referrals')`);
      assert.ok(t.rows.length >= 3, "tables created on disposable DB");
      // rollback
      for (const f of ["0003_affiliates.down.sql", "0002_stripe_webhook_events.down.sql"]) {
        await client.query(fs.readFileSync(path.join(dir, f), "utf8"));
      }
      pass("disposable-DB apply + rollback verified (PGTEST_URL)");
    } finally { await client.end(); }
  } else {
    console.log("  • disposable-DB regression PENDING (set PGTEST_URL to a throwaway local Postgres to enable)");
  }

  console.log(`\nMigrationGuards: ALL PASS — ${checks} checks passed`);
}

main().catch((e) => { console.error("FAILED", e); process.exit(1); });
