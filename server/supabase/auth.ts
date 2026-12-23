/**
 * Supabase authentication (server-side) — local JWT verification via JWKS.
 *
 * Validates: signature (JWKS/asymmetric), issuer, audience, expiration, and extracts
 * the user identity (sub/email). Mirrors the requireInsforgeAuth contract so routes can
 * swap without change: on success it sets (req as any).user and (req as any).authSession.
 *
 * The SECRET key is NOT used here — token verification needs only the public JWKS.
 */
import type { Request, Response, NextFunction } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { getSupabaseConfig } from "./env";

export interface SupabaseAuthUser {
  id: string;            // JWT sub
  email?: string;
  role?: string;
  claims: JWTPayload;
}
export interface SupabaseSession {
  accessToken: string;
  user: SupabaseAuthUser;
}

let _jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
function jwks() {
  if (_jwks) return _jwks;
  const { jwksUrl } = getSupabaseConfig();
  _jwks = createRemoteJWKSet(new URL(jwksUrl)); // cached + auto-rotated
  return _jwks;
}

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) return null;
  const t = h.substring(7).trim();
  return t || null;
}

/** Verify a bare Supabase access token (signature/issuer/audience/exp). Null on any failure. */
export async function verifySupabaseToken(token: string): Promise<SupabaseSession | null> {
  if (!token) return null;
  try {
    const { url } = getSupabaseConfig();
    const expectedIssuer = `${url.replace(/\/$/, "")}/auth/v1`;
    const { payload } = await jwtVerify(token, jwks(), {
      issuer: expectedIssuer,
      audience: "authenticated",
      // jose enforces exp/nbf automatically; small clock tolerance for skew.
      clockTolerance: 5,
    });
    if (!payload.sub) return null;
    return {
      accessToken: token,
      user: {
        id: String(payload.sub),
        email: typeof payload.email === "string" ? payload.email : undefined,
        role: typeof payload.role === "string" ? payload.role : undefined,
        claims: payload,
      },
    };
  } catch (err: any) {
    // Routine 401s (expired/invalid) are not logged as noise.
    if (err?.code && err.code !== "ERR_JWT_EXPIRED" && err.code !== "ERR_JWS_SIGNATURE_VERIFICATION_FAILED") {
      console.warn("[AUTH:supabase] token verify failed:", err.code);
    }
    return null;
  }
}

/** Verify a Supabase access token from the request. Returns null on any failure (expired/invalid). */
export async function getSupabaseSession(req: Request): Promise<SupabaseSession | null> {
  const token = bearer(req);
  if (!token) return null;
  return verifySupabaseToken(token);
}

/** Require a valid Supabase session. 401 when absent/invalid. */
export function requireSupabaseAuth() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await getSupabaseSession(req);
      if (!session) return res.status(401).json({ message: "Unauthorized. Please sign in again." });
      (req as any).authSession = session;
      // Back-compat: existing routes read req.insforgeSession ({ accessToken, user }). The Supabase
      // session has the same shape, so set it too — routes work unchanged under either provider.
      (req as any).insforgeSession = session;
      (req as any).user = session.user;
      next();
    } catch (error: any) {
      console.error("[AUTH:supabase] middleware error:", error?.message);
      return res.status(500).json({ message: "Authentication service error. Please try again." });
    }
  };
}

/** Attach session if present; never rejects. */
export function optionalSupabaseAuth() {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const session = await getSupabaseSession(req).catch(() => null);
    if (session) {
      (req as any).authSession = session;
      (req as any).insforgeSession = session; // back-compat shape for existing routes
      (req as any).user = session.user;
    }
    next();
  };
}
