/**
 * Transactional email tests (M5 Part 4 / Part 5) — OFFLINE, no SMTP, no sends, no network.
 * Verifies every template renders a subject + html + text, contains the expected non-sensitive tokens,
 * contains NO PHI, and that dispatch is inert when SMTP is unconfigured. Run: npm run test:email
 */
import assert from "node:assert";
import { renderEmail, sendTransactionalEmail, type EmailKind, type EmailContext } from "./templates";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

const KINDS: EmailKind[] = ["account_verification", "password_reset", "account_recovery", "welcome",
  "consultation_confirmation", "purchase_confirmation", "subscription_notification"];

const ctx: EmailContext = {
  firstName: "Pat", actionUrl: "https://app.example.test/verify?token=opaque", tier: "pro",
  amount: "$99.00", confirmationNumber: "VCN-1001", appUrl: "https://app.example.test",
  consultation: { date: "2026-02-10", time: "10:00", timezone: "America/New_York", type: "initial rating" },
  subscriptionEvent: "renewed",
};

async function main() {
  console.log("Transactional email templates (offline)\n");

  for (const kind of KINDS) {
    await check(`${kind}: renders subject + html + text`, () => {
      const r = renderEmail(kind, ctx);
      assert.ok(r.subject && r.subject.length > 3, "subject required");
      assert.ok(r.html.toLowerCase().startsWith("<!doctype html>"), "html document required");
      assert.ok(r.text && r.text.length > 10, "text alternative required");
      assert.ok(r.html.includes("VA Claim Navigator"), "brand present");
    });
  }

  await check("verification/reset/recovery include the action link", () => {
    for (const k of ["account_verification", "password_reset", "account_recovery"] as EmailKind[]) {
      const r = renderEmail(k, ctx);
      assert.ok(r.html.includes("app.example.test/verify"), `${k} must embed the action URL`);
    }
  });

  await check("consultation confirmation includes date/time but no PHI", () => {
    const r = renderEmail("consultation_confirmation", ctx);
    assert.ok(r.text.includes("2026-02-10") && r.text.includes("10:00"));
    assert.ok(r.html.includes("VCN-1001"));
  });

  await check("purchase confirmation includes tier + amount + order number", () => {
    const r = renderEmail("purchase_confirmation", ctx);
    assert.ok(r.text.includes("pro") && r.text.includes("$99.00") && r.text.includes("VCN-1001"));
  });

  await check("subscription notification reflects the event", () => {
    const r = renderEmail("subscription_notification", { ...ctx, subscriptionEvent: "payment_failed" });
    assert.ok(/could not be processed/i.test(r.text));
    assert.ok(/update your payment method/i.test(r.html));
  });

  await check("PHI guard: a template that leaks sensitive content is refused", () => {
    // Inject a sensitive value through a field that gets rendered (confirmationNumber) to prove the guard fires.
    assert.throws(() => renderEmail("purchase_confirmation", { ...ctx, confirmationNumber: "diagnosis: PTSD" }),
      /sensitive term/);
  });

  await check("HTML-escaping prevents injection via name", () => {
    const r = renderEmail("welcome", { firstName: "<script>alert(1)</script>" });
    assert.ok(!r.html.includes("<script>"), "name must be escaped");
  });

  await check("dispatch is INERT without SMTP (renders, does not send)", async () => {
    const prev = { h: process.env.SMTP_HOST, u: process.env.SMTP_USER, p: process.env.SMTP_PASS };
    delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
    const r = await sendTransactionalEmail("welcome", "pat@example.test", ctx);
    assert.strictEqual(r.configured, false);
    assert.strictEqual(r.ok, false);
    if (prev.h) process.env.SMTP_HOST = prev.h; if (prev.u) process.env.SMTP_USER = prev.u; if (prev.p) process.env.SMTP_PASS = prev.p;
  });

  await check("dispatch still PHI-guards before any send attempt", async () => {
    await assert.rejects(() => sendTransactionalEmail("purchase_confirmation", "x@example.test", { ...ctx, confirmationNumber: "ssn 123" }),
      /sensitive term/);
  });

  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
