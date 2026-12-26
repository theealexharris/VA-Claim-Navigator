/**
 * Stripe webhook integration tests (M5 Part 2 / M6 Part 1) — OFFLINE, synthetic events only. No real
 * Stripe client, no network, no live keys, no payments. Verifies signature gating, payment-completion
 * checks, provider-neutral + idempotent/atomic entitlement updates, duplicate/concurrent prevention,
 * retry-on-failure, tier-from-price on subscription events, addon grants, affiliate attribution, and
 * failed-payment handling. Run: npm run test:stripe
 *
 * Isolation: AFFILIATE_DATA_DIR is pointed at a throwaway temp dir BEFORE affiliateStore loads, so the
 * suite never reads or writes the runtime .vcn-data/affiliates.json (M6 Part 2).
 */
import assert from "node:assert";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.AFFILIATE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "vcn-afftest-"));

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

function fakeStorage(opts: { failUpdate?: boolean; users?: Record<string, any> } = {}) {
  const calls = { updateUser: [] as any[], increments: [] as any[], allowed: 0 };
  const users = opts.users || {};
  return {
    async updateUser(id: string, patch: any) { if (opts.failUpdate) throw new Error("db down"); calls.updateUser.push({ id, patch }); return { id }; },
    async getUser(id: string) { return users[id]; },
    async incrementSupplementalAllowed(id: string, n: number) { calls.increments.push({ id, n }); calls.allowed += n; },
    async getSupplementalStatus(_id: string) { return { allowed: calls.allowed, used: 0, remaining: calls.allowed }; },
    _calls: calls,
  };
}

// Synthetic subscription event + a fake Stripe client whose customers.retrieve returns the given metadata.
const subEvent = (id: string, type: string, customer: string, priceId: string, status = "active"): any => ({
  id, type, data: { object: { id: "sub_" + id, customer, status, items: { data: [{ price: { id: priceId } }] } } },
});

const checkoutEvent = (id: string, metadata: Record<string, string>, amount = 9900, paid = true): any => ({
  id, type: "checkout.session.completed",
  data: { object: { id: "cs_" + id, payment_status: paid ? "paid" : "unpaid", status: paid ? "complete" : "open",
    metadata, amount_total: amount, subscription: "sub_x", customer_details: { email: "syn@example.test" } } },
});

async function main() {
  console.log("Stripe webhook integration (offline, synthetic events)\n");
  const { WebhookHandlers, RetryableWebhookError, __setWebhookLedgerForTests } = await import("../server/webhookHandlers");
  const { __setStorageForTests } = await import("../server/storage-provider");
  const affiliateStore = await import("../server/affiliateStore");

  await check("signature gate: missing STRIPE_WEBHOOK_SECRET is rejected", async () => {
    const prev = process.env.STRIPE_WEBHOOK_SECRET; delete process.env.STRIPE_WEBHOOK_SECRET;
    await assert.rejects(() => WebhookHandlers.processWebhook(Buffer.from("{}"), "sig"), /secret not configured/i);
    if (prev) process.env.STRIPE_WEBHOOK_SECRET = prev;
  });

  await check("non-Buffer payload is rejected before processing", async () => {
    await assert.rejects(() => WebhookHandlers.processWebhook("{}" as any, "sig"), /must be a Buffer/i);
  });

  await check("unpaid checkout grants NOTHING (payment completion required)", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookLedgerForTests();
    await WebhookHandlers.handleEvent(checkoutEvent("evt_unpaid", { userId: "u1", tier: "pro" }, 9900, false));
    assert.strictEqual(store._calls.updateUser.length, 0);
    assert.strictEqual(store._calls.allowed, 0);
  });

  await check("paid tier purchase updates entitlement + grants 2 supplemental", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookLedgerForTests();
    await WebhookHandlers.handleEvent(checkoutEvent("evt_1", { userId: "u1", tier: "deluxe" }));
    assert.strictEqual(store._calls.updateUser[0].patch.subscription_tier, "deluxe");
    assert.strictEqual(store._calls.allowed, 2);
  });

  await check("duplicate event is not processed twice (idempotent commit)", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookLedgerForTests();
    const evt = checkoutEvent("evt_dup", { userId: "u1", tier: "pro" });
    await WebhookHandlers.handleEvent(evt);
    await WebhookHandlers.handleEvent(evt);
    assert.strictEqual(store._calls.updateUser.length, 1);
    assert.strictEqual(store._calls.allowed, 2);
  });

  await check("failed side effect releases claim + throws Retryable (so Stripe retries) then succeeds", async () => {
    __setWebhookLedgerForTests();
    const failing = fakeStorage({ failUpdate: true }); __setStorageForTests(failing as any);
    const evt = checkoutEvent("evt_retry", { userId: "u1", tier: "pro" });
    await assert.rejects(() => WebhookHandlers.handleEvent(evt), (e: any) => e instanceof RetryableWebhookError);
    // Retry with a healthy store: because the claim was released, the event is processed now.
    const healthy = fakeStorage(); __setStorageForTests(healthy as any);
    await WebhookHandlers.handleEvent(evt);
    assert.strictEqual(healthy._calls.updateUser.length, 1, "retry applied the entitlement exactly once");
  });

  await check("addon purchase grants 1 supplemental, no tier change", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookLedgerForTests();
    await WebhookHandlers.handleEvent(checkoutEvent("evt_addon", { userId: "u1", tier: "pro", addon_type: "supplemental_statement" }));
    assert.strictEqual(store._calls.updateUser.length, 0);
    assert.strictEqual(store._calls.allowed, 1);
  });

  await check("affiliate conversion recorded once; duplicate does not double-credit", async () => {
    __setStorageForTests(fakeStorage() as any); __setWebhookLedgerForTests();
    const aff = affiliateStore.createAffiliate({ firstName: "Syn", lastName: "Tester", email: `syn-${Date.now()}@example.test`, password: "x12345678" } as any);
    const before = affiliateStore.referralsFor(aff.id).length;
    const evt = checkoutEvent("evt_aff", { userId: "u1", tier: "pro", affiliate_ref: aff.code });
    await WebhookHandlers.handleEvent(evt);
    await WebhookHandlers.handleEvent(evt);
    assert.strictEqual(affiliateStore.referralsFor(aff.id).length - before, 1);
  });

  await check("invoice.payment_failed handled without changing entitlement or throwing", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookLedgerForTests();
    await WebhookHandlers.handleEvent({ id: "evt_fail", type: "invoice.payment_failed", data: { object: { id: "in_1", customer: "cus_1" } } } as any);
    assert.strictEqual(store._calls.updateUser.length, 0);
  });

  await check("invalid tier in metadata coerced to supported tier", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookLedgerForTests();
    await WebhookHandlers.handleEvent(checkoutEvent("evt_badtier", { userId: "u1", tier: "enterprise-hacker" }));
    assert.strictEqual(store._calls.updateUser[0].patch.subscription_tier, "pro");
  });

  // (M7 #5) A checkout that is status==='complete' but payment_status!=='paid' must NOT grant.
  await check("checkout complete-but-UNPAID grants nothing (explicit payment_status)", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookLedgerForTests();
    const evt = checkoutEvent("evt_complete_unpaid", { userId: "u1", tier: "pro" });
    evt.data.object.payment_status = "unpaid";  // but status stays 'complete'
    await WebhookHandlers.handleEvent(evt);
    assert.strictEqual(store._calls.updateUser.length, 0, "no entitlement on complete-but-unpaid");
    assert.strictEqual(store._calls.increments.length, 0);
  });

  // (M7 #6) Subscription events verify the association against the user's STORED Stripe customer id.
  const { __setStripeClientForTests } = await import("../server/stripeClient");
  const fakeStripe = (userId: string) => ({ customers: { retrieve: async (_id: string) => ({ deleted: false, metadata: { userId } }) } });
  const PRO = (process.env.STRIPE_PRICE_ID_PRO || "price_pro_test"); process.env.STRIPE_PRICE_ID_PRO = PRO;

  await check("subscription: stored customer id MISMATCH is ignored (ownership)", async () => {
    __setWebhookLedgerForTests();
    const store = fakeStorage({ users: { u1: { id: "u1", stripe_customer_id: "cus_REAL" } } });
    __setStorageForTests(store as any); __setStripeClientForTests(fakeStripe("u1"));
    await WebhookHandlers.handleEvent(subEvent("evt_mismatch", "customer.subscription.updated", "cus_SPOOF", PRO));
    assert.strictEqual(store._calls.updateUser.length, 0, "mismatched customer id => no update");
  });

  await check("subscription: stored customer id MATCH proceeds", async () => {
    __setWebhookLedgerForTests();
    const store = fakeStorage({ users: { u1: { id: "u1", stripe_customer_id: "cus_REAL" } } });
    __setStorageForTests(store as any); __setStripeClientForTests(fakeStripe("u1"));
    await WebhookHandlers.handleEvent(subEvent("evt_match", "customer.subscription.updated", "cus_REAL", PRO));
    assert.strictEqual(store._calls.updateUser.length, 1, "matching customer id => update applied");
    assert.strictEqual(store._calls.updateUser[0].patch.subscription_tier, "pro");
  });

  await check("subscription: no stored customer id allows first association", async () => {
    __setWebhookLedgerForTests();
    const store = fakeStorage({ users: { u1: { id: "u1" } } });
    __setStorageForTests(store as any); __setStripeClientForTests(fakeStripe("u1"));
    await WebhookHandlers.handleEvent(subEvent("evt_first", "customer.subscription.updated", "cus_NEW", PRO));
    assert.strictEqual(store._calls.updateUser.length, 1, "no stored id => first association allowed");
  });

  __setStripeClientForTests(null);
  __setStorageForTests(null);
  // Clean up the throwaway affiliate data dir.
  try { fs.rmSync(process.env.AFFILIATE_DATA_DIR!, { recursive: true, force: true }); } catch {}
  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
