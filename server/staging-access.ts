/**
 * Staging access controls (additive, env-gated, INERT in production unless configured).
 *
 * 1) Owner-only site lock — HTTP Basic Auth over the whole site when STAGING_LOCK_USER and
 *    STAGING_LOCK_PASSWORD are set. /healthz is exempt so Render's health check still passes.
 *    Production does not set these, so it is unaffected.
 *
 * 2) Public-registration restriction — PUBLIC_REGISTRATION controls who may register:
 *      "open"      (default) : anyone (current production behavior)
 *      "closed"              : registration disabled (403)
 *      "allowlist"           : only emails in REGISTRATION_ALLOWLIST (comma-separated)
 *
 * NEVER logs secret values.
 */
import type { Request, Response, NextFunction } from "express";
import { timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** True when the owner-only site lock is configured. */
export function stagingLockEnabled(): boolean {
  return !!(process.env.STAGING_LOCK_USER && process.env.STAGING_LOCK_PASSWORD);
}

/**
 * HTTP Basic Auth gate for the entire site (owner-only staging access).
 * No-op when STAGING_LOCK_USER/PASSWORD are unset (e.g. production).
 */
export function stagingSiteLock() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!stagingLockEnabled()) return next();
    if (req.path === "/healthz") return next(); // readiness probe must stay reachable
    // Exempt API and object routes: they carry their own Authorization: Bearer (JWT) and enforce
    // per-route auth. The Basic site lock uses the same header, so gating /api here would block the
    // SPA's authenticated calls. The HTML app shell and static assets remain locked (owner-only load);
    // protected APIs still return 401 without a valid token, and registration is governed separately.
    if (req.path.startsWith("/api/") || req.path.startsWith("/objects/")) return next();

    const header = req.headers.authorization || "";
    if (header.startsWith("Basic ")) {
      try {
        const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
        const idx = decoded.indexOf(":");
        const user = decoded.slice(0, idx);
        const pass = decoded.slice(idx + 1);
        if (safeEqual(user, process.env.STAGING_LOCK_USER!) && safeEqual(pass, process.env.STAGING_LOCK_PASSWORD!)) {
          return next();
        }
      } catch { /* fall through to 401 */ }
    }
    res.setHeader("WWW-Authenticate", 'Basic realm="VA Claim Navigator Staging"');
    return res.status(401).send("Staging access requires authorization.");
  };
}

export type RegistrationMode = "open" | "closed" | "allowlist";
export function registrationMode(): RegistrationMode {
  const m = (process.env.PUBLIC_REGISTRATION || "open").trim().toLowerCase();
  return m === "closed" || m === "allowlist" ? (m as RegistrationMode) : "open";
}

/** Whether a given email may register under the current PUBLIC_REGISTRATION policy. */
export function isRegistrationAllowed(email: string): boolean {
  const mode = registrationMode();
  if (mode === "open") return true;
  if (mode === "closed") return false;
  const allow = (process.env.REGISTRATION_ALLOWLIST || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return allow.includes((email || "").trim().toLowerCase());
}
