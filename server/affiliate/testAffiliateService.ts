/**
 * Offline regression tests for AffiliateService (M7 Part 1) — the Supabase (durable) path, exercised
 * with an in-memory fake repository (no live database). Verifies account creation, authentication,
 * profile/password updates, click tracking, idempotent conversions, referral listing, stats, admin
 * listing, AND that repository READ ERRORS propagate (never masquerade as "not found"/empty — M7 #7).
 *
 * Run: npm run test:affiliate-service
 */
import assert from "node:assert";
import { SupabaseAffiliateService } from "./affiliateService";
import { AffiliateRepositoryError, type AffiliateRepository } from "./affiliateRepo";
import type { Affiliate, ClickRecord, ReferralRecord } from "../affiliateStore";

class FakeRepo implements AffiliateRepository {
  affiliates: Affiliate[] = [];
  clicks: ClickRecord[] = [];
  referrals: ReferralRecord[] = [];
  failRead = false;
  private guard() { if (this.failRead) throw new AffiliateRepositoryError("simulated datastore read error"); }

  async createAffiliate(a: Affiliate) { this.affiliates.push({ ...a }); }
  async updateAffiliate(a: Affiliate) {
    const i = this.affiliates.findIndex((x) => x.id === a.id);
    if (i === -1) throw new AffiliateRepositoryError("update matched no row");
    this.affiliates[i] = { ...a };
  }
  async getByCode(code: string) { this.guard(); return this.affiliates.find((a) => a.code.toUpperCase() === code.toUpperCase()) ?? null; }
  async getByEmail(email: string) { this.guard(); return this.affiliates.find((a) => a.email === email.toLowerCase()) ?? null; }
  async getById(id: string) { this.guard(); return this.affiliates.find((a) => a.id === id) ?? null; }
  async listAll() { this.guard(); return [...this.affiliates]; }
  async recordClick(c: ClickRecord) { this.clicks.push(c); }
  async clicksFor(code: string) { this.guard(); return this.clicks.filter((c) => c.code.toUpperCase() === code.toUpperCase()); }
  async recordReferral(r: ReferralRecord) { this.referrals.push(r); }
  async referralByEventId(eventId: string) { this.guard(); return this.referrals.find((r) => r.sourceEventId === eventId) ?? null; }
  async referralsFor(affiliateId: string) { this.guard(); return this.referrals.filter((r) => r.affiliateId === affiliateId); }
}

async function main() {
  let checks = 0;
  const pass = (m: string) => { checks++; console.log(`  ✓ ${m}`); };

  const repo = new FakeRepo();
  const svc = new SupabaseAffiliateService(repo);

  // 1. Account creation — hashes password, assigns a unique code, preserves fields.
  const a = await svc.createAffiliate({ firstName: "Jane", lastName: "Doe", email: "Jane@Example.test", password: "password123" });
  assert.ok(a.id && a.code.startsWith("JANEDOE-"), "code generated from name");
  assert.equal(a.email, "jane@example.test", "email normalized");
  assert.ok(a.passwordHash && a.salt && a.passwordHash !== "password123", "password hashed, not stored plaintext");
  pass("createAffiliate hashes password + generates unique code");

  // 2. Duplicate email rejected.
  await assert.rejects(() => svc.createAffiliate({ firstName: "J", lastName: "D", email: "jane@example.test", password: "password123" }), /already exists/);
  pass("duplicate email rejected");

  // 3. Authentication — correct vs wrong password.
  assert.ok(await svc.verifyLogin("jane@example.test", "password123"), "correct login");
  assert.equal(await svc.verifyLogin("jane@example.test", "wrong"), null, "wrong password");
  assert.equal(await svc.verifyLogin("nobody@example.test", "x"), null, "unknown user");
  pass("verifyLogin validates scrypt hash");

  // 4. Profile update + password change (requires current password).
  const upd = await svc.updateAffiliate(a.id, { firstName: "Janet", newPassword: "newpassword9", currentPassword: "password123" });
  assert.ok(upd.affiliate && upd.affiliate.firstName === "Janet", "profile updated");
  assert.ok(await svc.verifyLogin("jane@example.test", "newpassword9"), "new password works");
  const bad = await svc.updateAffiliate(a.id, { newPassword: "another99", currentPassword: "WRONG" });
  assert.equal(bad.error, "Current password is incorrect.", "wrong current password rejected");
  pass("updateAffiliate handles profile + guarded password change");

  // 5. Click tracking.
  assert.equal(await svc.recordClick(a.code), true, "known code tracked");
  assert.equal(await svc.recordClick("NOPE-0000"), false, "unknown code not tracked");
  pass("recordClick");

  // 6. Conversion idempotency — same Stripe event id must not double-credit.
  const r1 = await svc.recordConversion(a.code, "buyer@example.test", 100, "evt_1");
  const r2 = await svc.recordConversion(a.code, "buyer@example.test", 100, "evt_1");
  assert.ok(r1 && r2 && r1.id === r2.id, "same event id returns same referral");
  assert.equal(repo.referrals.length, 1, "only one referral row for the repeated event");
  assert.equal(r1!.monthlyEarn, 20, "20% commission on $100");
  assert.ok(r1!.email.includes("•"), "referral email is masked");
  const r3 = await svc.recordConversion(a.code, "other@example.test", 50, "evt_2");
  assert.equal(repo.referrals.length, 2, "distinct event id creates a new referral");
  assert.ok(r3);
  pass("recordConversion is idempotent per Stripe event id");

  // 7. referralsFor + stats aggregation.
  const list = await svc.referralsFor(a.id);
  assert.equal(list.length, 2, "two referrals for affiliate");
  const stats = await svc.statsFor(a);
  assert.equal(stats.totalClicks, 1, "one click counted");
  assert.equal(stats.activeSubscribers, 2, "two active subscribers");
  assert.equal(stats.totalEarned, 30, "total commission 20 + 10");
  pass("referralsFor + statsFor aggregate durable data");

  // 8. Admin listing.
  assert.equal((await svc.listAll()).length, 1, "one affiliate listed");
  pass("listAll (administrative)");

  // 9. (M7 #7) Read errors PROPAGATE — never a silent null / empty result.
  repo.failRead = true;
  await assert.rejects(() => svc.getById(a.id), AffiliateRepositoryError, "getById surfaces read error");
  await assert.rejects(() => svc.verifyLogin("jane@example.test", "newpassword9"), AffiliateRepositoryError, "verifyLogin surfaces read error");
  await assert.rejects(() => svc.referralsFor(a.id), AffiliateRepositoryError, "referralsFor surfaces read error");
  await assert.rejects(() => svc.statsFor(a), AffiliateRepositoryError, "statsFor surfaces read error");
  pass("repository read errors propagate (no masquerade as missing/empty)");

  console.log(`\nAffiliateService: ALL PASS — ${checks} checks passed`);
}

main().catch((e) => { console.error("FAILED", e); process.exit(1); });
