/**
 * Stripe webhook integration tests (M5 Part 2 / Part 5) — OFFLINE, synthetic events only. No real
 * Stripe client, no network, no live keys, no payments. Verifies signature gating, provider-neutral
 * + idempotent entitlement updates, duplicate-event prevention, addon grants, affiliate attribution,
 * and failed-payment handling. Run: npm run test:stripe
 */
import assert from "node:assert";
import { WebhookHandlers, __setWebhookStoreForTests } from "../server/webhookHandlers";
import { __setStorageForTests } from "../server/storage-provider";
import * as affiliateStore from "../server/affiliateStore";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

function fakeStorage() {
  const calls = { updateUser: [] as any[], increments: [] as any[], allowed: 0 };
  const api = {
    async updateUser(id: string, patch: any) { calls.updateUser.push({ id, patch }); return { id }; },
    async incrementSupplementalAllowed(id: string, n: number) { calls.increments.push({ id, n }); calls.allowed += n; },
    async getSupplementalStatus(_id: string) { return { allowed: calls.allowed, used: 0, remaining: calls.allowed }; },
    _calls: calls,
  };
  return api;
}

const checkoutEvent = (id: string, metadata: Record<string, string>, amount = 9900): any => ({
  id, type: "checkout.session.completed",
  data: { object: { metadata, amount_total: amount, subscription: "sub_synthetic", customer_details: { email: "syn@example.test" } } },
});

async function main() {
  console.log("Stripe webhook integration (offline, synthetic events)\n");

  await check("signature gate: missing STRIPE_WEBHOOK_SECRET is rejected (no processing)", async () => {
    const prev = process.env.STRIPE_WEBHOOK_SECRET; delete process.env.STRIPE_WEBHOOK_SECRET;
    await assert.rejects(() => WebhookHandlers.processWebhook(Buffer.from("{}"), "sig"), /secret not configured/i);
    if (prev) process.env.STRIPE_WEBHOOK_SECRET = prev;
  });

  await check("non-Buffer payload is rejected before any processing", async () => {
    await assert.rejects(() => WebhookHandlers.processWebhook("{}" as any, "sig"), /must be a Buffer/i);
  });

  await check("tier purchase updates entitlement (provider-neutral) + grants 2 supplemental", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookStoreForTests();
    await WebhookHandlers.handleEvent(checkoutEvent("evt_1", { userId: "u1", tier: "pro" }));
    assert.strictEqual(store._calls.updateUser.length, 1);
    assert.strictEqual(store._calls.updateUser[0].patch.subscription_tier, "pro");
    assert.strictEqual(store._calls.allowed, 2, "new paid plan grants 2 supplemental statements");
  });

  await check("duplicate event is not processed twice (idempotent)", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookStoreForTests();
    const evt = checkoutEvent("evt_dup", { userId: "u1", tier: "pro" });
    await WebhookHandlers.handleEvent(evt);
    await WebhookHandlers.handleEvent(evt); // replay
    assert.strictEqual(store._calls.updateUser.length, 1, "entitlement updated exactly once");
    assert.strictEqual(store._calls.allowed, 2, "supplemental granted exactly once");
  });

  await check("addon purchase grants 1 supplemental and does NOT change tier", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookStoreForTests();
    await WebhookHandlers.handleEvent(checkoutEvent("evt_addon", { userId: "u1", tier: "pro", addon_type: "supplemental_statement" }));
    assert.strictEqual(store._calls.updateUser.length, 0, "addon must not change tier");
    assert.strictEqual(store._calls.allowed, 1);
  });

  await check("affiliate conversion recorded once; duplicate event does not double-credit", async () => {
    __setStorageForTests(fakeStorage() as any); __setWebhookStoreForTests();
    const aff = affiliateStore.createAffiliate({ firstName: "Syn", lastName: "Tester", email: `syn-${Date.now()}@example.test`, password: "x12345678" } as any);
    const before = affiliateStore.referralsFor(aff.id).length;
    const evt = checkoutEvent("evt_aff", { userId: "u1", tier: "pro", affiliate_ref: aff.code });
    await WebhookHandlers.handleEvent(evt);
    await WebhookHandlers.handleEvent(evt); // replay
    const after = affiliateStore.referralsFor(aff.id).length;
    assert.strictEqual(after - before, 1, "exactly one conversion credited despite duplicate delivery");
  });

  await check("invoice.payment_failed is handled without changing entitlement or throwing", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookStoreForTests();
    await WebhookHandlers.handleEvent({ id: "evt_fail", type: "invoice.payment_failed", data: { object: { id: "in_1", customer: "cus_1" } } } as any);
    assert.strictEqual(store._calls.updateUser.length, 0, "failed payment must not alter entitlement");
    assert.strictEqual(store._calls.increments.length, 0);
  });

  await check("invalid tier in metadata is coerced to a supported tier (no unsupported entitlement)", async () => {
    const store = fakeStorage(); __setStorageForTests(store as any); __setWebhookStoreForTests();
    await WebhookHandlers.handleEvent(checkoutEvent("evt_badtier", { userId: "u1", tier: "enterprise-hacker" }));
    assert.strictEqual(store._calls.updateUser[0].patch.subscription_tier, "pro", "unknown tier falls back to pro");
  });

  __setStorageForTests(null);
  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
