/**
 * Tests for the fail-closed staging migration guard. Run: npx tsx server/supabase/testGuards.ts
 * No database connection — pure logic.
 */
import { evaluateStagingTarget } from "./guards";

let fail = 0;
const ok = (n: string, c: boolean) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) fail++; };

const REF = "rtjzjlpbrvzfnnhbqyej";
// A fully valid staging target: session pooler, username postgres.<ref>, pooler host, allowlist + ref set.
const base = {
  MIGRATION_ENV: "staging",
  ALLOW_STAGING_MIGRATION: "true",
  DATABASE_URL: `postgresql://postgres.${REF}:pw@aws-0-us-east-2.pooler.supabase.com:5432/postgres`,
  STAGING_DB_HOST_ALLOWLIST: REF,
  STAGING_SUPABASE_PROJECT_REF: REF,
} as NodeJS.ProcessEnv;

ok("valid staging target passes", evaluateStagingTarget(base).ok === true);
ok("identity is returned (ref/host/db/port)", (() => { const i = evaluateStagingTarget(base).identity; return i?.projectRef === REF && i?.database === "postgres" && i?.port === "5432"; })());
ok("transaction pooler 6543 also passes (default)", evaluateStagingTarget({ ...base, DATABASE_URL: base.DATABASE_URL!.replace(":5432/", ":6543/") }).ok === true);
ok("requirePort 5432 passes for session pooler", evaluateStagingTarget(base, { requirePort: "5432" }).ok === true);
ok("requirePort 5432 REJECTS 6543", evaluateStagingTarget({ ...base, DATABASE_URL: base.DATABASE_URL!.replace(":5432/", ":6543/") }, { requirePort: "5432" }).ok === false);
ok("wrong database name fails", evaluateStagingTarget({ ...base, DATABASE_URL: base.DATABASE_URL!.replace("/postgres", "/prod_main") }).ok === false);

ok("missing MIGRATION_ENV fails", evaluateStagingTarget({ ...base, MIGRATION_ENV: "" }).ok === false);
ok("missing ALLOW flag fails", evaluateStagingTarget({ ...base, ALLOW_STAGING_MIGRATION: "" }).ok === false);
ok("missing DATABASE_URL fails", evaluateStagingTarget({ ...base, DATABASE_URL: "" }).ok === false);

ok("prod marker 'production' fails", evaluateStagingTarget({ ...base, DATABASE_URL: `postgresql://postgres.${REF}:p@aws-0-production.pooler.supabase.com:5432/postgres` }).ok === false);
ok("prod marker 'vaclaimnavigator.com' fails", evaluateStagingTarget({ ...base, DATABASE_URL: "postgresql://u:p@vaclaimnavigator.com:5432/postgres" }).ok === false);

// STAGING_DB_HOST_ALLOWLIST is now REQUIRED (not optional)
ok("missing allowlist FAILS (now required)", evaluateStagingTarget({ ...base, STAGING_DB_HOST_ALLOWLIST: "" }).ok === false);
ok("allowlist mismatch fails", evaluateStagingTarget({ ...base, STAGING_DB_HOST_ALLOWLIST: "someotherref" }).ok === false);

// STAGING_SUPABASE_PROJECT_REF is REQUIRED and must match the connection
ok("missing project ref FAILS (now required)", evaluateStagingTarget({ ...base, STAGING_SUPABASE_PROJECT_REF: "" }).ok === false);
ok("username not matching postgres.<ref> fails", evaluateStagingTarget({ ...base, DATABASE_URL: `postgresql://postgres.wrongref:pw@aws-0-us-east-2.pooler.supabase.com:5432/postgres` }).ok === false);
ok("non-pooler host fails", evaluateStagingTarget({ ...base, DATABASE_URL: `postgresql://postgres.${REF}:pw@db.${REF}.supabase.co:5432/postgres` }).ok === false);
ok("disallowed port fails", evaluateStagingTarget({ ...base, DATABASE_URL: `postgresql://postgres.${REF}:pw@aws-0-us-east-2.pooler.supabase.com:9999/postgres` }).ok === false);

// requireApiTarget: SUPABASE_URL must match <ref>.supabase.co
ok("requireApiTarget without SUPABASE_URL fails", evaluateStagingTarget(base, { requireApiTarget: true }).ok === false);
ok("requireApiTarget with matching SUPABASE_URL passes", evaluateStagingTarget({ ...base, SUPABASE_URL: `https://${REF}.supabase.co` }, { requireApiTarget: true }).ok === true);
ok("requireApiTarget with MISMATCHED SUPABASE_URL fails", evaluateStagingTarget({ ...base, SUPABASE_URL: "https://otherproject.supabase.co" }, { requireApiTarget: true }).ok === false);

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURE(S)`);
process.exit(fail === 0 ? 0 : 1);
