/**
 * GoHighLevel integration — PREPARATION ONLY (Phase A item 16).
 *
 * This module is INERT by default and performs NO external calls unless the owner
 * explicitly enables it (GHL_ENABLED="true") AND credentials are configured. It is
 * NOT wired into any route yet. Activating an external integration requires the
 * owner's approval (per standing instructions), so this ships disabled.
 *
 * DATA MINIMIZATION (directive §17): only minimal contact fields may ever be sent.
 * This module hard-blocks transmission of sensitive content (uploaded records, medical
 * documents, diagnoses, personal narratives, government decision letters, SSNs).
 */

export interface GhlContactPayload {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  /** Marketing/communication consent captured explicitly (no pre-checked boxes). */
  marketingConsent?: boolean;
  /** Which permitted event this is (e.g., "free_resource_request", "webinar_registration"). */
  source?: string;
  /** Minimal, non-sensitive tags only. */
  tags?: string[];
}

export const GHL_ALLOWED_SOURCES = [
  "free_resource_request", "webinar_registration", "contact_request", "software_demo_request",
  "technical_support_inquiry", "appointment_scheduling", "customer_onboarding",
  "purchase_confirmation", "followup_communication",
] as const;

// Fields that must NEVER be forwarded to the marketing CRM.
const FORBIDDEN_KEYS = ["ssn", "narrative", "medical", "diagnosis", "decisionLetter", "records", "document", "exhibit"];

export function isGhlEnabled(): boolean {
  return process.env.GHL_ENABLED === "true" && !!process.env.GHL_API_KEY && !!process.env.GHL_LOCATION_ID;
}

/** Strip anything beyond minimal contact fields; throw if sensitive keys are present. */
export function sanitizeForGhl(input: Record<string, any>): GhlContactPayload {
  for (const k of Object.keys(input)) {
    if (FORBIDDEN_KEYS.some((f) => k.toLowerCase().includes(f))) {
      throw new Error(`[GHL] Refusing to send sensitive field "${k}" to the marketing CRM.`);
    }
  }
  return {
    firstName: input.firstName, lastName: input.lastName, email: input.email, phone: input.phone,
    marketingConsent: !!input.marketingConsent, source: input.source,
    tags: Array.isArray(input.tags) ? input.tags.slice(0, 10) : undefined,
  };
}

/**
 * Prepared (not active) upsert. Returns { sent:false } while disabled. When the owner
 * enables it and approves activation, implement the authenticated GHL API call here.
 */
export async function upsertContact(input: Record<string, any>): Promise<{ sent: boolean; reason?: string }> {
  const payload = sanitizeForGhl(input); // enforces data minimization even in prep
  if (!isGhlEnabled()) return { sent: false, reason: "GoHighLevel integration is not enabled (preparation only)." };
  if (!payload.source || !(GHL_ALLOWED_SOURCES as readonly string[]).includes(payload.source)) {
    return { sent: false, reason: "Unrecognized or missing permitted source." };
  }
  // Intentionally not implemented until owner approves activation.
  return { sent: false, reason: "Activation pending owner approval." };
}
