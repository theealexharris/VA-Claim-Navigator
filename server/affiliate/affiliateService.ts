/**
 * AffiliateService (M7 Part 1) — the single seam all affiliate persistence flows through.
 *
 * Provider selection (BACKEND_PROVIDER via isSupabaseBackend()):
 *   - file backend (default / current InsForge production): delegates to server/affiliateStore.ts,
 *     preserving the exact existing behavior, records, password hashes, codes, and commercial terms.
 *   - supabase backend: durable, via SupabaseAffiliateRepository, reusing the SAME pure helpers
 *     (hashing, masking, commission, stats) so logic never diverges between backends.
 *
 * NO SILENT FALLBACK (M7): in the Supabase backend the service REQUIRES the durable repository; if the
 * service-role client cannot be built it THROWS rather than quietly using the ephemeral file store.
 * The Supabase path activates once migrations/0003_affiliates.sql is authorized + applied; until then
 * it is validated offline with a fake repository (see testAffiliateService.ts).
 */
import crypto from "crypto";
import { isSupabaseBackend } from "../supabase/env";
import * as fileStore from "../affiliateStore";
import type { Affiliate, ClickRecord, ReferralRecord, CreateInput, UpdateInput } from "../affiliateStore";
import { hashPassword, verifyPassword, maskEmailLocal, commissionFor, computeStats } from "../affiliateStore";
import { SupabaseAffiliateRepository, type AffiliateRepository } from "./affiliateRepo";

export class AffiliateServiceUnavailableError extends Error {}

export interface AffiliateService {
  createAffiliate(input: CreateInput): Promise<Affiliate>;
  getById(id: string): Promise<Affiliate | undefined>;
  getByEmail(email: string): Promise<Affiliate | undefined>;
  getByCode(code: string): Promise<Affiliate | undefined>;
  verifyLogin(email: string, password: string): Promise<Affiliate | null>;
  updateAffiliate(id: string, patch: UpdateInput): Promise<{ affiliate?: Affiliate; error?: string }>;
  recordClick(code: string): Promise<boolean>;
  recordConversion(code: string, email: string, amountPaid: number, dedupeKey?: string): Promise<ReferralRecord | null>;
  referralsFor(affiliateId: string): Promise<ReferralRecord[]>;
  statsFor(affiliate: Affiliate): Promise<ReturnType<typeof computeStats>>;
  listAll(): Promise<Affiliate[]>; // administrative
}

/** File-backed service: thin async delegation to the existing synchronous store. */
class FileAffiliateService implements AffiliateService {
  async createAffiliate(input: CreateInput) { return fileStore.createAffiliate(input); }
  async getById(id: string) { return fileStore.getById(id); }
  async getByEmail(email: string) { return fileStore.getByEmail(email); }
  async getByCode(code: string) { return fileStore.getByCode(code); }
  async verifyLogin(email: string, password: string) { return fileStore.verifyLogin(email, password); }
  async updateAffiliate(id: string, patch: UpdateInput) { return fileStore.updateAffiliate(id, patch); }
  async recordClick(code: string) { return fileStore.recordClick(code); }
  async recordConversion(code: string, email: string, amount: number, dedupeKey?: string) {
    return fileStore.recordConversion(code, email, amount, dedupeKey);
  }
  async referralsFor(id: string) { return fileStore.referralsFor(id); }
  async statsFor(a: Affiliate) { return fileStore.statsFor(a); }
  async listAll() { return fileStore.listAffiliates(); }
}

/** Durable Supabase-backed service. All reads/writes go through the repository (errors surface). */
export class SupabaseAffiliateService implements AffiliateService {
  constructor(private repo: AffiliateRepository) {}

  private codeBase(first: string, last: string): string {
    return `${first}${last}`.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 10) || "VCN";
  }

  async createAffiliate(input: CreateInput): Promise<Affiliate> {
    const email = String(input.email).trim().toLowerCase();
    if (await this.repo.getByEmail(email)) throw new Error("An affiliate account already exists with that email.");
    // Unique code generation against durable storage.
    const base = this.codeBase(input.firstName, input.lastName);
    let code = "";
    for (let i = 0; i < 10; i++) {
      const suffix = crypto.randomBytes(3).toString("hex").toUpperCase().slice(0, 4);
      code = `${base}-${suffix}`;
      if (!(await this.repo.getByCode(code))) break;
      code = "";
    }
    if (!code) code = `${base}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const { hash, salt } = hashPassword(input.password);
    const affiliate: Affiliate = {
      id: crypto.randomUUID(), code,
      firstName: String(input.firstName).trim(), lastName: String(input.lastName).trim(), email,
      passwordHash: hash, salt,
      phone: input.phone?.trim() || undefined, website: input.website?.trim() || undefined,
      promoMethod: input.promoMethod?.trim() || undefined, createdAt: new Date().toISOString(),
    };
    await this.repo.createAffiliate(affiliate);
    return affiliate;
  }

  async getById(id: string) { return (await this.repo.getById(id)) ?? undefined; }
  async getByEmail(email: string) { return (await this.repo.getByEmail(email)) ?? undefined; }
  async getByCode(code: string) { return (await this.repo.getByCode(code)) ?? undefined; }

  async verifyLogin(email: string, password: string) {
    const a = await this.repo.getByEmail(String(email || "").trim().toLowerCase());
    if (!a) return null;
    return verifyPassword(password, a.salt, a.passwordHash) ? a : null;
  }

  async updateAffiliate(id: string, patch: UpdateInput) {
    const affiliate = await this.repo.getById(id);
    if (!affiliate) return { error: "Affiliate not found." };
    if (patch.email && patch.email.trim().toLowerCase() !== affiliate.email) {
      const newEmail = patch.email.trim().toLowerCase();
      const existing = await this.repo.getByEmail(newEmail);
      if (existing && existing.id !== id) return { error: "That email is already in use." };
      affiliate.email = newEmail;
    }
    if (patch.newPassword) {
      if (!patch.currentPassword || !verifyPassword(patch.currentPassword, affiliate.salt, affiliate.passwordHash)) {
        return { error: "Current password is incorrect." };
      }
      if (patch.newPassword.length < 8) return { error: "New password must be at least 8 characters." };
      const { hash, salt } = hashPassword(patch.newPassword);
      affiliate.passwordHash = hash; affiliate.salt = salt;
    }
    if (patch.firstName !== undefined) affiliate.firstName = patch.firstName.trim();
    if (patch.lastName !== undefined) affiliate.lastName = patch.lastName.trim();
    if (patch.phone !== undefined) affiliate.phone = patch.phone.trim() || undefined;
    if (patch.website !== undefined) affiliate.website = patch.website.trim() || undefined;
    if (patch.paypalEmail !== undefined) affiliate.paypalEmail = patch.paypalEmail.trim() || undefined;
    if (patch.bankAccount !== undefined) affiliate.bankAccount = patch.bankAccount.trim() || undefined;
    await this.repo.updateAffiliate(affiliate);
    return { affiliate };
  }

  async recordClick(code: string) {
    const a = await this.repo.getByCode(code);
    if (!a) return false;
    await this.repo.recordClick({ code: a.code.toUpperCase(), at: new Date().toISOString() });
    return true;
  }

  async recordConversion(code: string, email: string, amountPaid: number, dedupeKey?: string) {
    const affiliate = await this.repo.getByCode(code);
    if (!affiliate) return null;
    if (dedupeKey) {
      const existing = await this.repo.referralByEventId(dedupeKey);
      if (existing) return existing; // idempotent across retries/redeliveries (M7 #3)
    }
    const referral: ReferralRecord = {
      id: crypto.randomUUID(), affiliateId: affiliate.id, code: affiliate.code.toUpperCase(),
      email: maskEmailLocal(email), status: "subscribed", joinedDate: new Date().toISOString(),
      monthlyEarn: commissionFor(amountPaid), ...(dedupeKey ? { sourceEventId: dedupeKey } : {}),
    };
    await this.repo.recordReferral(referral);
    return referral;
  }

  async referralsFor(affiliateId: string) {
    const rows = await this.repo.referralsFor(affiliateId);
    return rows.sort((a, b) => (a.joinedDate < b.joinedDate ? 1 : -1));
  }

  async statsFor(affiliate: Affiliate) {
    const [clicks, referrals] = await Promise.all([
      this.repo.clicksFor(affiliate.code),
      this.repo.referralsFor(affiliate.id),
    ]);
    return computeStats(affiliate, clicks, referrals);
  }

  async listAll() { return this.repo.listAll(); }
}

let _service: AffiliateService | null = null;

/** Install a service (tests / custom durable install). */
export function setAffiliateService(s: AffiliateService | null): void { _service = s; }

/** Active service: explicit override, else provider-selected (Supabase durable with no fallback). */
export function getAffiliateService(): AffiliateService {
  if (_service) return _service;
  if (isSupabaseBackend()) {
    const { adminClient } = require("../supabase/client");
    const client = adminClient();
    if (!client || typeof client.from !== "function") {
      throw new AffiliateServiceUnavailableError(
        "Supabase backend requires the durable affiliate repository but the service-role client is unavailable; refusing to fall back to the ephemeral file store.",
      );
    }
    _service = new SupabaseAffiliateService(new SupabaseAffiliateRepository((t: string) => client.from(t)));
    return _service;
  }
  _service = new FileAffiliateService();
  return _service;
}
