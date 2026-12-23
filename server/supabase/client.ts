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
import { getSupabaseConfig } from "./env";

let _admin: SupabaseClient | null = null;

/** Privileged client (secret key). Use ONLY for admin/service operations. */
export function adminClient(): SupabaseClient {
  if (_admin) return _admin;
  const { url, secretKey } = getSupabaseConfig();
  _admin = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return _admin;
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
