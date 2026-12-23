/**
 * Supabase adapter — environment & configuration (staging migration).
 *
 * ADDITIVE / PROVIDER-GATED: nothing here runs unless BACKEND_PROVIDER="supabase".
 * The existing Insforge path remains the default so current functionality is preserved.
 *
 * NEVER log secret values. Values are read from the hosting secret store only.
 */

export type BackendProvider = "insforge" | "supabase";

export function backendProvider(): BackendProvider {
  return process.env.BACKEND_PROVIDER === "supabase" ? "supabase" : "insforge";
}
export const isSupabaseBackend = (): boolean => backendProvider() === "supabase";

/** Names only — values come from Render's secret store. */
export interface SupabaseConfig {
  url: string;
  secretKey: string;      // sb_secret_... — server-only, bypasses RLS
  publishableKey?: string; // sb_publishable_... — RLS-safe; NOT required server-side
  jwksUrl: string;        // for local JWT (JWKS) verification
  databaseUrl: string;    // transaction pooler (runtime)
}

function req(name: string): string {
  const v = (process.env[name] || "").trim();
  if (!v) throw new Error(`[supabase] Missing required env var ${name} (set it in the hosting secret store).`);
  return v;
}

export function getSupabaseConfig(): SupabaseConfig {
  return {
    url: req("SUPABASE_URL"),
    secretKey: req("SUPABASE_SECRET_KEY"),
    publishableKey: (process.env.SUPABASE_PUBLISHABLE_KEY || "").trim() || undefined,
    jwksUrl: req("SUPABASE_JWKS_URL"),
    databaseUrl: req("DATABASE_URL"),
  };
}

/**
 * Does the SERVER-SIDE auth workflow need the publishable key? NO.
 * - Server verifies JWTs locally via JWKS (public) and performs admin ops with the SECRET key.
 * - The publishable key is only for a browser client calling Supabase directly (RLS-safe),
 *   which this architecture does not do (the frontend calls the Express /api).
 */
export const SERVER_AUTH_NEEDS_PUBLISHABLE_KEY = false;
