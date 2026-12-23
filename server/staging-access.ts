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
import { timingSafeEqual, createHmac } from "node:crypto";

const STAGING_COOKIE = "vcn_staging";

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

/** The staging access token — an HMAC over the lock secret. Knowing it proves owner authorization. */
function stagingAccessToken(): string {
  const secret = process.env.STAGING_LOCK_PASSWORD || "";
  return createHmac("sha256", secret).update("vcn-staging-access-v1").digest("hex");
}

function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

function hasValidBasic(req: Request): boolean {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    const user = decoded.slice(0, idx);
    const pass = decoded.slice(idx + 1);
    return safeEqual(user, process.env.STAGING_LOCK_USER!) && safeEqual(pass, process.env.STAGING_LOCK_PASSWORD!);
  } catch {
    return false;
  }
}

/**
 * Owner-only staging access gate for the ENTIRE site, including /api and /objects.
 *
 * Bearer-compatible: the gate never reads the Authorization header for API calls (that carries the
 * app JWT). Instead it accepts ANY of three independent proofs of owner authorization:
 *   1) a valid `vcn_staging` cookie (set automatically after a Basic sign-in on the app shell);
 *   2) HTTP Basic credentials (browser page load) — on success it issues the cookie;
 *   3) an `X-Staging-Access` header equal to the access token (non-browser clients / test scripts).
 *
 * Because the SPA loads the shell via Basic (→ cookie), its later `fetch` calls send the cookie
 * alongside `Authorization: Bearer <jwt>` with no header collision. Unauthorized visitors have none
 * of the three proofs, so even otherwise-public API endpoints are unreachable. /healthz stays open.
 * No-op when STAGING_LOCK_USER/PASSWORD are unset (e.g. production).
 */
export function stagingSiteLock() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!stagingLockEnabled()) return next();
    if (req.path === "/healthz") return next(); // readiness probe must stay reachable

    const token = stagingAccessToken();

    // (1) Already-authorized browser session via signed cookie.
    const cookie = readCookie(req, STAGING_COOKIE);
    if (cookie && safeEqual(cookie, token)) return next();

    // (3) Non-browser client (test scripts, tooling) presenting the access token out-of-band.
    const headerToken = (req.headers["x-staging-access"] as string) || "";
    if (headerToken && safeEqual(headerToken, token)) return next();

    // (2) Basic credentials on an app-shell load — issue the cookie for subsequent API/asset calls.
    if (hasValidBasic(req)) {
      const secure = (req.headers["x-forwarded-proto"] || "").toString().includes("https") || req.secure;
      res.setHeader(
        "Set-Cookie",
        `${STAGING_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${secure ? "; Secure" : ""}`,
      );
      return next();
    }

    // Denied. Prompt Basic for browser navigations; plain 401 (no challenge) for API/XHR clients.
    const accept = (req.headers["accept"] || "").toString();
    if (accept.includes("text/html")) {
      res.setHeader("WWW-Authenticate", 'Basic realm="VA Claim Navigator Staging"');
      return res.status(401).send("Staging access requires authorization.");
    }
    return res.status(401).json({ message: "Staging access requires authorization." });
  };
}

/** Exposed for tests/tooling: the current staging access token (empty when lock not configured). */
export function stagingAccessTokenForTooling(): string {
  return stagingLockEnabled() ? stagingAccessToken() : "";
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
