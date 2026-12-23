/**
 * Supabase auth operations (register / sign-in / verify / refresh / sign-out).
 *
 * Mirrors the Insforge auth op return shapes so routes are provider-agnostic:
 *   registerUser      -> { user, accessToken, refreshToken, requireEmailVerification }
 *   signInUser        -> { user, accessToken, refreshToken }
 *   verifyEmailDirect -> { user, accessToken, refreshToken }
 *   refreshAccessToken-> { user, accessToken, refreshToken }
 *   signOutUser(token)
 *
 * Session model (customer-isolation safe):
 *   - Account PROVISIONING uses the SECRET-key admin client (auth.admin.createUser / admin.signOut) —
 *     admin API calls that never establish a user session.
 *   - Session CREATION (signInWithPassword / verifyOtp / refreshSession) uses a FRESH, NON-SHARED
 *     publishable-key authClient() per call, so a customer's session is never stored on the shared
 *     privileged admin client and cannot leak into service/reference queries.
 *
 * STAGING / item 9 — outbound customer communications stay INACTIVE:
 *   admin.createUser({ email_confirm: true }) provisions a confirmed account WITHOUT
 *   sending any confirmation email. No transactional email is triggered here.
 */
import { adminClient, authClient } from "./client";

function sessionShape(user: any, session: any) {
  return {
    user,
    accessToken: session?.access_token ?? null,
    refreshToken: session?.refresh_token ?? null,
  };
}

export async function registerUser(email: string, password: string, name?: string) {
  const admin = adminClient();
  // Create a confirmed account (no email sent). Idempotency/duplicate handling is in the route.
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: name ? { name } : undefined,
  });
  if (createErr) throw new Error(createErr.message || "Registration failed");

  // Issue a session via password grant on a fresh, non-shared publishable-key client.
  const { data: signIn, error: signErr } = await authClient().auth.signInWithPassword({ email, password });
  if (signErr) {
    // Account exists but session couldn't be issued — surface as verification step rather than a hard error.
    return { user: created.user, accessToken: null, refreshToken: null, requireEmailVerification: false };
  }
  return { ...sessionShape(signIn.user, signIn.session), requireEmailVerification: false };
}

export async function signInUser(email: string, password: string) {
  const { data, error } = await authClient().auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message || "Invalid email or password");
  return sessionShape(data.user, data.session);
}

export async function verifyEmailDirect(email: string, otp: string) {
  const { data, error } = await authClient().auth.verifyOtp({ email, token: otp, type: "email" });
  if (error) throw new Error(error.message || "Verification failed");
  return sessionShape(data.user, data.session);
}

export async function refreshAccessToken(refreshToken: string) {
  const { data, error } = await authClient().auth.refreshSession({ refresh_token: refreshToken });
  if (error) throw new Error(error.message || "Session refresh failed");
  return sessionShape(data.user, data.session);
}

export async function signOutUser(accessToken?: string) {
  if (!accessToken) return;
  // Revoke the specific JWT (scope: the session for this token).
  try {
    await adminClient().auth.admin.signOut(accessToken);
  } catch {
    /* best-effort revocation; expired/invalid tokens are already unusable */
  }
}
