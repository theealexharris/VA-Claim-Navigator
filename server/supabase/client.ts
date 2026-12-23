/**
 * Supabase clients (server-side).
 * - adminClient: uses the SECRET key. Bypasses RLS. Restrict to administrative /
 *   service operations only (user provisioning, storage admin, maintenance).
 * - userClient(jwt): acts AS the end user (their access token). Subject to RLS —
 *   this is the least-privilege path for ordinary per-user requests.
 *
 * Lazy singletons so importing this module never connects or throws at load.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig, getPublishableKey } from "./env";

let _admin: SupabaseClient | null = null;

/**
 * Privileged client (secret key). Bypasses RLS — use ONLY for admin/service operations
 * (user provisioning via auth.admin.*, storage admin, service reads/writes).
 *
 * SESSION-FREE AND SHARED: this is a singleton with persistSession/autoRefresh disabled. It must
 * NEVER be used to sign a customer in (signInWithPassword / verifyOtp / refreshSession) — those
 * operations store a user session in the GoTrue client's memory and attach that user's JWT to all
 * subsequent PostgREST calls, which would (a) make privileged reference queries silently run AS that
 * user (RLS-filtered, often empty) and (b) leak one customer's session into shared admin operations.
 * Session-creating auth flows use authClient() (a fresh, non-shared publishable-key client) instead.
 */
export function adminClient(): SupabaseClient {
  if (_admin) return _admin;
  const { url, secretKey } = getSupabaseConfig();
  _admin = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return _admin;
}

/**
 * Fresh, NON-SHARED client (publishable key) for a SINGLE session-creating auth operation
 * (sign-in / verify-OTP / refresh). A new instance is returned on every call so one customer's
 * session can never bleed into another's — and never into the privileged admin client. The
 * publishable key is RLS-safe; the session is not persisted (tokens are returned to the caller).
 */
export function authClient(): SupabaseClient {
  const { url } = getSupabaseConfig();
  const publishableKey = getPublishableKey();
  return createClient(url, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

/**
 * Least-privilege client scoped to a single end user's JWT. All queries run under
 * that user's identity, so RLS enforces per-customer data isolation.
 */
export function userClient(accessToken: string): SupabaseClient {
  const { url, publishableKey } = getSupabaseConfig();
  // CRITICAL (customer isolation): the apikey must NEVER be the secret/service_role key
  // here — PostgREST would then run as service_role and BYPASS RLS even with a user
  // Authorization header. Use the RLS-safe publishable key when configured; otherwise use
  // the user's own JWT as the apikey (role=authenticated). Both keep RLS in force, so
  // every query is scoped to auth.uid() and a user can never read another user's rows.
  const apiKey = publishableKey || accessToken;
  return createClient(url, apiKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}
