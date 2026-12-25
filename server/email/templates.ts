/**
 * Transactional email templates + dispatcher (M5 Part 4) — PREPARATION ONLY.
 *
 * This module renders the transactional emails the product needs and dispatches them through the
 * existing SMTP mailer (server/mailer.ts). It is INERT until SMTP is configured: with no SMTP_* env,
 * sendTransactionalEmail renders normally but sends nothing and returns { ok:false } — no provider is
 * activated and no charges are incurred here.
 *
 * Supabase Auth remains the PRIMARY, secure workflow for account verification, password resets, and
 * account recovery (its own emails/links). These templates provide an INDEPENDENT fallback/branded
 * alternative for future activation; wiring them to replace Supabase emails is a separate, authorized
 * step and is intentionally NOT done here.
 *
 * PRIVACY: templates use only non-sensitive fields (name, plan tier, consultation date/time/type,
 * confirmation number, action URL). Medical records, diagnoses, SSNs, VA claim evidence and disability
 * details are NEVER included; renderEmail enforces this with a PHI guard.
 *
 * ── SMTP activation (future, owner-authorized) ──────────────────────────────────────────────
 *   SMTP_HOST, SMTP_PORT (587 STARTTLS / 465 TLS), SMTP_SECURE, SMTP_USER, SMTP_PASS,
 *   SMTP_FROM="VA Claim Navigator <no-reply@vaclaimnavigator.com>". Set these in the environment,
 *   then transactional email begins flowing with no code change. See .env.staging.example.
 */
import { sendMail, isMailerConfigured } from "../mailer";

export type EmailKind =
  | "account_verification"
  | "password_reset"
  | "account_recovery"
  | "welcome"
  | "consultation_confirmation"
  | "purchase_confirmation"
  | "subscription_notification";

export interface EmailContext {
  firstName?: string;
  actionUrl?: string;        // verification / reset / recovery link (opaque, server-generated)
  tier?: string;             // plan tier for purchase / subscription notices
  amount?: string;           // formatted amount string, e.g. "$99.00"
  confirmationNumber?: string;
  consultation?: { date: string; time: string; timezone?: string; type?: string };
  subscriptionEvent?: "renewed" | "canceled" | "payment_failed" | "upgraded";
  appUrl?: string;
}

export interface RenderedEmail { subject: string; html: string; text: string; }

const BRAND = "VA Claim Navigator";
const esc = (s: string) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hi = (n?: string) => (n && n.trim() ? `Hi ${esc(n.trim())},` : "Hello,");
const wrap = (body: string) => `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1a1a1a">${body}<p style="color:#888;font-size:12px">— ${BRAND}</p></body></html>`;
const button = (url: string, label: string) => `<p><a href="${esc(url)}" style="background:#1a56db;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${esc(label)}</a></p>`;

// PHI / sensitive terms that must never appear in a transactional email.
const PHI_TERMS = ["diagnos", "ssn", "social security", "disability rating", "medical record", "symptom", "cfr", "dbq", "claim evidence"];
function assertNoPhi(r: RenderedEmail): void {
  const blob = `${r.subject}\n${r.text}\n${r.html}`.toLowerCase();
  const hit = PHI_TERMS.find((t) => blob.includes(t));
  if (hit) throw new Error(`[EMAIL] Refusing to send: template contains sensitive term "${hit}".`);
}

const TEMPLATES: Record<EmailKind, (c: EmailContext) => RenderedEmail> = {
  account_verification: (c) => ({
    subject: `Verify your ${BRAND} email`,
    text: `${hi(c.firstName)}\nPlease verify your email to activate your account:\n${c.actionUrl || "(link)"}\nIf you did not create an account, ignore this message.`,
    html: wrap(`<p>${hi(c.firstName)}</p><p>Please verify your email to activate your account.</p>${c.actionUrl ? button(c.actionUrl, "Verify Email") : ""}<p>If you did not create an account, you can ignore this message.</p>`),
  }),
  password_reset: (c) => ({
    subject: `Reset your ${BRAND} password`,
    text: `${hi(c.firstName)}\nWe received a request to reset your password:\n${c.actionUrl || "(link)"}\nThis link expires soon. If you didn't request it, ignore this email.`,
    html: wrap(`<p>${hi(c.firstName)}</p><p>We received a request to reset your password.</p>${c.actionUrl ? button(c.actionUrl, "Reset Password") : ""}<p>This link expires soon. If you didn't request it, ignore this email.</p>`),
  }),
  account_recovery: (c) => ({
    subject: `Recover your ${BRAND} account`,
    text: `${hi(c.firstName)}\nUse this link to regain access to your account:\n${c.actionUrl || "(link)"}\nIf this wasn't you, please secure your account.`,
    html: wrap(`<p>${hi(c.firstName)}</p><p>Use the link below to regain access to your account.</p>${c.actionUrl ? button(c.actionUrl, "Recover Account") : ""}<p>If this wasn't you, please secure your account.</p>`),
  }),
  welcome: (c) => ({
    subject: `Welcome to ${BRAND}`,
    text: `${hi(c.firstName)}\nWelcome to ${BRAND}. We're here to help you organize and strengthen your VA disability claim.\n${c.appUrl ? `Get started: ${c.appUrl}` : ""}`,
    html: wrap(`<p>${hi(c.firstName)}</p><p>Welcome to ${BRAND}. We're here to help you organize and strengthen your VA disability claim.</p>${c.appUrl ? button(c.appUrl, "Get Started") : ""}`),
  }),
  consultation_confirmation: (c) => {
    const d = c.consultation;
    const when = d ? `${esc(d.date)} at ${esc(d.time)}${d.timezone ? " " + esc(d.timezone) : ""}` : "(scheduled time)";
    const type = d?.type ? `${esc(d.type)} ` : "";
    return {
      subject: `Your ${BRAND} consultation is confirmed`,
      text: `${hi(c.firstName)}\nYour ${d?.type || ""} consultation is confirmed for ${d ? `${d.date} at ${d.time}${d.timezone ? " " + d.timezone : ""}` : "(scheduled time)"}.${c.confirmationNumber ? `\nConfirmation #: ${c.confirmationNumber}` : ""}`,
      html: wrap(`<p>${hi(c.firstName)}</p><p>Your ${type}consultation is confirmed for <strong>${when}</strong>.</p>${c.confirmationNumber ? `<p>Confirmation #: <strong>${esc(c.confirmationNumber)}</strong></p>` : ""}`),
    };
  },
  purchase_confirmation: (c) => ({
    subject: `Your ${BRAND} purchase is confirmed`,
    text: `${hi(c.firstName)}\nThank you for your purchase${c.tier ? ` of the ${c.tier} plan` : ""}${c.amount ? ` (${c.amount})` : ""}.${c.confirmationNumber ? `\nOrder #: ${c.confirmationNumber}` : ""}`,
    html: wrap(`<p>${hi(c.firstName)}</p><p>Thank you for your purchase${c.tier ? ` of the <strong>${esc(c.tier)}</strong> plan` : ""}${c.amount ? ` (${esc(c.amount)})` : ""}.</p>${c.confirmationNumber ? `<p>Order #: <strong>${esc(c.confirmationNumber)}</strong></p>` : ""}`),
  }),
  subscription_notification: (c) => {
    const map: Record<string, string> = { renewed: "renewed", canceled: "canceled", payment_failed: "could not be processed", upgraded: "upgraded" };
    const ev = c.subscriptionEvent ? map[c.subscriptionEvent] : "updated";
    return {
      subject: `Your ${BRAND} subscription was ${ev}`,
      text: `${hi(c.firstName)}\nYour subscription${c.tier ? ` (${c.tier} plan)` : ""} was ${ev}.${c.subscriptionEvent === "payment_failed" ? " Please update your payment method to keep your plan active." : ""}`,
      html: wrap(`<p>${hi(c.firstName)}</p><p>Your subscription${c.tier ? ` (<strong>${esc(c.tier)}</strong> plan)` : ""} was ${ev}.</p>${c.subscriptionEvent === "payment_failed" ? "<p>Please update your payment method to keep your plan active.</p>" : ""}`),
    };
  },
};

/** Render a transactional email (pure). Throws if the output would contain sensitive content. */
export function renderEmail(kind: EmailKind, ctx: EmailContext = {}): RenderedEmail {
  const t = TEMPLATES[kind];
  if (!t) throw new Error(`[EMAIL] Unknown email kind "${kind}".`);
  const rendered = t(ctx);
  assertNoPhi(rendered);
  return rendered;
}

/**
 * Render and dispatch a transactional email. INERT when SMTP is not configured: returns
 * { ok:false, configured:false } without sending. Never throws on transport errors.
 */
export async function sendTransactionalEmail(
  kind: EmailKind,
  to: string,
  ctx: EmailContext = {},
): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const rendered = renderEmail(kind, ctx); // PHI-guarded render always runs
  if (!isMailerConfigured()) {
    return { ok: false, configured: false, error: "SMTP not configured (preparation only)" };
  }
  const r = await sendMail({ to, subject: rendered.subject, html: rendered.html, text: rendered.text });
  return { ok: r.ok, configured: true, error: r.error };
}
