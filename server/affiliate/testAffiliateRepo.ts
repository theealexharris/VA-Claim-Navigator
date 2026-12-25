/**
 * Affiliate durable-persistence mapping tests (M6 Part 2) — OFFLINE, no DB. Validates the row↔model
 * mappers and the repository's query shape against a stubbed PostgREST builder (no network). Ensures
 * referral emails are stored ONLY in masked form. Run: npm run test:affiliate-repo
 */
import assert from "node:assert";
import {
  affiliateToRow, rowToAffiliate, referralToRow, rowToReferral, clickToRow, SupabaseAffiliateRepository,
} from "./affiliateRepo";
import type { Affiliate, ReferralRecord } from "../affiliateStore";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

const AFF: Affiliate = {
  id: "aff-1", code: "pat10", firstName: "Pat", lastName: "Vet", email: "Pat@Example.Test",
  passwordHash: "deadbeef", salt: "abc123", phone: "5551234567", createdAt: "2026-01-01T00:00:00Z",
};
const REF: ReferralRecord = {
  id: "ref-1", affiliateId: "aff-1", code: "PAT10", email: "p***@example.test",
  status: "subscribed", joinedDate: "2026-01-02T00:00:00Z", monthlyEarn: 12.5,
};

/** Minimal chainable PostgREST stub that records the last insert payload. */
function stubFrom(captured: any, selectData: any = null) {
  const builder: any = {
    insert(payload: any) { captured.table_insert = payload; return { select: () => ({ maybeSingle: async () => ({ data: { id: "x" }, error: null }) }), then: undefined, error: null }; },
    select() { return builder; },
    eq() { return builder; },
    async maybeSingle() { return { data: selectData, error: null }; },
    // allow `await from(...).select().eq()` to resolve to a list
    then(resolve: any) { resolve({ data: selectData ? [selectData] : [], error: null }); },
  };
  return () => builder;
}

async function main() {
  console.log("Affiliate durable-persistence mapping (offline)\n");

  await check("affiliate round-trips through row mapping (code upper, email lower)", () => {
    const row = affiliateToRow(AFF);
    assert.strictEqual(row.code, "PAT10");
    assert.strictEqual(row.email, "pat@example.test");
    assert.strictEqual(row.first_name, "Pat");
    const back = rowToAffiliate(row);
    assert.strictEqual(back.firstName, "Pat");
    assert.strictEqual(back.passwordHash, "deadbeef");
  });

  await check("referral mapping stores only the masked email", () => {
    const row = referralToRow(REF);
    assert.strictEqual(row.email_masked, "p***@example.test");
    assert.ok(!("email" in row), "no raw email column");
    const back = rowToReferral(row);
    assert.strictEqual(back.email, "p***@example.test");
    assert.strictEqual(back.monthlyEarn, 12.5);
  });

  await check("click mapping uppercases code", () => {
    assert.strictEqual(clickToRow({ code: "pat10", at: "2026-01-03T00:00:00Z" }).code, "PAT10");
  });

  await check("repo.createAffiliate inserts the mapped row", async () => {
    const cap: any = {};
    const repo = new SupabaseAffiliateRepository(stubFrom(cap));
    await repo.createAffiliate(AFF);
    assert.strictEqual(cap.table_insert.email, "pat@example.test");
    assert.strictEqual(cap.table_insert.password_hash, "deadbeef");
  });

  await check("repo.getByCode maps a returned row", async () => {
    const repo = new SupabaseAffiliateRepository(stubFrom({}, affiliateToRow(AFF)));
    const got = await repo.getByCode("PAT10");
    assert.ok(got && got.email === "pat@example.test");
  });

  await check("repo.recordReferral persists only masked email", async () => {
    const cap: any = {};
    const repo = new SupabaseAffiliateRepository(stubFrom(cap));
    await repo.recordReferral(REF);
    assert.strictEqual(cap.table_insert.email_masked, "p***@example.test");
    assert.ok(!("email" in cap.table_insert));
  });

  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
