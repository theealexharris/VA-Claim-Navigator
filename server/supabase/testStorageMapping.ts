/**
 * Offline regression for the Supabase snake_case -> camelCase read mapper (provider parity).
 * Guards the owner-delete bug: getDocumentById returned raw snake_case, so the DELETE route's
 * `existing.userId` was undefined and the owner's own delete 404'd. No DB. Run: npm run test:mapping
 */
import assert from "node:assert";
import { rowToCamel } from "./storage-service";

let passed = 0;
const check = (n: string, fn: () => void) => { try { fn(); passed++; console.log(`  ✓ ${n}`); } catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); } };

console.log("Supabase row-mapping tests\n");

check("maps user_id -> userId (the owner-delete regression)", () => {
  const doc = rowToCamel({ id: "d1", user_id: "u-123", file_name: "x.pdf", claim_id: null, uploaded_at: "t" });
  assert.strictEqual(doc.userId, "u-123");
  assert.strictEqual(doc.fileName, "x.pdf");
  assert.strictEqual(doc.claimId, null);
  assert.strictEqual(doc.uploadedAt, "t");
  assert.strictEqual(doc.id, "d1");
});

check("ownership check would now pass for the owner", () => {
  const existing = rowToCamel({ id: "d1", user_id: "u-123" });
  const sessionUserId = "u-123";
  assert.ok(!(existing.userId !== sessionUserId), "owner must match");
});

check("null/undefined rows pass through as undefined", () => {
  assert.strictEqual(rowToCamel(null), undefined);
  assert.strictEqual(rowToCamel(undefined), undefined);
});

check("multi-underscore and numeric segments map correctly", () => {
  const r = rowToCamel({ reward_paid_at: 1, two_factor_enabled: true, va_file_number: "9" });
  assert.strictEqual(r.rewardPaidAt, 1);
  assert.strictEqual(r.twoFactorEnabled, true);
  assert.strictEqual(r.vaFileNumber, "9");
});

console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
