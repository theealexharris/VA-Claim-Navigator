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

// Enumerated, pre-approved marketing tags. Tags NOT in this set are dropped — we do not forward
// free-form tags to the CRM (defense beyond keyword matching; M6 Part 3).
export const GHL_ALLOWED_TAGS = [
  "newsletter", "webinar", "free_resource", "demo_request", "support", "onboarding",
  "customer", "prospect", "appointment", "followup",
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Terms that must NEVER be forwarded to the marketing CRM — matched against field NAMES (nested
// included) and against free-form tag/field VALUES. Covers medical records, SSNs, VA claim evidence,
// diagnoses, disability details, and other sensitive medical information (M5 Part 3).
const FORBIDDEN_TERMS = [
  "ssn", "socialsecurity", "social_security", "dob", "dateofbirth", "birth",
  "narrative", "medical", "health", "diagnos", "condition", "symptom", "disorder", "injury",
  "disability", "rating", "claim", "evidence", "decisionletter", "decision_letter",
  "records", "record", "document", "exhibit", "cfr", "dbq", "va_file", "vafile", "servicehistory",
];

function matchesForbidden(s: string): string | null {
  const low = (s || "").toLowerCase().replace(/[\s_-]/g, "");
  const hit = FORBIDDEN_TERMS.find((t) => low.includes(t.replace(/[\s_-]/g, "")));
  return hit ?? null;
}

/** Recursively scan an object's KEYS for forbidden terms (defense in depth). Throws on any match. */
function assertNoForbiddenKeys(obj: any, path = ""): void {
  if (!obj || typeof obj !== "object") return;
  for (const [k, v] of Object.entries(obj)) {
    const hit = matchesForbidden(k);
    if (hit) throw new Error(`[GHL] Refusing to send sensitive field "${path}${k}" (matched "${hit}") to the marketing CRM.`);
    if (v && typeof v === "object") assertNoForbiddenKeys(v, `${path}${k}.`);
  }
}

export function isGhlEnabled(): boolean {
  return process.env.GHL_ENABLED === "true" && !!process.env.GHL_API_KEY && !!process.env.GHL_LOCATION_ID;
}

/**
 * Whitelist-only projection: return ONLY the minimal approved contact fields. Any sensitive key
 * anywhere in the input throws; tag values carrying sensitive terms are dropped; phone is reduced to
 * digits/+. Even if the caller passes extra data, nothing beyond the whitelist can be forwarded.
 */
export function sanitizeForGhl(input: Record<string, any>): GhlContactPayload {
  assertNoForbiddenKeys(input);

  // Tags: ENUMERATED allow-list only (not just keyword-deny). Anything not pre-approved is dropped.
  const rawTags = Array.isArray(input.tags) ? input.tags : [];
  const allowedTagSet = new Set<string>(GHL_ALLOWED_TAGS as readonly string[]);
  const tags = rawTags
    .filter((t: any) => typeof t === "string" && allowedTagSet.has(t) && !matchesForbidden(t))
    .slice(0, 10);

  // Validated contact fields: email must look like an email; phone reduced to digits/+.
  const rawEmail = typeof input.email === "string" ? input.email.trim() : "";
  const email = EMAIL_RE.test(rawEmail) ? rawEmail.toLowerCase() : undefined;
  const phone = typeof input.phone === "string" ? input.phone.replace(/[^\d+]/g, "") || undefined : undefined;

  // Source must be one of the enumerated permitted sources, else omitted (upsert will refuse).
  const source = typeof input.source === "string" && (GHL_ALLOWED_SOURCES as readonly string[]).includes(input.source)
    ? input.source : undefined;

  return {
    firstName: typeof input.firstName === "string" ? input.firstName.slice(0, 80) : undefined,
    lastName: typeof input.lastName === "string" ? input.lastName.slice(0, 80) : undefined,
    email,
    phone,
    marketingConsent: input.marketingConsent === true, // explicit opt-in only (no implied consent)
    source,
    tags: tags.length ? tags : undefined,
  };
}

/**
 * Prepared (not active) upsert. Returns { sent:false } while disabled. When the owner
 * enables it and approves activation, implement the authenticated GHL API call here.
 */
export async function upsertContact(input: Record<string, any>): Promise<{ sent: boolean; reason?: string }> {
  const payload = sanitizeForGhl(input); // enforces data minimization even in prep
  if (!isGhlEnabled()) return { sent: false, reason: "GoHighLevel integration is not enabled (preparation only)." };
  if (!payload.email) return { sent: false, reason: "A valid contact email is required." };
  if (!payload.source || !(GHL_ALLOWED_SOURCES as readonly string[]).includes(payload.source)) {
    return { sent: false, reason: "Unrecognized or missing permitted source." };
  }
  // Explicit marketing consent is REQUIRED before any CRM transmission (no implied consent).
  if (payload.marketingConsent !== true) {
    return { sent: false, reason: "Explicit marketing consent is required before CRM transmission." };
  }
  // Intentionally not implemented until owner approves activation.
  return { sent: false, reason: "Activation pending owner approval." };
}
