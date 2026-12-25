/**
 * Offline regression for the Supabase snake_case -> camelCase read mapper (provider parity).
 * Guards the owner-delete bug: getDocumentById returned raw snake_case, so the DELETE route's
 * `existing.userId` was undefined and the owner's own delete 404'd. No DB. Run: npm run test:mapping
 */
import assert from "node:assert";
import { rowToCamel, keysToSnake } from "./storage-service";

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

// ── Write-direction mapping (keysToSnake): camelCase payloads -> snake_case columns ──
check("keysToSnake converts camelCase insert payload to DB columns (the create/update defect fix)", () => {
  const payload = keysToSnake({ userId: "u-1", conditionName: "tinnitus", dateOfOnset: "2020-01-01", completionPercentage: 50 });
  assert.strictEqual(payload.user_id, "u-1");
  assert.strictEqual(payload.condition_name, "tinnitus");
  assert.strictEqual(payload.date_of_onset, "2020-01-01");
  assert.strictEqual(payload.completion_percentage, 50);
  assert.ok(!("userId" in payload) && !("conditionName" in payload), "camelCase keys must not remain");
});

check("keysToSnake leaves already-snake keys unchanged and drops undefined", () => {
  const payload = keysToSnake({ user_id: "u-1", claim_id: "c-1", severity: undefined });
  assert.strictEqual(payload.user_id, "u-1");
  assert.strictEqual(payload.claim_id, "c-1");
  assert.ok(!("severity" in payload), "undefined values must be dropped so they don't overwrite columns");
});

check("keysToSnake preserves values (arrays/objects) while mapping keys", () => {
  const payload = keysToSnake({ userId: "u-1", symptoms: ["ringing", "pain"] });
  assert.strictEqual(payload.user_id, "u-1");
  assert.deepStrictEqual(payload.symptoms, ["ringing", "pain"]);
});

check("round-trip: write (camel->snake) then read (snake->camel) restores the camelCase shape", () => {
  const original = { userId: "u-1", conditionName: "tinnitus", functionalImpact: "sleep loss" };
  const roundTripped = rowToCamel(keysToSnake(original));
  assert.strictEqual(roundTripped.userId, "u-1");
  assert.strictEqual(roundTripped.conditionName, "tinnitus");
  assert.strictEqual(roundTripped.functionalImpact, "sleep loss");
});

console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
