/**
 * GoHighLevel integration tests (M5 Part 3 / Part 5) — OFFLINE, no contacts/campaigns/SMS/network.
 * Verifies data minimization: only approved contact fields leave; medical/SSN/VA-claim/diagnosis/
 * disability data is blocked (keys and values, nested included); the integration is inert by default.
 * Run: npm run test:ghl
 */
import assert from "node:assert";
import { sanitizeForGhl, upsertContact, isGhlEnabled, GHL_ALLOWED_SOURCES } from "./gohighlevel";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

async function main() {
  console.log("GoHighLevel integration (offline, data-minimization)\n");

  await check("inert by default (no credentials ⇒ disabled)", () => {
    assert.strictEqual(isGhlEnabled(), false);
  });

  await check("whitelist-only: extra/unknown fields are not forwarded", () => {
    const out = sanitizeForGhl({ firstName: "Pat", lastName: "Vet", email: "pat@example.test",
      phone: "(555) 123-4567", marketingConsent: true, source: "contact_request",
      internalNote: "should not pass", userId: "u1", address: "123 Main" } as any);
    const ALLOWED = ["firstName", "lastName", "email", "phone", "marketingConsent", "source", "tags"];
    assert.ok(Object.keys(out).every((k) => ALLOWED.includes(k)), `only whitelisted keys may appear: got ${Object.keys(out)}`);
    assert.strictEqual(out.firstName, "Pat");
    assert.strictEqual(out.phone, "5551234567", "phone reduced to digits");
    assert.strictEqual((out as any).internalNote, undefined);
    assert.strictEqual((out as any).userId, undefined);
    assert.strictEqual((out as any).address, undefined);
  });

  for (const key of ["ssn", "medicalRecords", "diagnosis", "disabilityRating", "vaClaimEvidence", "decisionLetter", "dob"]) {
    await check(`blocks sensitive field "${key}" (throws)`, () => {
      assert.throws(() => sanitizeForGhl({ email: "x@example.test", [key]: "SENSITIVE" }), /Refusing to send sensitive field/);
    });
  }

  await check("blocks sensitive field nested inside an object", () => {
    assert.throws(() => sanitizeForGhl({ email: "x@example.test", contact: { diagnosis: "PTSD" } } as any), /Refusing to send/);
  });

  await check("tags are enumerated-allow-list only (non-approved + sensitive dropped)", () => {
    const out = sanitizeForGhl({ email: "x@example.test", tags: ["newsletter", "diagnosis: PTSD", "webinar", "disability 70%", "random_freeform"] });
    assert.deepStrictEqual(out.tags, ["newsletter", "webinar"]); // random_freeform not in allow-list
  });

  await check("invalid email is rejected (validated field)", () => {
    assert.strictEqual(sanitizeForGhl({ email: "not-an-email" }).email, undefined);
    assert.strictEqual(sanitizeForGhl({ email: "ok@example.test" }).email, "ok@example.test");
  });

  await check("invalid source is omitted (enumerated)", () => {
    assert.strictEqual(sanitizeForGhl({ email: "x@example.test", source: "spam_blast" }).source, undefined);
    assert.strictEqual(sanitizeForGhl({ email: "x@example.test", source: "contact_request" }).source, "contact_request");
  });

  await check("consent is explicit opt-in only (truthy non-true does not count)", () => {
    assert.strictEqual(sanitizeForGhl({ email: "x@example.test", marketingConsent: "yes" as any }).marketingConsent, false);
    assert.strictEqual(sanitizeForGhl({ email: "x@example.test", marketingConsent: true }).marketingConsent, true);
  });

  await check("disabled upsertContact performs NO external call (returns sent:false)", async () => {
    const r = await upsertContact({ email: "x@example.test", source: "contact_request" });
    assert.strictEqual(r.sent, false);
    assert.match(r.reason || "", /not enabled|preparation|pending/i);
  });

  await check("upsertContact still sanitizes before the enabled-check (throws on sensitive input)", async () => {
    await assert.rejects(() => upsertContact({ email: "x@example.test", ssn: "123-45-6789" } as any), /Refusing to send/);
  });

  await check("allowed sources include onboarding, booking, purchase confirmation", () => {
    for (const s of ["customer_onboarding", "appointment_scheduling", "purchase_confirmation"]) {
      assert.ok((GHL_ALLOWED_SOURCES as readonly string[]).includes(s));
    }
  });

  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
