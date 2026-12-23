/**
 * Backend auth provider selector.
 *
 * Routes call requireAuth()/optionalAuth()/getSession() instead of the Insforge-specific
 * functions. The active provider is chosen by BACKEND_PROVIDER:
 *   - "supabase" -> Supabase JWKS verification (server/supabase/auth.ts)
 *   - otherwise  -> Insforge (default; production path preserved)
 *
 * FAIL-SECURE: when Supabase is selected, a missing/invalid configuration throws
 * (surfaced as 401/500) — it NEVER silently falls back to Insforge.
 */
import type { Request, Response, NextFunction } from "express";
import { isSupabaseBackend } from "./supabase/env";
import {
  requireInsforgeAuth, optionalInsforgeAuth, getInsforgeSession,
  registerUser as insforgeRegister, signInUser as insforgeSignIn,
  signOutUser as insforgeSignOut, refreshAccessToken as insforgeRefresh,
  verifyEmailDirect as insforgeVerify,
} from "./insforge-auth";
import { requireSupabaseAuth, optionalSupabaseAuth, getSupabaseSession } from "./supabase/auth";
import {
  registerUser as supabaseRegister, signInUser as supabaseSignIn,
  signOutUser as supabaseSignOut, refreshAccessToken as supabaseRefresh,
  verifyEmailDirect as supabaseVerify,
} from "./supabase/auth-ops";

export function requireAuth() {
  return isSupabaseBackend() ? requireSupabaseAuth() : requireInsforgeAuth();
}

export function optionalAuth() {
  return isSupabaseBackend() ? optionalSupabaseAuth() : optionalInsforgeAuth();
}

/** Unified session accessor (returns the provider's session shape or null). */
export async function getSession(req: Request): Promise<any | null> {
  return isSupabaseBackend() ? getSupabaseSession(req) : getInsforgeSession(req);
}

// ─── Provider-gated auth operations (register / sign-in / verify / refresh / sign-out) ─
export function registerUser(email: string, password: string, name?: string) {
  return isSupabaseBackend() ? supabaseRegister(email, password, name) : insforgeRegister(email, password, name);
}
export function signInUser(email: string, password: string) {
  return isSupabaseBackend() ? supabaseSignIn(email, password) : insforgeSignIn(email, password);
}
export function verifyEmailDirect(email: string, otp: string) {
  return isSupabaseBackend() ? supabaseVerify(email, otp) : insforgeVerify(email, otp);
}
export function refreshAccessToken(refreshToken: string) {
  return isSupabaseBackend() ? supabaseRefresh(refreshToken) : insforgeRefresh(refreshToken);
}
export function signOutUser(accessToken?: string) {
  return isSupabaseBackend() ? supabaseSignOut(accessToken) : insforgeSignOut(accessToken);
}

/** Re-exported for symmetry; not all providers use middleware identically. */
export type { Request, Response, NextFunction };
