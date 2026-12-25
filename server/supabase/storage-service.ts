import { adminClient, userClient } from './client';
import type { IStorage } from '../storage-interface';

/** Map API/camelCase user fields to Postgres users table columns (snake_case). PostgREST expects exact column names. */
const USER_CAMEL_TO_SNAKE: Record<string, string> = {
  firstName: 'first_name',
  lastName: 'last_name',
  zipCode: 'zip_code',
  avatarUrl: 'avatar_url',
  vaId: 'va_id',
  ssn: 'ssn',
  vaFileNumber: 'va_file_number',
  subscriptionTier: 'subscription_tier',
  twoFactorEnabled: 'two_factor_enabled',
  profileCompleted: 'profile_completed',
  stripeCustomerId: 'stripe_customer_id',
  stripeSubscriptionId: 'stripe_subscription_id',
  createdAt: 'created_at',
};

function userPayloadToSnakeCase(payload: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined) continue;
    const col = USER_CAMEL_TO_SNAKE[k] ?? k;
    out[col] = v;
  }
  return out;
}

// Columns an ordinary (user-token) request must never be able to set/modify. Mirrors the
// column-level GRANTs in migrations/supabase/rls-policies.sql (defense in depth at the app layer).
const PRIVILEGED_USER_COLUMNS = new Set([
  'role', 'subscription_tier', 'stripe_customer_id', 'stripe_subscription_id',
  'supplemental_statements_used', 'supplemental_statements_allowed',
  'password', 'email', 'id', 'created_at',
]);
function stripPrivilegedUserColumns(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) if (!PRIVILEGED_USER_COLUMNS.has(k)) out[k] = v;
  return out;
}

// Referral fields a user must never MODIFY directly (reward + payment-related + ownership).
// Mirrors the column GRANTs in rls-policies.sql. On UPDATE, users may only touch referred_email.
const PRIVILEGED_REFERRAL_COLUMNS = new Set([
  'id', 'referrer_id', 'referred_user_id', 'referral_code',
  'status', 'reward_amount', 'reward_paid_at', 'converted_at', 'created_at',
]);
function stripPrivilegedReferralColumns(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) if (!PRIVILEGED_REFERRAL_COLUMNS.has(k)) out[k] = v;
  return out;
}

// Reward/status/payment fields a user must never SET when CREATING a referral. (referrer_id is
// additionally forced to the caller's own id by the route + RLS WITH CHECK.) Users may supply only
// referrer_id, referral_code, referred_email, referred_user_id on insert.
const PRIVILEGED_REFERRAL_INSERT_COLUMNS = new Set([
  'id', 'status', 'reward_amount', 'reward_paid_at', 'converted_at', 'created_at',
]);
function stripPrivilegedReferralInsert(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) if (!PRIVILEGED_REFERRAL_INSERT_COLUMNS.has(k)) out[k] = v;
  return out;
}

// PostgREST returns snake_case columns, but the routes and client were built against the Insforge
// adapter's camelCase shape (e.g. routes compare `document.userId`). Map read results back to camelCase
// so provider parity holds — otherwise `existing.userId` is undefined and ownership checks mis-fire.
export function rowToCamel<T extends Record<string, any>>(row: T | null | undefined): any {
  if (!row || typeof row !== 'object') return row ?? undefined;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    const camel = k.replace(/_([a-z0-9])/g, (_m, c) => String(c).toUpperCase());
    out[camel] = v;
  }
  return out;
}
const rowsToCamel = (rows: any[] | null | undefined): any[] => Array.isArray(rows) ? rows.map(rowToCamel) : [];

// Write-side inverse of rowToCamel: the route layer builds payloads in the Insforge/Drizzle camelCase
// shape (e.g. `userId`, `conditionName`), but PostgREST requires exact snake_case column names. Convert
// camelCase keys to snake_case before insert/update so writes do not fail on unknown columns. Keys that
// are already snake_case are unchanged (no uppercase to convert); `undefined` values are dropped so they
// don't overwrite columns. Used ONLY for the veteran-data CRUD tables — users/referrals keep their own
// bespoke mappers (USER_CAMEL_TO_SNAKE, privileged-column strips), and Stripe tables are untouched.
export function keysToSnake(obj: Record<string, any> | null | undefined): Record<string, any> {
  if (!obj || typeof obj !== 'object') return obj as any;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    const snake = k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
    out[snake] = v;
  }
  return out;
}

/**
 * Supabase Storage Service
 * Implements IStorage using supabase-js (PostgREST) — user JWT client enforces RLS isolation. 
 */
export class SupabaseStorageService implements IStorage {
  private getClient(accessToken?: string) {
    return accessToken ? userClient(accessToken) : adminClient();
  }

  // User methods
  async getUser(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('users')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return data || undefined;
  }

  async getUserByEmail(email: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('users')
      .select()
      .eq('email', email)
      .maybeSingle();

    if (error) return undefined;
    return data || undefined;
  }

  async createUser(user: any, accessToken?: string): Promise<any> {
    // Note: User creation is handled by Supabase Auth, this is for additional user data.
    // Normalize to snake_case so the Postgres users table columns is satisfied.
    const row = userPayloadToSnakeCase(typeof user === 'object' && user !== null ? user : {});
    const { data, error } = await this.getClient(accessToken)
      .from('users')
      .insert([row])
      .select()
      .single();

    if (error) throw new Error(`Failed to create user: ${error.message}`);
    return data;
  }

  async updateUser(id: string, user: Partial<any>, accessToken?: string): Promise<any> {
    // The users table uses snake_case columns; PostgREST errors if camelCase keys are sent.
    let updates = userPayloadToSnakeCase(typeof user === 'object' && user !== null ? user : {});
    // Defense in depth: when a request carries a user token (self-service profile update), strip
    // privileged fields so role/subscription/payment/entitlement columns can never be escalated.
    // Service-role callers (no token — e.g. Stripe webhook, provisioning) may set them.
    if (accessToken) updates = stripPrivilegedUserColumns(updates);
    if (Object.keys(updates).length === 0) return this.getUser(id, accessToken);
    const { data, error } = await this.getClient(accessToken)
      .from('users')
      .update(updates)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) throw new Error(error.message || "Failed to update user profile.");
    return data || undefined;
  }

  // Service History methods
  async getServiceHistory(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('service_history')
      .select()
      .eq('user_id', userId)
      .order('date_entered', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async getServiceHistoryById(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('service_history')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async createServiceHistory(history: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('service_history')
      .insert([keysToSnake(history)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create service history: ${error.message}`);
    return rowToCamel(data);
  }

  async updateServiceHistory(id: string, history: Partial<any>, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('service_history')
      .update(keysToSnake(history))
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async deleteServiceHistory(id: string, accessToken?: string): Promise<void> {
    const { error } = await this.getClient(accessToken)
      .from('service_history')
      .delete()
      .eq('id', id);

    if (error) throw new Error(`Failed to delete service history: ${error.message}`);
  }

  // Medical Conditions methods
  async getMedicalConditions(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('medical_conditions')
      .select()
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async getMedicalConditionById(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('medical_conditions')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async createMedicalCondition(condition: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('medical_conditions')
      .insert([keysToSnake(condition)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create medical condition: ${error.message}`);
    return rowToCamel(data);
  }

  async updateMedicalCondition(id: string, condition: Partial<any>, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('medical_conditions')
      .update(keysToSnake(condition))
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async deleteMedicalCondition(id: string, accessToken?: string): Promise<void> {
    const { error } = await this.getClient(accessToken)
      .from('medical_conditions')
      .delete()
      .eq('id', id);

    if (error) throw new Error(`Failed to delete medical condition: ${error.message}`);
  }

  // Claims methods
  async getClaims(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('claims')
      .select()
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async getClaim(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('claims')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    // camelCase so the claim-scoped document route's ownership check (claim.userId) works.
    return rowToCamel(data);
  }

  async createClaim(claim: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('claims')
      .insert([keysToSnake(claim)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create claim: ${error.message}`);
    return rowToCamel(data);
  }

  async updateClaim(id: string, claim: Partial<any>, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('claims')
      .update({ ...keysToSnake(claim), updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async deleteClaim(id: string, accessToken?: string): Promise<void> {
    const { error } = await this.getClient(accessToken)
      .from('claims')
      .delete()
      .eq('id', id);

    if (error) throw new Error(`Failed to delete claim: ${error.message}`);
  }

  // Lay Statements methods
  async getLayStatements(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('lay_statements')
      .select()
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async getLayStatementById(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('lay_statements')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data); // camelCase so the route's existing.userId ownership check works
  }

  async getLayStatementsByClaim(claimId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('lay_statements')
      .select()
      .eq('claim_id', claimId)
      .order('created_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async createLayStatement(statement: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('lay_statements')
      .insert([keysToSnake(statement)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create lay statement: ${error.message}`);
    return rowToCamel(data);
  }

  async updateLayStatement(id: string, statement: Partial<any>, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('lay_statements')
      .update({ ...keysToSnake(statement), updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async deleteLayStatement(id: string, accessToken?: string): Promise<void> {
    const { error } = await this.getClient(accessToken)
      .from('lay_statements')
      .delete()
      .eq('id', id);

    if (error) throw new Error(`Failed to delete lay statement: ${error.message}`);
  }

  // Buddy Statements methods
  async getBuddyStatements(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('buddy_statements')
      .select()
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async getBuddyStatementById(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('buddy_statements')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data); // camelCase so the route's existing.userId ownership check works
  }

  async getBuddyStatementsByClaim(claimId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('buddy_statements')
      .select()
      .eq('claim_id', claimId)
      .order('created_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async createBuddyStatement(statement: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('buddy_statements')
      .insert([keysToSnake(statement)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create buddy statement: ${error.message}`);
    return rowToCamel(data);
  }

  async updateBuddyStatement(id: string, statement: Partial<any>, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('buddy_statements')
      .update(keysToSnake(statement))
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async deleteBuddyStatement(id: string, accessToken?: string): Promise<void> {
    const { error } = await this.getClient(accessToken)
      .from('buddy_statements')
      .delete()
      .eq('id', id);

    if (error) throw new Error(`Failed to delete buddy statement: ${error.message}`);
  }

  // Documents methods
  async getDocuments(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('documents')
      .select()
      .eq('user_id', userId)
      .order('uploaded_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async getDocumentById(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('documents')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async getDocumentsByClaim(claimId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('documents')
      .select()
      .eq('claim_id', claimId)
      .order('uploaded_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async createDocument(document: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('documents')
      .insert([keysToSnake(document)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create document: ${error.message}`);
    return rowToCamel(data);
  }

  async deleteDocument(id: string, accessToken?: string): Promise<void> {
    const { error } = await this.getClient(accessToken)
      .from('documents')
      .delete()
      .eq('id', id);

    if (error) throw new Error(`Failed to delete document: ${error.message}`);
  }

  // Appeals methods
  async getAppeals(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('appeals')
      .select()
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) return [];
    return rowsToCamel(data);
  }

  async getAppeal(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('appeals')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data); // camelCase so the route's appeal.userId ownership check works
  }

  async createAppeal(appeal: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('appeals')
      .insert([keysToSnake(appeal)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create appeal: ${error.message}`);
    return rowToCamel(data);
  }

  async updateAppeal(id: string, appeal: Partial<any>, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('appeals')
      .update({ ...keysToSnake(appeal), updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async deleteAppeal(id: string, accessToken?: string): Promise<void> {
    const { error } = await this.getClient(accessToken)
      .from('appeals')
      .delete()
      .eq('id', id);

    if (error) throw new Error(`Failed to delete appeal: ${error.message}`);
  }

  // Supplemental statement quota methods
  async getSupplementalStatus(userId: string, accessToken?: string): Promise<{ used: number; allowed: number }> {
    const { data, error } = await this.getClient(accessToken)
      .from('users')
      .select('supplemental_statements_used, supplemental_statements_allowed')
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) return { used: 0, allowed: 0 };
    return {
      used: data.supplemental_statements_used ?? 0,
      allowed: data.supplemental_statements_allowed ?? 0,
    };
  }

  async checkAndUseSupplementalStatement(userId: string, accessToken?: string): Promise<{ allowed: boolean; used?: number; allowedCount?: number }> {
    const status = await this.getSupplementalStatus(userId, accessToken);
    if (status.used >= status.allowed) {
      return { allowed: false };
    }
    // Optimistic locking: only update if supplemental_statements_used hasn't changed since we read it.
    // This prevents two simultaneous requests from both passing the quota check (race condition).
    // Entitlement columns are service-authoritative (column-locked from authenticated), so this
    // write uses the admin client, never the user token — a user cannot inflate their own quota.
    const { data, error } = await adminClient()
      .from('users')
      .update({ supplemental_statements_used: status.used + 1 })
      .eq('id', userId)
      .eq('supplemental_statements_used', status.used)
      .select('supplemental_statements_used, supplemental_statements_allowed')
      .maybeSingle();

    if (error) throw new Error(`Failed to update supplemental usage: ${error.message}`);
    if (!data) {
      // Another concurrent request already incremented — treat as quota exhausted
      return { allowed: false };
    }
    return { allowed: true, used: data.supplemental_statements_used, allowedCount: data.supplemental_statements_allowed };
  }

  async incrementSupplementalAllowed(userId: string, amount: number, accessToken?: string): Promise<void> {
    // Optimistic locking: read current value then conditionally update to prevent double-grants.
    // Service-authoritative entitlement write (column-locked from authenticated) — admin client only.
    const status = await this.getSupplementalStatus(userId, accessToken);
    const { error } = await adminClient()
      .from('users')
      .update({ supplemental_statements_allowed: status.allowed + amount })
      .eq('id', userId)
      .eq('supplemental_statements_allowed', status.allowed);

    if (error) throw new Error(`Failed to update supplemental allowed: ${error.message}`);
  }

  // Referral methods
  async getReferrals(userId: string, accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('referrals')
      .select()
      .eq('referrer_id', userId)
      .order('created_at', { ascending: false });

    if (error) return [];
    return data || [];
  }

  async getReferralById(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('referrals')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return data || undefined;
  }

  async getReferralByCode(code: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('referrals')
      .select()
      .eq('referral_code', code)
      .maybeSingle();

    if (error) return undefined;
    return data || undefined;
  }

  async createReferral(referral: any, accessToken?: string): Promise<any> {
    // When a user token is used, strip reward/status/payment fields so a referrer cannot grant
    // themselves a reward (or a "rewarded" status) at creation time. Defaults apply server-side.
    let payload = referral as Record<string, any>;
    if (accessToken) payload = stripPrivilegedReferralInsert(payload);
    const { data, error } = await this.getClient(accessToken)
      .from('referrals')
      .insert([payload])
      .select()
      .single();

    if (error) throw new Error(`Failed to create referral: ${error.message}`);
    return data;
  }

  async updateReferral(id: string, referral: Partial<any>, accessToken?: string): Promise<any> {
    // Referral rewards/status are service-authoritative. When a user token is used, strip privileged
    // fields so a referrer cannot grant themselves rewards or flip status to "rewarded" via the API.
    let payload = referral as Record<string, any>;
    if (accessToken) payload = stripPrivilegedReferralColumns(payload);
    if (Object.keys(payload).length === 0) return undefined;
    const { data, error } = await this.getClient(accessToken)
      .from('referrals')
      .update(payload)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return data || undefined;
  }

  async deleteReferral(id: string, accessToken?: string): Promise<boolean> {
    const { data, error } = await this.getClient(accessToken)
      .from('referrals')
      .delete()
      .eq('id', id)
      .select();

    if (error) return false;
    return (data?.length || 0) > 0;
  }

  async getReferralStats(userId: string, accessToken?: string): Promise<{ total: number; converted: number; rewards: number }> {
    const referrals = await this.getReferrals(userId, accessToken);
    const converted = referrals.filter((r: any) => r.status === 'registered' || r.status === 'claimed_filed' || r.status === 'rewarded');
    const totalRewards = referrals.reduce((sum: number, r: any) => sum + (r.reward_amount || 0), 0);
    return { total: referrals.length, converted: converted.length, rewards: totalRewards };
  }

  // Consultation methods
  async getConsultations(userId?: string, accessToken?: string): Promise<any[]> {
    const query = this.getClient(accessToken)
      .from('consultations')
      .select()
      .order('scheduled_date', { ascending: false });

    if (userId) {
      query.eq('user_id', userId);
    }

    const { data, error } = await query;
    if (error) return [];
    return rowsToCamel(data);
  }

  async getConsultation(id: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('consultations')
      .select()
      .eq('id', id)
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data); // camelCase so the route's consultation.userId ownership check works
  }

  async createConsultation(consultation: any, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('consultations')
      .insert([keysToSnake(consultation)])
      .select()
      .single();

    if (error) throw new Error(`Failed to create consultation: ${error.message}`);
    return rowToCamel(data);
  }

  async updateConsultation(id: string, consultation: Partial<any>, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('consultations')
      .update(keysToSnake(consultation))
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) return undefined;
    return rowToCamel(data);
  }

  async cancelConsultation(id: string, accessToken?: string): Promise<any> {
    return this.updateConsultation(id, { status: 'cancelled' }, accessToken);
  }

  // Site Stats methods
async getStat(key: string, accessToken?: string): Promise<number | null> {
  const { data, error } = await this.getClient(accessToken)
    .from("site_stats")
    .select("value")
    .eq("key", key)
    .maybeSingle();

  // Missing row OR any error -> treat as "doesn't exist"
  if (error || !data) return null;

  return typeof data.value === "number" ? data.value : null;
}

  async incrementStat(key: string, accessToken?: string): Promise<number> {
    // Get current value
    const currentValue = (await this.getStat(key, accessToken)) ?? 0;
const newValue = currentValue + 1;

    // Update or insert (PostgREST doesn't have upsert, so we try update first, then insert)
    const { data: updateData, error: updateError } = await this.getClient(accessToken)
      .from('site_stats')
      .update({ value: newValue, updated_at: new Date().toISOString() })
      .eq('key', key)
      .select()
      .maybeSingle();

    if (updateError || !updateData) {
      // If update failed, try insert
      const { data: insertData, error: insertError } = await this.getClient(accessToken)
        .from('site_stats')
        .insert([{ key, value: newValue }])
        .select()
        .single();

      if (insertError) throw new Error(`Failed to increment stat: ${insertError.message}`);
      return insertData?.value ?? newValue;
    }

    return updateData?.value ?? newValue;
  }

  async initializeStat(key: string, value: number, accessToken?: string): Promise<void> {
  const existing = await this.getStat(key, accessToken);

  // Only initialize if the stat truly doesn't exist
  if (existing == null) {
    const { error } = await this.getClient(accessToken)
      .from("site_stats")
      .insert([{ key, value }]);

    if (error) throw new Error(`Failed to initialize stat: ${error.message}`);
  }
}

  // Stripe methods - query from stripe schema
  async getStripeProducts(accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('stripe.products')
      .select()
      .eq('active', true)
      .order('created', { ascending: false });

    if (error) return [];
    return data || [];
  }

  async getStripePrices(accessToken?: string): Promise<any[]> {
    const { data, error } = await this.getClient(accessToken)
      .from('stripe.prices')
      .select()
      .eq('active', true)
      .order('created', { ascending: false });

    if (error) return [];
    return data || [];
  }

  async getStripeProduct(productId: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('stripe.products')
      .select()
      .eq('id', productId)
      .maybeSingle();

    if (error || !data) return undefined;
    return data;
  }

  async getStripeSubscription(subscriptionId: string, accessToken?: string): Promise<any> {
    const { data, error } = await this.getClient(accessToken)
      .from('stripe.subscriptions')
      .select()
      .eq('id', subscriptionId)
      .maybeSingle();

    if (error) return null;
    return data || null;
  }
}
