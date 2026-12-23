/**
 * Tests for the fail-closed staging migration guard. Run: npx tsx server/supabase/testGuards.ts
 * No database connection — pure logic.
 */
import { evaluateStagingTarget } from "./guards";

let fail = 0;
const ok = (n: string, c: boolean) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) fail++; };

const base = {
  MIGRATION_ENV: "staging",
  ALLOW_STAGING_MIGRATION: "true",
  DATABASE_URL: "postgresql://user:pw@db.stagingproj.supabase.co:6543/postgres",
} as NodeJS.ProcessEnv;

ok("valid staging target passes", evaluateStagingTarget(base).ok === true);
ok("missing MIGRATION_ENV fails", evaluateStagingTarget({ ...base, MIGRATION_ENV: "" }).ok === false);
ok("missing ALLOW flag fails", evaluateStagingTarget({ ...base, ALLOW_STAGING_MIGRATION: "" }).ok === false);
ok("missing DATABASE_URL fails", evaluateStagingTarget({ ...base, DATABASE_URL: "" }).ok === false);
ok("prod marker 'production' fails", evaluateStagingTarget({ ...base, DATABASE_URL: "postgresql://u:p@db.production.supabase.co:6543/postgres" }).ok === false);
ok("prod marker 'vaclaimnavigator.com' fails", evaluateStagingTarget({ ...base, DATABASE_URL: "postgresql://u:p@vaclaimnavigator.com:5432/postgres" }).ok === false);
ok("allowlist mismatch fails", evaluateStagingTarget({ ...base, STAGING_DB_HOST_ALLOWLIST: "stagingproj-ONLY" }).ok === false);
ok("allowlist match passes", evaluateStagingTarget({ ...base, STAGING_DB_HOST_ALLOWLIST: "stagingproj" }).ok === true);

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURE(S)`);
process.exit(fail === 0 ? 0 : 1);
