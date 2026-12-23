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
  const { url, publishableKey, secretKey } = getSupabaseConfig();
  // Prefer the RLS-safe publishable key as the apikey when available; the user's
  // Authorization header is what scopes the request to their identity under RLS.
  const apiKey = publishableKey || secretKey;
  return createClient(url, apiKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}
