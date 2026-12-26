/**
 * Offline regression tests for the staging permission-repair extraction + SQL shape (item: the
 * "(single source of truth...)" leak that caused `syntax error at or near "single"`).
 * Uses the ACTUAL migrations/supabase/staging-permission-repair.sql. No DB. Run: npm run test:perms
 */
import { readFileSync } from "fs";
import { resolve, dirname, join } from "path";
import { pathToFileURL } from "url";
import { createRequire } from "module";
import { spawnSync } from "child_process";
import { extractGrantsBlock, isDirectInvocation } from "./repair-permissions";

// Resolve the LOCAL tsx CLI entry so we can launch it with the current Node binary (process.execPath).
// This is cross-platform: it avoids spawning "npx"/"npx.cmd" (which spawnSync cannot launch without a
// shell on Windows, yielding a null status that would masquerade as a successful non-zero exit).
const requireFrom = createRequire(import.meta.url);
const tsxCliEntry = join(dirname(requireFrom.resolve("tsx/package.json")), "dist", "cli.mjs");

let fail = 0;
const ok = (n: string, c: boolean) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) fail++; };

const sql = readFileSync(resolve("migrations/supabase/staging-permission-repair.sql"), "utf8");
const block = extractGrantsBlock(sql);

// 1) The leak regression: the block must NOT start with the inline comment text, and must start
//    with a real statement keyword.
ok("block does NOT start with '('", !block.trimStart().startsWith("("));
ok("block does NOT contain the stray 'single source of truth' text", !/single source of truth/i.test(block));
ok("block begins with grant/revoke/alter", /^(grant|revoke|alter)\b/i.test(block.trimStart()));

// 2) Every statement in the block must be a GRANT/REVOKE/ALTER — proves no stray prose leaked in.
const statements = block.split(";").map((s) => s.trim()).filter(Boolean);
ok("block has multiple statements", statements.length >= 10);
for (const s of statements) {
  ok(`statement is grant/revoke/alter: "${s.slice(0, 32).replace(/\s+/g, " ")}…"`, /^(grant|revoke|alter)\b/i.test(s));
}

// 3) Required revokes (least-privilege hardening) are present.
ok("revokes ALL from PUBLIC explicitly", /revoke all on all tables in schema public from public/i.test(block));
ok("revokes ALL from anon", /revoke all on all tables in schema public from anon/i.test(block));
ok("revokes references/trigger/truncate from authenticated", /revoke references, trigger, truncate on all tables in schema public from authenticated/i.test(block));
ok("revokes site_stats from authenticated", /revoke all on public\.site_stats from authenticated/i.test(block));

// 4) Required grants + no anon grants.
ok("grants ALL tables to service_role", /grant all privileges on all tables in schema public to service_role/i.test(block));
ok("grants SELECT on users to authenticated", /grant select on public\.users to authenticated/i.test(block));
ok("grants SELECT, DELETE on referrals to authenticated", /grant select, delete on public\.referrals to authenticated/i.test(block));
ok("does NOT grant anything to anon", !/grant[^;]*to anon/i.test(block));

// 5) Cross-platform direct-invocation detection (Windows paths with spaces/backslashes).
//    pathToFileURL encodes spaces (%20) and drive letters; the OLD `file://${argv[1]}` comparison
//    would NOT match such a path, silently no-opping the CLI on Windows.
const winPath = "C:\\Users\\Alex Harris\\VA-Claim-Navigator-staging-local\\server\\supabase\\repair-permissions.ts";
const spacePath = "/home/user/Alex Harris/repair-permissions.ts";
for (const p of [winPath, spacePath]) {
  const href = pathToFileURL(p).href;
  ok(`isDirectInvocation true when entry matches (path: "${p.slice(0, 20)}…")`, isDirectInvocation(href, p) === true);
  ok(`naive file://\${path} would MISMATCH (regression) for "${p.slice(0, 20)}…"`, href !== `file://${p}`);
}
ok("isDirectInvocation false when imported (module != entry)", isDirectInvocation("file:///a/other.ts", spacePath) === false);
ok("isDirectInvocation false when no entry path", isDirectInvocation("file:///a/x.ts", undefined) === false);

// 6) End-to-end: the CLI entry actually INVOKES the runner (not a silent no-op). With the staging
//    guard env absent, main() must run and fail-closed — proving execution reached the guard.
const run = spawnSync(process.execPath, [tsxCliEntry, "server/supabase/repair-permissions.ts"], {
  cwd: resolve("."),
  env: { ...process.env, MIGRATION_ENV: "", ALLOW_STAGING_MIGRATION: "", DATABASE_URL: "", NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS || "" },
  encoding: "utf8",
  timeout: 60000,
});
const out = `${run.stdout || ""}${run.stderr || ""}`;
// A spawn LAUNCH failure (ENOENT, etc.) sets run.error; a timeout sets run.signal and a null status.
// Either case means the runner did NOT execute and must NOT be counted as success.
const launched = !run.error && run.signal == null && typeof run.status === "number";
if (run.error) console.log(`      (spawn error: ${(run.error as any).code || run.error.message})`);
if (run.signal) console.log(`      (terminated by signal: ${run.signal})`);
ok("subprocess launched without spawn error or timeout", launched);
ok("CLI entry executes the runner (launched AND non-zero exit, not a silent no-op)", launched && run.status !== 0);
ok("CLI reached the fail-closed staging guard (proves main() ran)", launched && /FAIL-CLOSED|Refusing to run/i.test(out));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURE(S)`);
process.exit(fail === 0 ? 0 : 1);
