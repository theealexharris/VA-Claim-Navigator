/**
 * LIVE customer-isolation tests (item 8) — run ONLY against configured synthetic staging.
 *
 * Proves, against the real staging Supabase project:
 *   A) RLS data isolation — a signed-in user can read ONLY their own rows via the ordinary
 *      application path (userClient + user JWT); they cannot read another user's rows.
 *   B) Storage namespacing + the PRIVILEGED client caveat — objects are namespaced per user;
 *      the privileged adminClient (secret key) CAN see across users (it bypasses RLS), which is
 *      exactly why ordinary routes must never use it. The test asserts the app's ordinary path
 *      stays user-scoped and that cross-user objects never share a namespace.
 *
 * Fail-closed: refuses to run unless the staging guard passes (never production).
 * Requires: MIGRATION_ENV=staging, ALLOW_STAGING_MIGRATION=true, DATABASE_URL (staging),
 *           SUPABASE_URL, SUPABASE_SECRET_KEY, SEED_USER_PASSWORD (the synthetic password).
 *
 * Run (after migrate + RLS + seed):  npm run test:isolation
 */
import { assertStagingTarget } from "./guards";
import { adminClient, userClient } from "./client";
import { uploadUserFile, deleteUserFiles, UPLOADS_BUCKET } from "./storage";

const U1 = { id: "00000000-0000-4000-8000-000000000001", email: "synthetic.tester1@example.test" };
const U2 = { id: "00000000-0000-4000-8000-000000000002", email: "synthetic.tester2@example.test" };

let failures = 0;
function ok(name: string, cond: boolean) {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name}`); }
}

async function signIn(email: string, password: string): Promise<string> {
  const { data, error } = await adminClient().auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  return data.session.access_token;
}

async function main() {
  assertStagingTarget(); // never production
  const password = (process.env.SEED_USER_PASSWORD || "").trim();
  if (!password) { console.error("SEED_USER_PASSWORD required."); process.exit(1); }

  console.log("Live customer-isolation tests (staging)\n");
  const t1 = await signIn(U1.email, password);
  const t2 = await signIn(U2.email, password);

  // ── A) RLS data isolation on the ordinary application path ──────────────────
  const c1 = userClient(t1);
  const c2 = userClient(t2);

  const { data: u1Rows } = await c1.from("service_history").select("user_id");
  ok("user1 reads only its own service_history rows",
    Array.isArray(u1Rows) && u1Rows.every((r: any) => r.user_id === U1.id));

  // user1 tries to read user2's user record directly -> RLS must return nothing
  const { data: crossUserRow } = await c1.from("users").select("id").eq("id", U2.id);
  ok("user1 CANNOT read user2's user row (RLS blocks cross-user)",
    Array.isArray(crossUserRow) && crossUserRow.length === 0);

  // user2 tries to read user1's medical_conditions -> none
  const { data: crossMed } = await c2.from("medical_conditions").select("id").eq("user_id", U1.id);
  ok("user2 CANNOT read user1's medical_conditions (RLS blocks cross-user)",
    Array.isArray(crossMed) && crossMed.length === 0);

  // ── B) Storage namespacing + privileged-client caveat ───────────────────────
  const buf = Buffer.from("synthetic evidence for isolation test");
  const up = await uploadUserFile(U1.id, "iso-test.txt", buf, "text/plain");
  ok("upload is namespaced under the owning user", up.key.startsWith(`u/${U1.id}/`));

  // The privileged admin client bypasses RLS and CAN list user1's objects — documents WHY the
  // ordinary routes must use the user client, not this one.
  const admin = adminClient();
  const { data: adminList } = await admin.storage.from(UPLOADS_BUCKET).list(`u/${U1.id}/`, { limit: 100 });
  ok("privileged client can see user1's object (bypasses RLS — admin/service only)",
    Array.isArray(adminList) && adminList.some((o: any) => o.name.includes("iso-test.txt")));

  // user2's namespace must NOT contain user1's object.
  const { data: u2Space } = await admin.storage.from(UPLOADS_BUCKET).list(`u/${U2.id}/`, { limit: 100 });
  ok("user2's namespace does NOT contain user1's object",
    !Array.isArray(u2Space) || !u2Space.some((o: any) => o.name.includes("iso-test.txt")));

  // Cleanup the test object (session-end deletion path).
  const removed = await deleteUserFiles(U1.id);
  ok("deleteUserFiles removed the test object(s)", removed >= 1);

  console.log(`\n${failures ? "FAILED" : "ALL PASS"} — isolation checks`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
