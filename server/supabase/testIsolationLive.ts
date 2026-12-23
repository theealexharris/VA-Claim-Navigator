/**
 * LIVE customer-isolation tests (item 8/3) — run ONLY against configured synthetic staging.
 * Uses the REAL Supabase Auth ids (resolved at sign-in), so it stays correct now that
 * public.users.id == auth.users.id. Covers RLS data isolation, privilege-escalation attempts,
 * cross-user claim relationships, and storage namespacing + the privileged-client caveat.
 *
 * Fail-closed: refuses unless the staging guard passes (incl. API-target match).
 * Requires: staging guard env + SUPABASE_URL + SUPABASE_SECRET_KEY + SEED_USER_PASSWORD.
 * Run (after migrate + seed):  npm run test:isolation
 */
import { assertStagingTarget } from "./guards";
import { adminClient, userClient } from "./client";
import { uploadUserFile, deleteUserFiles, UPLOADS_BUCKET } from "./storage";

const EMAIL1 = "synthetic.tester1@example.test";
const EMAIL2 = "synthetic.tester2@example.test";

let failures = 0;
function ok(name: string, cond: boolean) {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name}`); }
}

async function signIn(email: string, password: string): Promise<{ token: string; id: string }> {
  const { data, error } = await adminClient().auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  return { token: data.session.access_token, id: data.user.id };
}

async function main() {
  assertStagingTarget({ requireApiTarget: true }); // never production; API target must match
  const password = (process.env.SEED_USER_PASSWORD || "").trim();
  if (!password) { console.error("SEED_USER_PASSWORD required."); process.exit(1); }

  console.log("Live customer-isolation tests (staging)\n");
  const u1 = await signIn(EMAIL1, password);
  const u2 = await signIn(EMAIL2, password);
  ok("synthetic users have distinct real auth ids", u1.id !== u2.id);

  const c1 = userClient(u1.token);
  const c2 = userClient(u2.token);
  const admin = adminClient();

  // A) RLS data isolation on the ordinary application path
  const { data: u1Rows } = await c1.from("service_history").select("user_id");
  ok("user1 reads only its own service_history rows",
    Array.isArray(u1Rows) && u1Rows.every((r: any) => r.user_id === u1.id));
  const { data: crossUserRow } = await c1.from("users").select("id").eq("id", u2.id);
  ok("user1 CANNOT read user2's user row (RLS)", Array.isArray(crossUserRow) && crossUserRow.length === 0);
  const { data: crossMed } = await c2.from("medical_conditions").select("id").eq("user_id", u1.id);
  ok("user2 CANNOT read user1's medical_conditions (RLS)", Array.isArray(crossMed) && crossMed.length === 0);

  // A2) Privilege-escalation on own row must be blocked (column locks)
  const before = await admin.from("users").select("role, subscription_tier, stripe_customer_id").eq("id", u1.id).maybeSingle();
  await c1.from("users").update({ role: "admin" }).eq("id", u1.id);
  await c1.from("users").update({ subscription_tier: "business" }).eq("id", u1.id);
  await c1.from("users").update({ stripe_customer_id: "cus_hacked" }).eq("id", u1.id);
  const after = await admin.from("users").select("role, subscription_tier, stripe_customer_id").eq("id", u1.id).maybeSingle();
  ok("user CANNOT escalate role", after.data?.role === before.data?.role && after.data?.role !== "admin");
  ok("user CANNOT change subscription_tier", after.data?.subscription_tier === before.data?.subscription_tier);
  ok("user CANNOT set stripe_customer_id", after.data?.stripe_customer_id === before.data?.stripe_customer_id);

  // A3) Referral reward/status cannot be manipulated by the referrer at CREATE or UPDATE (item 5 / INSERT+UPDATE)
  // INSERT: attempting to self-assign reward/status at creation must NOT persist (DB column INSERT grant).
  const codeIns = `ISO-INS-${Date.now()}`;
  const ins = await c1.from("referrals")
    .insert({ referrer_id: u1.id, referral_code: codeIns, status: "rewarded", reward_amount: 99999, reward_paid_at: new Date().toISOString() })
    .select("id");
  // Either the DB rejects the privileged columns, or the row is created with safe defaults — never rewarded/99999.
  const { data: insRow } = await admin.from("referrals").select("id, status, reward_amount, reward_paid_at").eq("referral_code", codeIns).maybeSingle();
  ok("referrer CANNOT self-assign reward_amount on INSERT", !insRow || (insRow.reward_amount ?? 0) !== 99999);
  ok("referrer CANNOT self-set status=rewarded on INSERT", !insRow || insRow.status !== "rewarded");
  ok("referrer CANNOT self-set reward_paid_at on INSERT", !insRow || insRow.reward_paid_at == null);
  if (insRow?.id) await admin.from("referrals").delete().eq("id", insRow.id);
  else if (ins.data?.[0]?.id) await admin.from("referrals").delete().eq("id", ins.data[0].id);

  // UPDATE: a legitimately created referral cannot later be escalated by the referrer.
  const code = `ISO-${Date.now()}`;
  const { data: ref } = await c1.from("referrals").insert({ referrer_id: u1.id, referral_code: code }).select("id, status, reward_amount").maybeSingle();
  if (ref?.id) {
    await c1.from("referrals").update({ status: "rewarded", reward_amount: 99999 }).eq("id", ref.id);
    const { data: refAfter } = await admin.from("referrals").select("status, reward_amount").eq("id", ref.id).maybeSingle();
    ok("referrer CANNOT self-set reward_amount on UPDATE", (refAfter?.reward_amount ?? 0) !== 99999);
    ok("referrer CANNOT self-flip status to rewarded on UPDATE", refAfter?.status !== "rewarded");
    await admin.from("referrals").delete().eq("id", ref.id);
  } else {
    ok("could create referral for reward test", false);
  }

  // A4) Cross-user claim relationship must be blocked
  const { data: u2Claim } = await c2.from("claims").insert({ user_id: u2.id, condition_name: "iso-test-claim" }).select("id").maybeSingle();
  if (u2Claim?.id) {
    const attach = await c1.from("lay_statements").insert({ user_id: u1.id, claim_id: u2Claim.id, title: "x", content: "y" }).select("id");
    ok("user1 CANNOT attach a lay_statement to user2's claim", !!attach.error || !attach.data || attach.data.length === 0);
    await admin.from("claims").delete().eq("id", u2Claim.id);
  } else {
    ok("could create user2 claim for cross-user test", false);
  }

  // B) Storage namespacing + privileged-client caveat
  const up = await uploadUserFile(u1.id, "iso-test.txt", Buffer.from("synthetic evidence"), "text/plain");
  ok("upload is namespaced under the owning user", up.key.startsWith(`u/${u1.id}/`));
  const { data: adminList } = await admin.storage.from(UPLOADS_BUCKET).list(`u/${u1.id}/`, { limit: 100 });
  ok("privileged client can see user1's object (bypasses RLS — admin only)",
    Array.isArray(adminList) && adminList.some((o: any) => o.name.includes("iso-test.txt")));
  const { data: u2Space } = await admin.storage.from(UPLOADS_BUCKET).list(`u/${u2.id}/`, { limit: 100 });
  ok("user2's namespace does NOT contain user1's object",
    !Array.isArray(u2Space) || !u2Space.some((o: any) => o.name.includes("iso-test.txt")));
  const removed = await deleteUserFiles(u1.id);
  ok("deleteUserFiles removed the test object(s)", removed >= 1);

  console.log(`\n${failures ? "FAILED" : "ALL PASS"} — isolation checks`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
