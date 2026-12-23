/**
 * Validates migrations/supabase/rls-policies.sql against the ACTUAL Drizzle schema.
 * Catches column-name drift (e.g. referrals.user_id vs referrer_id). No DB connection.
 * Run: npm run test:rls
 */
import { readFileSync } from "fs";
import { resolve } from "path";

let fail = 0;
const ok = (n: string, c: boolean) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) fail++; };

// 1) Parse the schema into { tableName: Set(columnNames) } from pgTable("...") definitions.
const schemaSrc = readFileSync(resolve("shared/schema.ts"), "utf8");
const tableRe = /pgTable\(\s*["']([^"']+)["']\s*,\s*\{([\s\S]*?)\n\}\s*\)/g;
const tables: Record<string, Set<string>> = {};
let m: RegExpExecArray | null;
while ((m = tableRe.exec(schemaSrc))) {
  const [, tbl, body] = m;
  const cols = new Set<string>();
  const colRe = /\w+\s*:\s*\w+\(\s*["']([^"']+)["']/g;
  let c: RegExpExecArray | null;
  while ((c = colRe.exec(body))) cols.add(c[1]);
  tables[tbl] = cols;
}

const sql = readFileSync(resolve("migrations/supabase/rls-policies.sql"), "utf8");

// 2) Every table named in the SQL must exist in the schema.
const referenced = Array.from(new Set(Array.from(sql.matchAll(/public\.(\w+)/g)).map((x) => x[1])));
for (const t of referenced) ok(`table public.${t} exists in schema`, !!tables[t]);

// 3) The owner-column each policy group relies on must exist on the right table.
const ownerColExpectations: Record<string, string> = {
  service_history: "user_id", medical_conditions: "user_id", claims: "user_id",
  consultations: "user_id", lay_statements: "user_id", buddy_statements: "user_id",
  documents: "user_id", appeals: "user_id",
  referrals: "referrer_id", // regression guard: must NOT be user_id
};
for (const [t, col] of Object.entries(ownerColExpectations)) {
  ok(`${t}.${col} exists`, !!tables[t]?.has(col));
}
// referrals must also carry referred_user_id (used in its SELECT policy), and must NOT have user_id.
ok("referrals.referred_user_id exists", !!tables["referrals"]?.has("referred_user_id"));
ok("referrals has NO user_id column (policy must use referrer_id)", !tables["referrals"]?.has("user_id"));

// 4) Child tables referenced in the claim-ownership check must have claim_id.
for (const t of ["lay_statements", "buddy_statements", "documents", "appeals"]) {
  ok(`${t}.claim_id exists`, !!tables[t]?.has("claim_id"));
}

// 5) Every column named in the users GRANT list, and every privileged (locked) column, must exist.
const grantMatch = sql.match(/grant update \(([^)]*)\) on public\.users/i);
ok("users GRANT list found", !!grantMatch);
if (grantMatch) {
  const granted = grantMatch[1].split(",").map((s) => s.trim()).filter(Boolean);
  for (const col of granted) ok(`granted users.${col} exists`, !!tables["users"]?.has(col));
  // Granted columns must be disjoint from privileged columns.
  const privileged = ["role", "subscription_tier", "stripe_customer_id", "stripe_subscription_id",
    "supplemental_statements_used", "supplemental_statements_allowed", "password", "email", "id", "created_at"];
  for (const p of privileged) {
    ok(`privileged users.${p} exists`, !!tables["users"]?.has(p));
    ok(`privileged users.${p} is NOT user-grantable`, !granted.includes(p));
  }
}

// 6) referrals privilege lockdown — INSERT and UPDATE column grants must exist and must NOT include
//    reward/status/payment fields. Mirrors the app-layer strip sets.
const refPrivileged = ["status", "reward_amount", "reward_paid_at", "converted_at"];

ok("referrals revokes UPDATE from authenticated", /revoke update on public\.referrals from authenticated/i.test(sql));
const refUpd = sql.match(/grant update \(([^)]*)\) on public\.referrals/i);
ok("referrals UPDATE grant list found", !!refUpd);
if (refUpd) {
  const g = refUpd[1].split(",").map((s) => s.trim());
  ok("referrals UPDATE grants only referred_email", g.length === 1 && g[0] === "referred_email");
  for (const p of refPrivileged) ok(`referrals.${p} is NOT UPDATE-grantable`, !g.includes(p));
}

ok("referrals revokes INSERT from authenticated", /revoke insert on public\.referrals from authenticated/i.test(sql));
const refIns = sql.match(/grant insert \(([^)]*)\) on public\.referrals/i);
ok("referrals INSERT grant list found", !!refIns);
if (refIns) {
  const g = refIns[1].split(",").map((s) => s.trim()).filter(Boolean);
  for (const col of g) ok(`granted referrals.${col} exists`, !!tables["referrals"]?.has(col));
  for (const p of refPrivileged) ok(`referrals.${p} is NOT INSERT-grantable`, !g.includes(p));
}

// 7) Supabase Data API role grants must be present and correct (clean install).
ok("grants USAGE on schema public to service_role", /grant usage on schema public to service_role/i.test(sql));
ok("grants USAGE on schema public to authenticated", /grant usage on schema public to authenticated/i.test(sql));
ok("grants ALL tables to service_role", /grant all privileges on all tables in schema public to service_role/i.test(sql));
ok("grants SELECT on users to authenticated", /grant select on public\.users to authenticated/i.test(sql));
ok("grants SELECT, DELETE on referrals to authenticated", /grant select, delete on public\.referrals to authenticated/i.test(sql));
ok("does NOT broadly grant insert/update on users to authenticated",
  !/grant[^;]*\b(insert|update)\b[^;]*on public\.users to authenticated/i.test(sql.replace(/grant update \([^)]*\) on public\.users/gi, "")));
ok("does NOT broadly grant insert/update on referrals to authenticated",
  !/grant (select, )?(insert|update)(?!\s*\()[^;]*on public\.referrals to authenticated/i.test(sql));
ok("revokes all tables from anon", /revoke all on all tables in schema public from anon/i.test(sql));
ok("does NOT grant anything TO anon", !/grant[^;]*to anon/i.test(sql));
for (const t of ["service_history", "medical_conditions", "claims", "consultations", "lay_statements", "buddy_statements", "documents", "appeals"]) {
  ok(`grants CRUD on ${t} to authenticated`, new RegExp(`grant select, insert, update, delete on public\\.${t}\\s+to authenticated`, "i").test(sql));
}

// 8) The standalone repair file's __GRANTS__ block must stay in sync with the clean-install grants.
const repair = readFileSync(resolve("migrations/supabase/staging-permission-repair.sql"), "utf8");
const block = repair.match(/-- __GRANTS_BEGIN__([\s\S]*?)-- __GRANTS_END__/);
ok("repair file has a __GRANTS__ block", !!block);
if (block) {
  const b = block[1];
  ok("repair grants ALL tables to service_role", /grant all privileges on all tables in schema public to service_role/i.test(b));
  ok("repair grants SELECT on users to authenticated", /grant select on public\.users to authenticated/i.test(b));
  ok("repair grants SELECT, DELETE on referrals to authenticated", /grant select, delete on public\.referrals to authenticated/i.test(b));
  ok("repair revokes site_stats from authenticated", /revoke all on public\.site_stats from authenticated/i.test(b));
  ok("repair revokes all tables from anon", /revoke all on all tables in schema public from anon/i.test(b));
  ok("repair does NOT grant to anon", !/grant[^;]*to anon/i.test(b));
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURE(S)`);
process.exit(fail === 0 ? 0 : 1);
