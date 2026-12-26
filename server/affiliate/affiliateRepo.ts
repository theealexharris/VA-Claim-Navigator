/**
 * Provider-neutral affiliate persistence (M6 Part 2) — PREPARED, NOT YET WIRED.
 *
 * The live affiliate program currently uses server/affiliateStore.ts, which persists to a local JSON
 * file (.vcn-data/affiliates.json). That file is EPHEMERAL on Render (lost on restart/suspension/
 * redeploy), so affiliate accounts, clicks and commissions are not durable. This module defines a
 * durable, Supabase-backed repository with the same data shapes (1:1 mapping) so the program's records
 * survive restarts and span instances.
 *
 * Cutover (future, after migrations/0003_affiliates.sql is authorized + applied): make affiliateStore
 * delegate to a repository selected by BACKEND_PROVIDER (Supabase → this; otherwise the file store).
 * We do NOT rewire routes here (the file store remains the default) to avoid an unapproved behavior
 * change; this ships as prepared infrastructure validated by offline mapping tests.
 *
 * PRIVACY: only the MASKED referral email is persisted (never the raw email), matching the current
 * store. No raw PII beyond the affiliate's own account fields.
 */
import type { Affiliate, ClickRecord, ReferralRecord } from "../affiliateStore";

export interface AffiliateRepository {
  createAffiliate(a: Affiliate): Promise<void>;
  updateAffiliate(a: Affiliate): Promise<void>;
  getByCode(code: string): Promise<Affiliate | null>;
  getByEmail(email: string): Promise<Affiliate | null>;
  getById(id: string): Promise<Affiliate | null>;
  listAll(): Promise<Affiliate[]>;
  recordClick(c: ClickRecord): Promise<void>;
  clicksFor(code: string): Promise<ClickRecord[]>;
  recordReferral(r: ReferralRecord): Promise<void>;
  referralByEventId(eventId: string): Promise<ReferralRecord | null>;
  referralsFor(affiliateId: string): Promise<ReferralRecord[]>;
}

// ── Pure row ↔ model mappers (snake_case DB columns ↔ camelCase model) ──
export function affiliateToRow(a: Affiliate): Record<string, any> {
  return {
    id: a.id, code: a.code.toUpperCase(), first_name: a.firstName, last_name: a.lastName,
    email: a.email.toLowerCase(), password_hash: a.passwordHash, salt: a.salt,
    phone: a.phone ?? null, website: a.website ?? null, promo_method: a.promoMethod ?? null,
    paypal_email: a.paypalEmail ?? null, bank_account: a.bankAccount ?? null, created_at: a.createdAt,
  };
}
export function rowToAffiliate(r: any): Affiliate {
  return {
    id: r.id, code: r.code, firstName: r.first_name, lastName: r.last_name, email: r.email,
    passwordHash: r.password_hash, salt: r.salt, phone: r.phone ?? undefined, website: r.website ?? undefined,
    promoMethod: r.promo_method ?? undefined, paypalEmail: r.paypal_email ?? undefined,
    bankAccount: r.bank_account ?? undefined, createdAt: r.created_at,
  };
}
export function clickToRow(c: ClickRecord): Record<string, any> {
  return { code: c.code.toUpperCase(), clicked_at: c.at };
}
export function rowToClick(r: any): ClickRecord {
  return { code: r.code, at: r.clicked_at };
}
export function referralToRow(r: ReferralRecord): Record<string, any> {
  return {
    id: r.id, affiliate_id: r.affiliateId, code: r.code.toUpperCase(),
    email_masked: r.email /* already masked by the caller */, status: r.status,
    joined_date: r.joinedDate, monthly_earn: r.monthlyEarn,
    source_event_id: r.sourceEventId ?? null, // idempotency key (M7 #3)
  };
}
export function rowToReferral(r: any): ReferralRecord {
  return {
    id: r.id, affiliateId: r.affiliate_id, code: r.code, email: r.email_masked,
    status: r.status, joinedDate: r.joined_date, monthlyEarn: Number(r.monthly_earn ?? 0),
    ...(r.source_event_id ? { sourceEventId: r.source_event_id } : {}),
  };
}

/**
 * Supabase-backed repository (uses the service-role admin client via an injected `from`). Prepared;
 * activate after the migration is applied and the cutover wiring is authorized.
 */
/** Thrown on a repository READ/WRITE error so callers never mistake an error for "not found" / empty (M7 #7). */
export class AffiliateRepositoryError extends Error {}

export class SupabaseAffiliateRepository implements AffiliateRepository {
  constructor(private from: (table: string) => any) {}

  async createAffiliate(a: Affiliate) {
    const { error } = await this.from("affiliates").insert(affiliateToRow(a));
    if (error) throw new AffiliateRepositoryError("affiliate insert failed");
  }
  async updateAffiliate(a: Affiliate) {
    const res = await this.from("affiliates").update(affiliateToRow(a)).eq("id", a.id).select("id").maybeSingle();
    if (res.error) throw new AffiliateRepositoryError("affiliate update failed");
    if (!res.data) throw new AffiliateRepositoryError("affiliate update matched no row");
  }
  async listAll() {
    const { data, error } = await this.from("affiliates").select("*");
    if (error) throw new AffiliateRepositoryError("affiliate list read failed");
    return (data ?? []).map(rowToAffiliate);
  }
  async clicksFor(code: string) {
    const { data, error } = await this.from("affiliate_clicks").select("*").eq("code", code.toUpperCase());
    if (error) throw new AffiliateRepositoryError("click list read failed");
    return (data ?? []).map(rowToClick);
  }
  async referralByEventId(eventId: string) {
    const { data, error } = await this.from("affiliate_referrals").select("*").eq("source_event_id", eventId).maybeSingle();
    if (error) throw new AffiliateRepositoryError("referral read (by event) failed");
    return data ? rowToReferral(data) : null;
  }
  // Reads: a query ERROR is surfaced (throws); only a genuine absence of a row returns null.
  async getByCode(code: string) {
    const { data, error } = await this.from("affiliates").select("*").eq("code", code.toUpperCase()).maybeSingle();
    if (error) throw new AffiliateRepositoryError("affiliate read (by code) failed");
    return data ? rowToAffiliate(data) : null;
  }
  async getByEmail(email: string) {
    const { data, error } = await this.from("affiliates").select("*").eq("email", email.toLowerCase()).maybeSingle();
    if (error) throw new AffiliateRepositoryError("affiliate read (by email) failed");
    return data ? rowToAffiliate(data) : null;
  }
  async getById(id: string) {
    const { data, error } = await this.from("affiliates").select("*").eq("id", id).maybeSingle();
    if (error) throw new AffiliateRepositoryError("affiliate read (by id) failed");
    return data ? rowToAffiliate(data) : null;
  }
  async recordClick(c: ClickRecord) {
    const { error } = await this.from("affiliate_clicks").insert(clickToRow(c));
    if (error) throw new AffiliateRepositoryError("click insert failed");
  }
  async recordReferral(r: ReferralRecord) {
    const { error } = await this.from("affiliate_referrals").insert(referralToRow(r));
    if (error) throw new AffiliateRepositoryError("referral insert failed");
  }
  async referralsFor(affiliateId: string) {
    const { data, error } = await this.from("affiliate_referrals").select("*").eq("affiliate_id", affiliateId);
    if (error) throw new AffiliateRepositoryError("referral list read failed"); // never silently return []
    return (data ?? []).map(rowToReferral);
  }
}
