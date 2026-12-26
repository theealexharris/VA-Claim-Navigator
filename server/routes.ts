import type { Express } from "express";
import { createServer, type Server } from "http";
import rateLimit from "express-rate-limit";
import { isInsforgeAnonKeyConfigured } from "./insforge";
import { insforgeStorage } from "./insforge-storage";
import {
  requireAuth, optionalAuth, getSession,
  registerUser, signInUser, signOutUser, refreshAccessToken, verifyEmailDirect,
} from "./auth-provider";
import { getStorage } from "./storage-provider";
import { isSupabaseBackend } from "./supabase/env";
import { isRegistrationAllowed, registrationMode } from "./staging-access";
import * as affiliateStore from "./affiliateStore";
import { getAffiliateService } from "./affiliate/affiliateService";
import { sendMail } from "./mailer";
import { registerNarrativeRoutes } from "./documents/narrativeRoutes";
import { registerRegulatoryRoutes } from "./regulatory/regulatoryRoutes";
import { z } from "zod";
import { insertUserSchema, insertServiceHistorySchema, insertMedicalConditionSchema, insertClaimSchema, insertLayStatementSchema, insertBuddyStatementSchema, insertAppealSchema, insertReferralSchema, insertConsultationSchema, type User } from "@shared/schema";
import { getFeatureResearch, getConditionGuidance, generateLayStatementDraft, generateBuddyStatementTemplate, generateClaimMemorandum, analyzeMedicalRecords, type FeatureType, type ClaimMemorandumData } from "./ai-service";
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import { TEMP_UPLOAD_DIR } from "./constants";

// ─── In-memory account lockout ───────────────────────────────────────────────
// Tracks failed login attempts per email. Resets on successful login.
// In-memory only — resets on server restart, which is acceptable for this use case.
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
interface LockoutEntry { count: number; lockedUntil: number | null }
const loginAttempts = new Map<string, LockoutEntry>();

function checkLockout(email: string): { locked: boolean; msRemaining: number } {
  const entry = loginAttempts.get(email.toLowerCase());
  if (!entry || entry.lockedUntil === null) return { locked: false, msRemaining: 0 };
  if (Date.now() >= entry.lockedUntil) {
    loginAttempts.delete(email.toLowerCase());
    return { locked: false, msRemaining: 0 };
  }
  return { locked: true, msRemaining: entry.lockedUntil - Date.now() };
}

function recordFailedLogin(email: string): void {
  const key = email.toLowerCase();
  const entry = loginAttempts.get(key) ?? { count: 0, lockedUntil: null };
  entry.count += 1;
  if (entry.count >= LOCKOUT_THRESHOLD) {
    entry.lockedUntil = Date.now() + LOCKOUT_DURATION_MS;
  }
  loginAttempts.set(key, entry);
}

function clearLoginAttempts(email: string): void {
  loginAttempts.delete(email.toLowerCase());
}

// ─── Rate limiters ───────────────────────────────────────────────────────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please try again in 15 minutes." },
});

const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many contact requests. Please try again in an hour." },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many AI requests. Please try again later." },
});

/** Return a safe error message for 500s — never leak internal details in production */
function safeErrorMessage(error: any, fallback = "An unexpected error occurred"): string {
  if (process.env.NODE_ENV !== "production") return error?.message || fallback;
  // In production, Stripe errors are safe to surface (they describe config/usage problems,
  // not internal state). Expose them so operators/users can diagnose payment issues.
  const msg: string = error?.message || "";
  if (msg && (error?.type?.startsWith("Stripe") || /stripe|no such price|no such customer|invalid api key|payment/i.test(msg))) {
    return msg;
  }
  return fallback;
}

/** Redact PII for logs — shows enough to trace bugs without exposing raw data. */
const isProd = process.env.NODE_ENV === "production";
/** In production, mask the middle of an email: j***@example.com */
function maskEmail(email: string): string {
  if (!isProd) return email;
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local[0] ?? ""}***@${domain}`;
}
/** In production, show only the first 8 chars of a UUID */
function maskId(id: string): string {
  if (!isProd) return id;
  return `${id.slice(0, 8)}…`;
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Create Insforge storage service instance
  const storage = getStorage();

  /**
   * Ensure a users row exists for this session user.
   * All other tables (service_history, medical_conditions, claims, etc.) have FK → users.id.
   * If the row doesn't exist yet (e.g. user registered before the createUser flow was added),
   * we create a minimal placeholder row so FK inserts don't fail.
   * THROWS on critical failures (non-duplicate) so the caller can return a clear error.
   */
  // Returns the user row (snake_case from DB) — either existing or newly created.
  // Callers that don't need the row can ignore the return value.
  async function ensureUserRow(userId: string, email: string, accessToken: string): Promise<any> {
    // Step 1: Try to fetch existing row by ID (user-token, respects RLS read policy)
    const existing = await storage.getUser(userId, accessToken);
    if (existing) return existing;

    // Step 2: Row not found — INSERT using service-level client (no accessToken).
    // User-scoped tokens are blocked by RLS from inserting into the users table.
    console.log("[ENSURE-USER-ROW] No user row found, creating for:", maskId(userId));
    try {
      const created = await storage.createUser({
        id: userId,
        email,
        password: "",
        subscription_tier: "starter",
        role: "user",
        two_factor_enabled: false,
        profile_completed: false,
      }); // No accessToken → service-level client bypasses RLS INSERT restriction
      console.log("[ENSURE-USER-ROW] Created user row for:", maskId(userId));
      if (created) return created;
      // INSERT succeeded but RETURNING blocked by RLS — row IS in DB
      console.warn("[ENSURE-USER-ROW] INSERT returned no data for:", maskId(userId), "— using synthetic");
      return { id: userId, email, stripe_customer_id: null, stripe_subscription_id: null, subscription_tier: "starter", role: "user" };
    } catch (err: any) {
      const msg = err?.message || "";
      if (/duplicate|unique|23505/i.test(msg)) {
        // A row with this id OR email already exists.
        // First: try re-fetch by ID (fastest path — handles true race conditions)
        console.log("[ENSURE-USER-ROW] Duplicate key on INSERT, re-fetching by ID:", maskId(userId));
        const byId = await storage.getUser(userId, accessToken);
        if (byId) return byId;

        // ID re-fetch returned nothing → the duplicate is on EMAIL, not ID.
        // There is a stale users row with the same email but a different (old) ID.
        // Look it up so FK-dependent inserts use the real DB row id.
        console.warn("[ENSURE-USER-ROW] ID not found after duplicate — trying email fallback:", maskEmail(email));
        const byEmail = await storage.getUserByEmail(email, accessToken);
        if (byEmail) {
          console.log("[ENSURE-USER-ROW] Resolved via email. DB id:", maskId(byEmail.id), "| session id:", maskId(userId));
          return byEmail;
        }
        // RLS may block the user-token email read — retry with service-level client
        const byEmailService = await storage.getUserByEmail(email);
        if (byEmailService) {
          console.log("[ENSURE-USER-ROW] Resolved via email (service client). DB id:", maskId(byEmailService.id));
          return byEmailService;
        }
        // Completely unreadable — last-resort synthetic (FK will likely fail; log for investigation)
        console.error("[ENSURE-USER-ROW] Cannot resolve user row by ID or email:", maskId(userId), maskEmail(email));
        return { id: userId, email, stripe_customer_id: null, stripe_subscription_id: null, subscription_tier: "starter", role: "user" };
      }
      // Non-duplicate error is critical
      console.error("[ENSURE-USER-ROW] CRITICAL: Could not create user row:", msg);
      throw new Error(`Cannot initialize user record: ${msg}`);
    }
  }

  // Map DB user (snake_case) to API/frontend shape (camelCase).
  // Security: internal billing IDs (stripeCustomerId, stripeSubscriptionId) are NOT
  // included in the standard response — they are server-side-only fields used for
  // Stripe API calls. The frontend only needs subscriptionTier to gate features.
  function dbUserToApiUser(dbUser: any): any {
    if (!dbUser) return dbUser;
    return {
      id: dbUser.id,
      email: dbUser.email,
      firstName: dbUser.first_name,
      lastName: dbUser.last_name,
      phone: dbUser.phone,
      address: dbUser.address,
      city: dbUser.city,
      state: dbUser.state,
      zipCode: dbUser.zip_code,
      avatarUrl: dbUser.avatar_url,
      vaId: dbUser.va_id,
      // SSN is returned only for the authenticated user's own profile (self-service).
      // It is never returned in admin or cross-user contexts.
      ssn: dbUser.ssn ?? undefined,
      vaFileNumber: dbUser.va_file_number ?? undefined,
      subscriptionTier: dbUser.subscription_tier,
      role: dbUser.role,
      twoFactorEnabled: dbUser.two_factor_enabled,
      profileCompleted: dbUser.profile_completed,
      // stripeCustomerId and stripeSubscriptionId intentionally omitted from response:
      // they are internal billing identifiers not needed by the frontend.
      createdAt: dbUser.created_at,
    };
  }

  // Map API/frontend updates (camelCase) to DB columns (snake_case).
  // Security: only user-editable profile fields are in this map.
  // Server-controlled fields (role, subscriptionTier, stripe IDs) are blocked upstream
  // in the PATCH handler and also absent here so they cannot reach the DB via this path.
  function apiUpdatesToDbUpdates(updates: Record<string, any>): Record<string, any> {
    const ALLOWED_MAP: Record<string, string> = {
      firstName: "first_name",
      lastName: "last_name",
      phone: "phone",
      address: "address",
      city: "city",
      state: "state",
      zipCode: "zip_code",
      avatarUrl: "avatar_url",
      vaId: "va_id",
      ssn: "ssn",
      vaFileNumber: "va_file_number",
      // profileCompleted is set server-side in the PATCH handler only (not directly from client)
      profileCompleted: "profile_completed",
    };
    const db: Record<string, any> = {};
    for (const [k, v] of Object.entries(updates)) {
      if (v === undefined) continue;
      // Only map explicitly allowed fields — unknown keys are silently dropped
      if (ALLOWED_MAP[k]) {
        db[ALLOWED_MAP[k]] = v;
      }
    }
    return db;
  }

  // Auth config check – use same validation as insforge client (trimmed key, no placeholder)
  function getAuthConfigError(): string | null {
    // Supabase provider: configuration is validated fail-closed at startup; no Insforge key needed.
    if (isSupabaseBackend()) return null;
    if (!isInsforgeAnonKeyConfigured()) {
      return "Auth is not configured. Add INSFORGE_ANON_KEY to your .env (get it from your Insforge project dashboard) and restart the server.";
    }
    const base = (process.env.INSFORGE_API_BASE_URL || "").trim();
    if (base && /your-insforge|placeholder/i.test(base)) {
      return "Auth URL is not configured. Set INSFORGE_API_BASE_URL in .env to your Insforge backend URL.";
    }
    return null;
  }

  app.get("/api/auth/status", (_req, res) => {
    const err = getAuthConfigError();
    res.json({ authConfigured: !err, error: err ?? undefined });
  });

  // Auth routes
  app.post("/api/auth/register", authLimiter, async (req, res) => {
    try {
      const configErr = getAuthConfigError();
      if (configErr) {
        console.warn("[REGISTER] Blocked – auth not configured");
        return res.status(503).json({ message: configErr });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ message: "Invalid request body" });
      }
      const body = req.body as Record<string, unknown>;
      const email = typeof body.email === "string" ? body.email.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
      const lastName = typeof body.lastName === "string" ? body.lastName.trim() : "";

      if (!email) {
        return res.status(400).json({ message: "Email is required" });
      }
      if (!password) {
        return res.status(400).json({ message: "Password is required" });
      }
      if (password.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters" });
      }

      // Public-registration policy (staging locks this down; production default is "open").
      if (!isRegistrationAllowed(email)) {
        console.warn(`[REGISTER] Blocked by PUBLIC_REGISTRATION policy (${registrationMode()})`);
        return res.status(403).json({ message: "Registration is not available." });
      }

      const fullName = `${firstName} ${lastName}`.trim() || undefined;

      console.log(`[REGISTER] Attempting registration`);
      
      const result = await registerUser(email, password, fullName);
      
      console.log(`[REGISTER] Insforge response received`);
      
      // Handle null/undefined result
      if (!result) {
        console.error('[REGISTER] Insforge returned null/undefined result');
        return res.status(500).json({ message: "Registration service unavailable. Please try again." });
      }
      
      // Handle email verification required
      if (result.requireEmailVerification) {
        console.log(`[REGISTER] Email verification required for: ${maskEmail(email)}`);
        return res.json({ 
          message: "Please check your email to verify your account",
          requireEmailVerification: true 
        });
      }
      
      // Validate that we got user data back
      if (!result.user) {
        console.error('[REGISTER] No user in Insforge response');
        return res.status(500).json({ message: "Registration incomplete. Please try again." });
      }

      // Save user to navigator database so profile exists for dashboard and future requests
      let dbUser: any = null;
      if (result.accessToken) {
        try {
          const authUser = result.user as any;
          const userRow = {
            id: authUser.id,
            email: authUser.email || email,
            password: "", // Auth is handled by Insforge; placeholder for DB NOT NULL
            first_name: firstName ?? authUser.firstName ?? (authUser.profile?.name || "").split(" ")[0] ?? "",
            last_name: lastName ?? authUser.lastName ?? (authUser.profile?.name || "").split(" ").slice(1).join(" ") ?? "",
            subscription_tier: "starter",
            role: "user",
            two_factor_enabled: false,
            profile_completed: false,
          };
          dbUser = await storage.createUser(userRow); // Service-level client — user token blocked by RLS
          console.log(`[REGISTER] User saved to navigator: ${maskId(authUser.id)}`);
        } catch (createErr: any) {
          // User row may already exist (e.g. from a previous flow)
          if (createErr?.message?.includes("duplicate") || createErr?.message?.includes("unique") || createErr?.code === "23505") {
            dbUser = await storage.getUser(result.user.id, result.accessToken);
          } else {
            console.error("[REGISTER] Failed to save user to navigator:", createErr?.message);
          }
        }
      }
      
      // Increment stats (if we have an access token)
      if (result.accessToken) {
        try {
          await storage.incrementStat("vets_served", result.accessToken);
        } catch (statError) {
          console.error('[REGISTER] Failed to increment stats:', statError);
          // Don't fail registration for stats error
        }
      }
      
      console.log(`[REGISTER] Success`);
      
      // Return stored profile so dashboard can be populated from navigator data
      const apiUser = dbUser ? dbUserToApiUser(dbUser) : { id: result.user.id, email: result.user.email, firstName: firstName ?? "", lastName: lastName ?? "" };
      const regPayload: { user: any; accessToken?: string; refreshToken?: string } = { user: apiUser };
      if (result.accessToken) regPayload.accessToken = result.accessToken;
      if (result.refreshToken) regPayload.refreshToken = result.refreshToken;
      res.json(regPayload);
    } catch (error: any) {
      const errorMessage = String(error?.message || "Registration failed");
      console.error("[REGISTER] Error:", errorMessage);

      if (errorMessage.toLowerCase().includes("already") || errorMessage.toLowerCase().includes("exists")) {
        return res.status(409).json({ message: "An account with this email already exists." });
      }
      if (errorMessage.toLowerCase().includes("password")) {
        return res.status(400).json({ message: errorMessage });
      }
      // Config / key errors – tell user exactly what to fix
      if (/anon|api key|unauthorized|401|invalid key|invalid api|config/i.test(errorMessage.toLowerCase())) {
        return res.status(503).json({
          message: "Auth is not configured correctly. Set INSFORGE_ANON_KEY in .env (from your Insforge dashboard). Restart the dev server after changing .env.",
        });
      }
      // Network/connectivity – include config hint so it's not a dead end
      if (/network|fetch|econnrefused|timeout|unreachable/i.test(errorMessage.toLowerCase())) {
        return res.status(503).json({
          message: "Cannot reach the auth service. Check your internet connection and that INSFORGE_ANON_KEY and INSFORGE_API_BASE_URL in .env are correct. Restart the server after editing .env.",
        });
      }

      res.status(400).json({ message: errorMessage });
    }
  });

  app.post("/api/auth/login", authLimiter, async (req, res) => {
    try {
      const configErr = getAuthConfigError();
      if (configErr) {
        console.warn("[LOGIN] Blocked – auth not configured");
        return res.status(503).json({ message: configErr });
      }

      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required" });
      }

      // Account lockout check
      const lockout = checkLockout(email);
      if (lockout.locked) {
        const minutesLeft = Math.ceil(lockout.msRemaining / 60_000);
        return res.status(429).json({
          message: `Account temporarily locked due to too many failed attempts. Try again in ${minutesLeft} minute${minutesLeft !== 1 ? "s" : ""}.`,
        });
      }

      console.log(`[LOGIN] Attempting login`);

      const result = await signInUser(email, password);
      
      if (!result?.user) {
        console.error('[LOGIN] No user in Insforge response');
        return res.status(401).json({ message: "Invalid credentials" });
      }

      // Ensure user exists in navigator DB; never fail login if DB ops fail (auth already succeeded)
      let dbUser: any = null;
      try {
        dbUser = result.accessToken
          ? await storage.getUser(result.user.id, result.accessToken)
          : null;
        if (!dbUser && result.accessToken) {
          try {
            const authUser = result.user as any;
            const nameParts = (authUser.profile?.name || authUser.name || "").trim().split(/\s+/);
            const userRow = {
              id: authUser.id,
              email: authUser.email || email,
              password: "",
              first_name: nameParts[0] ?? "",
              last_name: nameParts.slice(1).join(" ") ?? "",
              subscription_tier: "starter",
              role: "user",
              two_factor_enabled: false,
              profile_completed: false,
            };
            dbUser = await storage.createUser(userRow); // Service-level client — user token blocked by RLS
            console.log(`[LOGIN] User saved to navigator: ${maskId(authUser.id)}`);
          } catch (createErr: any) {
            if (createErr?.message?.includes("duplicate") || createErr?.message?.includes("unique") || createErr?.code === "23505") {
              dbUser = await storage.getUser(result.user.id, result.accessToken);
            } else {
              console.warn('[LOGIN] Could not create user row (login still succeeds):', createErr?.message);
            }
          }
        }
      } catch (dbErr: any) {
        console.warn('[LOGIN] DB lookup/create failed (login still succeeds):', dbErr?.message);
      }

      const apiUser = dbUser ? dbUserToApiUser(dbUser) : result.user;
      const payload: { user: any; accessToken?: string; refreshToken?: string } = { user: apiUser };
      if (result.accessToken) payload.accessToken = result.accessToken;
      if (result.refreshToken) payload.refreshToken = result.refreshToken;

      clearLoginAttempts(email);
      console.log(`[LOGIN] Success for: ${maskEmail(email)}`);
      res.json(payload);
    } catch (error: any) {
      const msg = String(error?.message || "").toLowerCase();
      const statusCode = error?.statusCode ?? 0;
      console.error("[LOGIN] Error:", error?.message, "| statusCode:", statusCode, "| errorCode:", error?.errorCode);
      if (res.headersSent) return;

      // Track failed login attempts for lockout (only for actual credential failures, not config errors)
      const errCode = String(error?.errorCode || "").toLowerCase();
      const isCredentialFailure = statusCode === 401 && (errCode === "auth_unauthorized" || /invalid credentials/i.test(msg));
      if (isCredentialFailure && req.body?.email) {
        recordFailedLogin(req.body.email);
      }

      // Actual invalid credentials from Insforge → 401 (must check BEFORE the config catch-all)
      const errorCode = String(error?.errorCode || "").toLowerCase();
      if (
        statusCode === 401 && (errorCode === "auth_unauthorized" || /invalid credentials/i.test(msg))
      ) {
        const safeMsg = /verify|verification|email.*confirm/i.test(msg)
          ? "Please verify your email before signing in. Check your inbox for the verification link or code."
          : "Invalid email or password. If you recently signed up, make sure you've verified your email first.";
        return res.status(401).json({ message: safeMsg });
      }

      // Config / key / auth service unreachable → 503 with clear message
      if (
        statusCode === 401 && /invalid token|invalid key|anon|api key/i.test(errorCode)
        || /anon|api key|invalid key|invalid api|config|invalid token/i.test(msg)
      ) {
        return res.status(503).json({
          message: "Auth service is not configured correctly. Set INSFORGE_ANON_KEY and INSFORGE_API_BASE_URL in .env and restart the server.",
        });
      }
      if (/network|fetch|econnrefused|enotfound|timeout|econnrefused/i.test(msg)) {
        return res.status(503).json({
          message: "Cannot reach the auth service. Check INSFORGE_API_BASE_URL in .env and that the Insforge backend is reachable.",
        });
      }

      // Invalid credentials or unverified email → 401 with user-facing message
      const safeMessage =
        statusCode === 403 || /verify|verification|email.*confirm/i.test(msg)
          ? "Please verify your email before signing in. Check your inbox for the verification link or code."
          : "Invalid email or password. If you recently signed up, make sure you've verified your email first.";
      return res.status(401).json({ message: safeMessage });
    }
  });

  app.post("/api/auth/verify-email", async (req, res) => {
    try {
      const { email, code } = req.body;
      if (!email || !code) {
        return res.status(400).json({ message: "Email and verification code are required" });
      }
      const data = await verifyEmailDirect(email.trim(), String(code).trim());

      if (!data || !data.user) {
        return res.status(400).json({ message: "Verification failed. Please try again." });
      }

      // Verification succeeded – user is now logged in; save to navigator DB
      const authUser = data.user as any;
      let dbUser: any = null;
      if (data.accessToken && authUser) {
        try {
          dbUser = await storage.getUser(authUser.id, data.accessToken);
          if (!dbUser) {
            const nameParts = (authUser.profile?.name || authUser.name || "").trim().split(/\s+/);
            dbUser = await storage.createUser({
              id: authUser.id,
              email: authUser.email || email,
              password: "",
              first_name: nameParts[0] ?? "",
              last_name: nameParts.slice(1).join(" ") ?? "",
              subscription_tier: "starter",
              role: "user",
              two_factor_enabled: false,
              profile_completed: false,
            }); // Service-level client — user token blocked by RLS
          }
        } catch (dbErr: any) {
          console.warn("[VERIFY] DB save failed (verification still succeeded):", dbErr?.message);
        }
        try { await storage.incrementStat("vets_served", data.accessToken); } catch (_) {}
      }

      const apiUser = dbUser ? dbUserToApiUser(dbUser) : (authUser ?? { email });
      const verifyPayload: { user: any; accessToken?: string | null; refreshToken?: string | null } = { user: apiUser, accessToken: data.accessToken };
      if (data.refreshToken) verifyPayload.refreshToken = data.refreshToken;
      res.json(verifyPayload);
    } catch (error: any) {
      if (!res.headersSent) {
        const msg = error?.message || "Verification failed";
        const isExpired = /expired|invalid/i.test(msg);
        res.status(isExpired ? 400 : 500).json({ message: msg });
      }
    }
  });

  // Token refresh – client sends its refreshToken to get a new accessToken + refreshToken
  app.post("/api/auth/refresh", async (req, res) => {
    try {
      const { refreshToken } = req.body ?? {};
      if (!refreshToken || typeof refreshToken !== "string") {
        return res.status(400).json({ message: "refreshToken is required" });
      }

      const result = await refreshAccessToken(refreshToken.trim());

      if (!result?.accessToken) {
        return res.status(401).json({ message: "Token refresh failed. Please sign in again." });
      }

      res.json({
        accessToken: result.accessToken,
        refreshToken: result.refreshToken ?? null,
        user: result.user ?? null,
      });
    } catch (error: any) {
      console.error("[REFRESH] Error:", error?.message);
      if (!res.headersSent) {
        res.status(401).json({ message: "Session expired. Please sign in again." });
      }
    }
  });

  app.post("/api/auth/resend-verification", async (req, res) => {
    try {
      const { email } = req.body;
      if (!email || typeof email !== "string") {
        return res.status(400).json({ message: "Email is required" });
      }
      const { resendVerificationEmail: resendVerification } = await import("./insforge-auth");
      await resendVerification(email.trim());
      res.json({ success: true, message: "If an account exists, a new verification code has been sent." });
    } catch (error: any) {
      console.error("[resend-verification] Insforge error:", error?.message || error, error?.errorCode || "");
      if (!res.headersSent) {
        // Still return success to prevent user enumeration
        res.json({ success: true, message: "If an account exists, a new verification code has been sent." });
      }
    }
  });

  app.post("/api/auth/logout", async (req, res) => {
    try {
      const session = await getSession(req);
      if (session) {
        await signOutUser(session.accessToken);
      }
      res.json({ message: "Logged out successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/auth/change-password", requireAuth(), authLimiter, async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const { currentPassword, newPassword } = req.body ?? {};

      if (!currentPassword || !newPassword) {
        return res.status(400).json({ message: "currentPassword and newPassword are required" });
      }
      if (typeof newPassword !== "string" || newPassword.length < 6) {
        return res.status(400).json({ message: "New password must be at least 6 characters" });
      }
      if (currentPassword === newPassword) {
        return res.status(400).json({ message: "New password must be different from current password" });
      }

      const email = session.user.email;

      // Step 1: Verify current password by attempting sign-in
      try {
        await signInUser(email, currentPassword);
      } catch {
        return res.status(401).json({ message: "Current password is incorrect" });
      }

      // Step 2: Update password via Insforge REST API
      const { INSFORGE_BASE_URL } = await import("./insforge");
      const updateRes = await fetch(`${INSFORGE_BASE_URL}/api/auth/users/me`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({ password: newPassword }),
      });

      if (!updateRes.ok) {
        const errData = await updateRes.json().catch(() => null);
        const errMsg = errData?.message || "Failed to update password";
        return res.status(updateRes.status).json({ message: errMsg });
      }

      // Step 3: Invalidate other sessions by signing out (current session is still valid for the response)
      try {
        await signOutUser(session.accessToken);
      } catch {
        // Non-fatal: password was changed; client should log in again
      }

      res.json({ message: "Password updated successfully. Please sign in again with your new password." });
    } catch (error: any) {
      console.error("[CHANGE-PASSWORD] Error:", error?.message);
      if (!res.headersSent) {
        res.status(500).json({ message: "Failed to change password. Please try again." });
      }
    }
  });

  app.get("/api/auth/me", requireAuth(), async (req, res) => {
    const session = (req as any).insforgeSession;
    // Return stored navigator profile so dashboard is populated from DB
    const dbUser = await storage.getUser(session.user.id, session.accessToken);
    const user = dbUser ? dbUserToApiUser(dbUser) : session.user;
    res.json({ user });
  });

  // User profile routes - GET returns stored profile for dashboard population
  app.get("/api/users/profile", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const dbUser = await storage.getUser(session.user.id, session.accessToken);
      if (!dbUser) {
        return res.status(404).json({ message: "Profile not found" });
      }
      res.json(dbUserToApiUser(dbUser));
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/users/profile", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const user = session.user;
      const updates = { ...req.body };

      // ── Security: only allow user-editable profile fields ──────────────────
      // Explicitly block server-controlled fields to prevent privilege escalation.
      // Attackers could otherwise send { "role": "admin" } or { "subscriptionTier": "pro" }
      // and have them persisted to the database.
      const BLOCKED_UPDATE_FIELDS = [
        "role",               // privilege escalation
        "subscriptionTier",   // payment bypass
        "stripeCustomerId",   // Stripe account manipulation
        "stripeSubscriptionId", // subscription manipulation
        "twoFactorEnabled",   // 2FA bypass (managed separately)
        "password",           // must use dedicated endpoint
        "email",              // must use dedicated endpoint
        "id",                 // must never change
        "createdAt",          // immutable
      ];
      for (const field of BLOCKED_UPDATE_FIELDS) {
        delete updates[field];
      }
      
      // Check if this is the first time saving profile (for counter)
      const dbUser = await storage.getUser(user.id, session.accessToken);
      const profileCompleted = dbUser?.profile_completed ?? user.profileCompleted ?? user.profile?.profileCompleted ?? false;
      const isFirstProfileSave = !profileCompleted && 
        (updates.firstName || updates.lastName || updates.phone || updates.address);
      
      if (isFirstProfileSave) {
        updates.profileCompleted = true;
      }
      
      const dbUpdates = apiUpdatesToDbUpdates(updates);

      // SSN: strip formatting (dashes) before saving so DB stores digits-only ("123456789").
      // The API returns it only to the authenticated owner (dbUserToApiUser), ensuring privacy.
      // Do NOT delete it — persisting to DB is required so it survives cross-session/tab navigation.
      if (dbUpdates.ssn !== undefined) {
        // Normalise: keep digits only, or set null if empty string
        const digits = String(dbUpdates.ssn ?? "").replace(/\D/g, "");
        dbUpdates.ssn = digits || null;
      }

      // Include email so a new row can be created if user doesn't exist yet
      if (user.email && !dbUpdates.email) {
        dbUpdates.email = user.email;
      }

      // If there are no meaningful fields to save (ignoring the auto-added email), skip the DB write
      if (Object.keys(dbUpdates).filter(k => k !== 'email' && k !== 'ssn').length === 0 && !dbUpdates.ssn) {
        const current = dbUser ? dbUserToApiUser(dbUser) : { id: user.id, email: user.email };
        return res.json(current);
      }

      let updatedUser = await storage.updateUser(user.id, dbUpdates, session.accessToken);

      // If UPDATE matched no rows, the users row doesn't exist yet.
      // Try to INSERT it now (required so service_history FK and other FKs don't fail).
      if (!updatedUser) {
        try {
          updatedUser = await storage.createUser({
            id: user.id,
            email: user.email,
            password: "", // Placeholder — real auth is handled by Insforge SDK
            subscription_tier: "starter",
            role: "user",
            two_factor_enabled: false,
            profile_completed: false,
            ...dbUpdates,
          }); // Service-level client — user token blocked by RLS
          console.log("[PROFILE PATCH] Created missing user row for:", maskId(user.id));
        } catch (createErr: any) {
          const errMsg = String(createErr?.message || "");
          if (/duplicate|unique|23505/i.test(errMsg)) {
            // Row was created between our update check and insert (race condition) — re-fetch it
            updatedUser = await storage.getUser(user.id, session.accessToken);
          } else {
            // INSERT failed for another reason — log and return synthetic success so the
            // client doesn't get stuck. The user can still navigate; we'll retry on next save.
            console.warn("[PROFILE PATCH] Could not create user row:", errMsg);
          }
        }
      }

      // If we still have no row (creation failed), return a synthesized success so the client
      // can save to localStorage without blocking. All FK-dependent tables (service_history, etc.)
      // will fail until the row is created, but at least the profile page won't crash.
      if (!updatedUser) {
        const synthetic = dbUserToApiUser({ id: user.id, email: user.email, ...dbUpdates });
        return res.json(synthetic);
      }
      
      // Increment vets served counter on first profile save
      if (isFirstProfileSave) {
        await storage.incrementStat("vets_served", session.accessToken);
      }
      
      res.json(dbUserToApiUser(updatedUser));
    } catch (error: any) {
      const msg = String(error?.message || "Failed to save profile.").trim();
      console.error("[PROFILE PATCH] Error:", msg);
      if (!res.headersSent) res.status(500).json({ message: msg || "Failed to save changes. Please try again." });
    }
  });

  // Service History routes
  app.get("/api/service-history", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const history = await storage.getServiceHistory(session.user.id, session.accessToken);
      // Convert snake_case DB rows to camelCase for the frontend
      const mapped = (history || []).map((row: any) => ({
        id: row.id,
        userId: row.user_id ?? row.userId,
        branch: row.branch,
        component: row.component,
        dateEntered: row.date_entered ?? row.dateEntered,
        dateSeparated: row.date_separated ?? row.dateSeparated,
        mos: row.mos,
        deployments: row.deployments,
        createdAt: row.created_at ?? row.createdAt,
      }));
      res.json(mapped);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/service-history", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      console.log("[SERVICE-HISTORY POST] userId:", maskId(session.user.id), "| body keys:", Object.keys(req.body));

      // Ensure users row exists (service_history has FK → users.id).
      // Use the RETURNED row's id — it may differ from session.user.id if a stale row
      // exists in the DB with this email but a different (older) primary key.
      const userRow = await ensureUserRow(session.user.id, session.user.email, session.accessToken);
      const effectiveUserId = userRow?.id ?? session.user.id;

      // Build the snake_case DB row directly (avoid Zod type mismatches with Date vs string)
      const dateEnteredRaw = req.body.dateEntered;
      const dateSeparatedRaw = req.body.dateSeparated;

      if (!dateEnteredRaw) {
        return res.status(400).json({ message: "dateEntered is required" });
      }
      if (!req.body.branch) {
        return res.status(400).json({ message: "branch is required" });
      }
      if (!req.body.component) {
        return res.status(400).json({ message: "component is required" });
      }

      const dbRow: Record<string, any> = {
        user_id: effectiveUserId,
        branch: req.body.branch,
        component: req.body.component,
        date_entered: new Date(dateEnteredRaw).toISOString(),
        date_separated: dateSeparatedRaw ? new Date(dateSeparatedRaw).toISOString() : null,
        mos: req.body.mos || null,
        deployments: req.body.deployments || null,
      };

      console.log("[SERVICE-HISTORY POST] Inserting row for user:", maskId(effectiveUserId));
      const history = await storage.createServiceHistory(dbRow, session.accessToken);
      console.log("[SERVICE-HISTORY POST] Success, id:", history?.id);
      res.json(history);
    } catch (error: any) {
      console.error("[SERVICE-HISTORY POST] Error:", error.message);
      res.status(500).json({ message: error.message || "Failed to save service history" });
    }
  });

  app.patch("/api/service-history/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getServiceHistoryById(req.params.id, session.accessToken);
      if (!existing || (existing.user_id ?? existing.userId) !== session.user.id) {
        return res.status(404).json({ message: "Service history not found" });
      }
      // Convert camelCase updates to snake_case
      const dbUpdates: Record<string, any> = {};
      if (req.body.branch !== undefined) dbUpdates.branch = req.body.branch;
      if (req.body.component !== undefined) dbUpdates.component = req.body.component;
      if (req.body.dateEntered !== undefined) dbUpdates.date_entered = new Date(req.body.dateEntered).toISOString();
      if (req.body.dateSeparated !== undefined) dbUpdates.date_separated = req.body.dateSeparated ? new Date(req.body.dateSeparated).toISOString() : null;
      if (req.body.mos !== undefined) dbUpdates.mos = req.body.mos;
      if (req.body.deployments !== undefined) dbUpdates.deployments = req.body.deployments;
      const updated = await storage.updateServiceHistory(req.params.id, dbUpdates, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/service-history/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getServiceHistoryById(req.params.id, session.accessToken);
      if (!existing || (existing.user_id ?? existing.userId) !== session.user.id) {
        return res.status(404).json({ message: "Service history not found" });
      }
      await storage.deleteServiceHistory(req.params.id, session.accessToken);
      res.json({ message: "Deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Medical Conditions routes
  app.get("/api/medical-conditions", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const conditions = await storage.getMedicalConditions(session.user.id, session.accessToken);
      // Convert snake_case DB rows to camelCase for the frontend
      const mapped = (conditions || []).map((row: any) => ({
        id: row.id,
        userId: row.user_id ?? row.userId,
        conditionName: row.condition_name ?? row.conditionName,
        diagnosedDate: row.diagnosed_date ?? row.diagnosedDate,
        provider: row.provider,
        notes: row.notes,
        createdAt: row.created_at ?? row.createdAt,
      }));
      res.json(mapped);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/medical-conditions", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      // Ensure users row exists (medical_conditions has FK → users.id)
      const userRow = await ensureUserRow(session.user.id, session.user.email, session.accessToken);
      const effectiveUserId = userRow?.id ?? session.user.id;
      const body = {
        ...req.body,
        userId: effectiveUserId,
        diagnosedDate: req.body.diagnosedDate ? new Date(req.body.diagnosedDate) : null,
      };
      const data = insertMedicalConditionSchema.parse(body);
      // Convert camelCase schema output to snake_case DB columns
      const dbRow: Record<string, any> = {
        user_id: data.userId,
        condition_name: data.conditionName,
        diagnosed_date: data.diagnosedDate instanceof Date ? data.diagnosedDate.toISOString() : data.diagnosedDate ?? null,
        provider: data.provider ?? null,
        notes: data.notes ?? null,
      };
      const condition = await storage.createMedicalCondition(dbRow, session.accessToken);
      res.json(condition);
    } catch (error: any) {
      console.error("[MEDICAL-CONDITIONS POST] Error:", error.message);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/medical-conditions/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getMedicalConditionById(req.params.id, session.accessToken);
      if (!existing || (existing.user_id ?? existing.userId) !== session.user.id) {
        return res.status(404).json({ message: "Medical condition not found" });
      }
      // Convert camelCase updates to snake_case
      const dbUpdates: Record<string, any> = {};
      if (req.body.conditionName !== undefined) dbUpdates.condition_name = req.body.conditionName;
      if (req.body.diagnosedDate !== undefined) dbUpdates.diagnosed_date = req.body.diagnosedDate ? new Date(req.body.diagnosedDate).toISOString() : null;
      if (req.body.provider !== undefined) dbUpdates.provider = req.body.provider;
      if (req.body.notes !== undefined) dbUpdates.notes = req.body.notes;
      const updated = await storage.updateMedicalCondition(req.params.id, dbUpdates, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/medical-conditions/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getMedicalConditionById(req.params.id, session.accessToken);
      if (!existing || (existing.user_id ?? existing.userId) !== session.user.id) {
        return res.status(404).json({ message: "Medical condition not found" });
      }
      await storage.deleteMedicalCondition(req.params.id, session.accessToken);
      res.json({ message: "Deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Claims routes
  app.get("/api/claims", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const claims = await storage.getClaims(session.user.id, session.accessToken);
      res.json(claims);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/claims/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const claim = await storage.getClaim(req.params.id, session.accessToken);
      if (!claim || claim.userId !== session.user.id) {
        return res.status(404).json({ message: "Claim not found" });
      }
      res.json(claim);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/claims", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      // Ensure users row exists (claims has FK → users.id)
      const userRow = await ensureUserRow(session.user.id, session.user.email, session.accessToken);
      const effectiveUserId = userRow?.id ?? session.user.id;
      const data = insertClaimSchema.parse({ ...req.body, userId: effectiveUserId });
      const claim = await storage.createClaim(data, session.accessToken);
      res.json(claim);
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/claims/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getClaim(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Claim not found" });
      }
      const updated = await storage.updateClaim(req.params.id, req.body, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/claims/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getClaim(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Claim not found" });
      }
      await storage.deleteClaim(req.params.id, session.accessToken);
      res.json({ message: "Deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Lay Statements routes
  app.get("/api/lay-statements", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const { claimId } = req.query;
      
      if (claimId && typeof claimId === "string") {
        const claim = await storage.getClaim(claimId, session.accessToken);
        if (!claim || claim.userId !== session.user.id) {
          return res.status(404).json({ message: "Claim not found" });
        }
        const statements = await storage.getLayStatementsByClaim(claimId, session.accessToken);
        return res.json(statements);
      }
      
      const statements = await storage.getLayStatements(session.user.id, session.accessToken);
      res.json(statements);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/lay-statements", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const data = insertLayStatementSchema.parse({ ...req.body, userId: session.user.id });
      const statement = await storage.createLayStatement(data, session.accessToken);
      res.json(statement);
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/lay-statements/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getLayStatementById(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Lay statement not found" });
      }
      const updated = await storage.updateLayStatement(req.params.id, req.body, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/lay-statements/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getLayStatementById(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Lay statement not found" });
      }
      await storage.deleteLayStatement(req.params.id, session.accessToken);
      res.json({ message: "Deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Buddy Statements routes
  app.get("/api/buddy-statements", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const { claimId } = req.query;
      
      if (claimId && typeof claimId === "string") {
        const claim = await storage.getClaim(claimId, session.accessToken);
        if (!claim || claim.userId !== session.user.id) {
          return res.status(404).json({ message: "Claim not found" });
        }
        const statements = await storage.getBuddyStatementsByClaim(claimId, session.accessToken);
        return res.json(statements);
      }
      
      const statements = await storage.getBuddyStatements(session.user.id, session.accessToken);
      res.json(statements);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/buddy-statements", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const data = insertBuddyStatementSchema.parse({ ...req.body, userId: session.user.id });
      const statement = await storage.createBuddyStatement(data, session.accessToken);
      res.json(statement);
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/buddy-statements/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getBuddyStatementById(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Buddy statement not found" });
      }
      const updated = await storage.updateBuddyStatement(req.params.id, req.body, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/buddy-statements/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getBuddyStatementById(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Buddy statement not found" });
      }
      await storage.deleteBuddyStatement(req.params.id, session.accessToken);
      res.json({ message: "Deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Documents routes
  app.get("/api/documents", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const { claimId } = req.query;
      
      if (claimId && typeof claimId === "string") {
        const claim = await storage.getClaim(claimId, session.accessToken);
        if (!claim || claim.userId !== session.user.id) {
          return res.status(404).json({ message: "Claim not found" });
        }
        const documents = await storage.getDocumentsByClaim(claimId, session.accessToken);
        return res.json(documents);
      }
      
      const documents = await storage.getDocuments(session.user.id, session.accessToken);
      res.json(documents);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/documents/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getDocumentById(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Document not found" });
      }
      await storage.deleteDocument(req.params.id, session.accessToken);
      res.json({ message: "Deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Appeals routes
  app.get("/api/appeals", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const appeals = await storage.getAppeals(session.user.id, session.accessToken);
      res.json(appeals);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/appeals/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const appeal = await storage.getAppeal(req.params.id, session.accessToken);
      if (!appeal || appeal.userId !== session.user.id) {
        return res.status(404).json({ message: "Appeal not found" });
      }
      res.json(appeal);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/appeals", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const data = insertAppealSchema.parse({ ...req.body, userId: session.user.id });
      const appeal = await storage.createAppeal(data, session.accessToken);
      res.json(appeal);
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/appeals/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getAppeal(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Appeal not found" });
      }
      const updated = await storage.updateAppeal(req.params.id, req.body, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/appeals/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getAppeal(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Appeal not found" });
      }
      await storage.deleteAppeal(req.params.id, session.accessToken);
      res.json({ message: "Deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Referral routes
  app.get("/api/referrals", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const referrals = await storage.getReferrals(session.user.id, session.accessToken);
      res.json(referrals);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/referrals/stats", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const stats = await storage.getReferralStats(session.user.id, session.accessToken);
      res.json(stats);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/referrals/code/:code", async (req, res) => {
    try {
      const referral = await storage.getReferralByCode(req.params.code);
      if (!referral) {
        return res.status(404).json({ message: "Referral code not found" });
      }
      // Only expose validity - never leak internal user IDs to public
      res.json({ valid: true });
    } catch (error: any) {
      res.status(500).json({ message: "Failed to validate referral code" });
    }
  });

  app.post("/api/referrals", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const code = `VET${session.user.id.substring(0, 4).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const data = {
        referrerId: session.user.id,
        referralCode: code,
        referredEmail: req.body.referredEmail || null,
      };
      const referral = await storage.createReferral(data, session.accessToken);
      res.json(referral);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/referrals/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getReferralById(req.params.id, session.accessToken);
      if (!existing || existing.referrerId !== session.user.id) {
        return res.status(404).json({ message: "Referral not found" });
      }
      const updated = await storage.updateReferral(req.params.id, req.body, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/referrals/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getReferralById(req.params.id, session.accessToken);
      if (!existing || existing.referrerId !== session.user.id) {
        return res.status(404).json({ message: "Referral not found" });
      }
      await storage.deleteReferral(req.params.id, session.accessToken);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Consultation routes (public - no auth required for booking)
  app.get("/api/consultations", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const consultations = await storage.getConsultations(session.user.id, session.accessToken);
      res.json(consultations);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/consultations/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const consultation = await storage.getConsultation(req.params.id, session.accessToken);
      if (!consultation || consultation.userId !== session.user.id) {
        return res.status(404).json({ message: "Consultation not found" });
      }
      res.json(consultation);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/consultations", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const data = insertConsultationSchema.parse({
        ...req.body,
        userId: session.user.id,
        scheduledDate: new Date(req.body.scheduledDate),
      });
      const consultation = await storage.createConsultation(data, session.accessToken);
      res.json(consultation);
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid input", errors: error.errors });
      }
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/consultations/:id", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getConsultation(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Consultation not found" });
      }
      const updated = await storage.updateConsultation(req.params.id, req.body, session.accessToken);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/consultations/:id/cancel", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const existing = await storage.getConsultation(req.params.id, session.accessToken);
      if (!existing || existing.userId !== session.user.id) {
        return res.status(404).json({ message: "Consultation not found" });
      }
      const cancelled = await storage.cancelConsultation(req.params.id, session.accessToken);
      res.json(cancelled);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // AI Research Routes
  app.post("/api/ai/research", requireAuth(), aiLimiter, async (req, res) => {
    try {
      const { feature, query, context } = req.body;

      if (!feature || !query) {
        return res.status(400).json({ message: "Feature and query are required" });
      }

      if (typeof query === "string" && query.length > 2000) {
        return res.status(400).json({ message: "Query must be 2000 characters or fewer" });
      }

      const validFeatures: FeatureType[] = [
        "claim_builder", "evidence_automation", "warrior_coach",
        "lay_statement", "buddy_statement", "appeals_hub",
        "evidence_vault", "tdiu_calculator", "education_library"
      ];

      if (!validFeatures.includes(feature)) {
        return res.status(400).json({ message: "Invalid feature type" });
      }

      const response = await getFeatureResearch(feature, query, context);
      res.json({ response });
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "AI research request failed") });
    }
  });

  app.post("/api/ai/condition-guidance", requireAuth(), aiLimiter, async (req, res) => {
    try {
      const { conditionName } = req.body;

      if (!conditionName) {
        return res.status(400).json({ message: "Condition name is required" });
      }

      if (typeof conditionName === "string" && conditionName.length > 200) {
        return res.status(400).json({ message: "Condition name must be 200 characters or fewer" });
      }

      const guidance = await getConditionGuidance(conditionName);
      res.json(guidance);
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "Failed to get condition guidance") });
    }
  });

  app.post("/api/ai/generate-lay-statement", requireAuth(), async (req, res) => {
    try {
      const { conditionName, symptoms, dailyImpact, serviceConnection } = req.body;
      
      if (!conditionName || !symptoms || !dailyImpact || !serviceConnection) {
        return res.status(400).json({ message: "All fields are required" });
      }

      const draft = await generateLayStatementDraft(conditionName, symptoms, dailyImpact, serviceConnection);
      res.json({ draft });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/ai/generate-buddy-statement", requireAuth(), async (req, res) => {
    try {
      const { conditionName, relationship, observedSymptoms } = req.body;
      
      if (!conditionName || !relationship || !observedSymptoms) {
        return res.status(400).json({ message: "All fields are required" });
      }

      const template = await generateBuddyStatementTemplate(conditionName, relationship, observedSymptoms);
      res.json({ template });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Generate Claim Memorandum (AI-powered)
  const claimMemorandumSchema = z.object({
    // Safety: allow empty name gracefully (client may submit before profile is fully saved)
    veteranName: z.string().optional().default("Veteran"),
    ssn: z.string().optional().default(""),
    phone: z.string().optional().default(""),
    email: z.string().optional().default(""),
    branch: z.string().optional().default("United States Military"),
    conditions: z.array(z.object({
      // Allow empty-named conditions so validation never blocks generation
      name: z.string().optional().default("Unspecified Condition"),
      onsetDate: z.string().optional().default(""),
      frequency: z.string().optional().default("constant"),
      // symptoms: always coerce to array so server-side join never crashes
      symptoms: z.union([z.array(z.string()), z.null(), z.undefined()]).transform(v => Array.isArray(v) ? v : []),
      connectionType: z.string().optional().default("direct"),
      isPresumptive: z.boolean().optional().default(false),
      dailyImpact: z.string().optional().default("")
    })).min(1, "At least one condition is required"),
    evidence: z.array(z.object({
      type: z.string(),
      description: z.string().optional().default(""),
      fileName: z.string().optional(),
      // Pass category through so AI service nexus/buddy detection works correctly
      category: z.string().optional()
    })).optional().default([])
  });

  app.post("/api/ai/generate-claim-memorandum", requireAuth(), aiLimiter, async (req, res) => {
    try {
      const parseResult = claimMemorandumSchema.safeParse(req.body);

      if (!parseResult.success) {
        const fieldErrors = parseResult.error.flatten().fieldErrors;
        console.error("Claim memorandum schema validation failed:", fieldErrors);
        return res.status(400).json({
          message: "Invalid request data — please ensure your profile and conditions are saved correctly.",
          errors: fieldErrors
        });
      }

      const data = parseResult.data;
      const memorandum = await generateClaimMemorandum(data);
      if (!memorandum || memorandum.trim().length < 50) {
        return res.status(500).json({ message: "The AI returned an empty response. Please try again." });
      }
      res.json({ memorandum });
    } catch (error: any) {
      console.error("Claim memorandum generation error:", error);
      // Sanitize token/auth errors before sending to client
      const msg: string = error?.message || "";
      const isAuthErr = msg.toLowerCase().includes("invalid token") || msg.toLowerCase().includes("api key") || msg.toLowerCase().includes("authentication");
      res.status(500).json({
        message: isAuthErr
          ? "The AI service is temporarily unavailable. Please try again in a few minutes."
          : msg || "Failed to generate claim memorandum. Please try again."
      });
    }
  });

  // Milestone 3 (req. 9/10): submitting medical-record content to an AI provider REQUIRES
  // authentication; availability is provider-aware (fails closed when AI is disabled/unconfigured).
  app.post("/api/ai/analyze-medical-records", requireAuth(), aiLimiter, async (req, res) => {
    try {
      const { isAIAvailable } = await import("./ai");
      if (!isAIAvailable()) {
        console.warn("[ANALYZE] AI provider not configured — analysis unavailable");
        return res.status(503).json({
          message: "Analysis service is not configured. Please add conditions manually in the Conditions step.",
        });
      }

      const body = req.body && typeof req.body === "object" ? req.body : {};
      const { fileData, fileType, fileName, extractedText, serverFilePath, fileId, objectPath } = body;
      const fileDataLen = typeof fileData === "string" ? fileData.length : 0;
      const session = (req as any).insforgeSession;
      // REDACTED log: no filenames/ids/paths (PHI) — only shapes/sizes.
      console.log("[ANALYZE] Request received:", {
        fileDataLength: fileDataLen,
        fileType: fileType || "(none)",
        hasFileRef: !!(objectPath || fileId || serverFilePath),
        hasExtractedText: !!(extractedText && String(extractedText).trim()),
      });

      // ── Supabase mode (M4 req. 2): require a validated, USER-OWNED bucket reference. Arbitrary
      // server paths are rejected, and a reference outside the caller's own "u/<id>/" namespace is
      // forbidden (no cross-user file access). Download is ownership-checked by prefix before any
      // bytes are read or sent to an AI provider. ──
      if (isSupabaseBackend()) {
        if (serverFilePath) {
          return res.status(400).json({ message: "Server file paths are not permitted. Upload the document first." });
        }
        const rawRef = String(objectPath || fileId || "").trim().replace(/^\/objects\//, "");
        if (rawRef) {
          const { downloadUserFile, userObjectPrefix } = await import("./supabase/storage");
          const prefix = userObjectPrefix(session.user.id); // "u/<uid>/"
          if (!rawRef.startsWith(prefix)) {
            console.warn("[ANALYZE] Rejected cross-user/non-namespaced storage reference");
            return res.status(403).json({ message: "You do not have access to that file." });
          }
          let buf: Buffer;
          try { buf = (await downloadUserFile(rawRef)).buffer; }
          catch { return res.status(404).json({ message: "Uploaded file not found. Please re-upload the document." }); }
          const result = await analyzeMedicalRecords("", fileType || "application/octet-stream", fileName || "document", extractedText, buf);
          console.log(`[ANALYZE] Analysis complete: ${result.diagnoses.length} diagnoses found`);
          return res.json(result);
        }
        // No storage ref: fall through to the user's own submitted content (base64/extractedText) below.
      } else if (fileId || serverFilePath) {
        // ── InsForge / production path (UNCHANGED behavior): temp-dir reference. ──
        const fileRef = fileId ? String(fileId).trim() : String(serverFilePath).trim();
        // If fileRef looks like a basename (no path separators), resolve against TEMP_UPLOAD_DIR
        const isBasename = !fileRef.includes('/') && !fileRef.includes('\\') && !fileRef.includes('..');
        const resolvedPath = isBasename
          ? path.resolve(TEMP_UPLOAD_DIR, fileRef)
          : path.resolve(fileRef);
        const resolvedTempDir = path.resolve(TEMP_UPLOAD_DIR);

        if (!resolvedPath.startsWith(resolvedTempDir)) {
          console.error("[ANALYZE] Rejected: resolved path outside temp dir");
          return res.status(400).json({ message: "Invalid file path" });
        }
        if (!fs.existsSync(resolvedPath)) {
          console.error("[ANALYZE] File not found on disk");
          return res.status(404).json({ message: "Uploaded file not found on server. Please re-upload the document." });
        }

        const stats = fs.statSync(resolvedPath);
        console.log(`[ANALYZE] Reading file from disk (${(stats.size / (1024 * 1024)).toFixed(1)}MB)`);

        // Touch mtime so cleanup doesn't delete the file during long-running analysis
        try { fs.utimesSync(resolvedPath, new Date(), new Date()); } catch {}

        const fileBuffer = fs.readFileSync(resolvedPath);
        const result = await analyzeMedicalRecords(
          "",
          fileType || "application/octet-stream",
          fileName || "document",
          extractedText,
          fileBuffer
        );

        console.log(`[ANALYZE] Analysis complete: ${result.diagnoses.length} diagnoses found`);

        // Clean up temp file after successful analysis
        try { fs.unlinkSync(resolvedPath); } catch {}
        return res.json(result);
      }

      // Legacy path: base64 fileData in request body (for small files / fallback)
      if (!fileData && !extractedText) {
        console.error("[ANALYZE] No file data and no extracted text in request");
        return res.status(400).json({ message: "No file data received. Please re-upload the document." });
      }
      console.log(`[ANALYZE] Using legacy base64 path: fileData=${fileDataLen} chars`);
      const result = await analyzeMedicalRecords(
        fileData || "",
        fileType || "application/octet-stream",
        fileName || "document",
        extractedText
      );
      console.log(`[ANALYZE] Analysis complete: ${result.diagnoses.length} diagnoses found`);
      res.json(result);
    } catch (error: any) {
      const rawMessage = error?.message || "";
      const isTokenOrAuth =
        /invalid token|invalid_token|unauthorized|anon|api key|api_key|authentication|jwt|bearer|not configured|service key/i.test(rawMessage);
      console.error("[ANALYZE] Analysis error:", isTokenOrAuth ? "(token/auth — sanitized)" : "(error — see error type)", error?.name || "Error");
      const safeMessage = isTokenOrAuth
        ? "Analysis service is temporarily unavailable. Please add conditions manually in the Conditions step."
        : (rawMessage || "Failed to analyze medical records. Please try again.");
      res.status(isTokenOrAuth ? 503 : 500).json({ message: safeMessage });
    }
  });

  // Public stats endpoint (no auth required for landing page)
  app.get("/api/stats/vets-served", async (req, res) => {
    try {
      // Initialize the counter with starting value if it doesn't exist
      await storage.initializeStat("vets_served", 526);
      const count = await storage.getStat("vets_served");
      res.json({ count });
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "Failed to load stats") });
    }
  });

  // Stripe API routes - Query Stripe API directly (no database needed)
  app.get("/api/stripe/products", async (req, res) => {
    try {
      const { getUncachableStripeClient } = await import("./stripeClient");
      const stripe = await getUncachableStripeClient();
      const products = await stripe.products.list({ active: true });
      res.json({ data: products.data });
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "Failed to load products") });
    }
  });

  app.get("/api/stripe/prices", async (req, res) => {
    try {
      const { getUncachableStripeClient } = await import("./stripeClient");
      const stripe = await getUncachableStripeClient();
      const prices = await stripe.prices.list({ active: true });
      res.json({ data: prices.data });
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "Failed to load prices") });
    }
  });

  app.get("/api/stripe/publishable-key", async (req, res) => {
    try {
      const { getStripePublishableKey } = await import("./stripeClient");
      const key = await getStripePublishableKey();
      res.json({ publishableKey: key });
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "Failed to load Stripe key") });
    }
  });

  app.get("/api/stripe/status", async (_req, res) => {
    try {
      const hasKeys = !!(process.env.STRIPE_PUBLISHABLE_KEY && process.env.STRIPE_SECRET_KEY);
      const webhookConfigured = !!process.env.STRIPE_WEBHOOK_SECRET;
      res.json({
        connected: hasKeys,
        webhookConfigured,
        dashboardUrl: "https://dashboard.stripe.com",
      });
    } catch {
      res.json({ connected: false, webhookConfigured: false, dashboardUrl: "https://dashboard.stripe.com" });
    }
  });

  // Price IDs from env so you use your Stripe account's prices (avoids "no such price" errors)
  app.get("/api/stripe/price-ids", (_req, res) => {
    const pro = (process.env.STRIPE_PRICE_ID_PRO || "").trim();
    const deluxe = (process.env.STRIPE_PRICE_ID_DELUXE || "").trim();
    const business = (process.env.STRIPE_PRICE_ID_BUSINESS || "").trim();
    res.json({ pro: pro || null, deluxe: deluxe || null, business: business || null });
  });

  // Contact form endpoint
  const contactSchema = z.object({
    name: z.string().min(1, "Name is required"),
    email: z.string().email("Valid email is required"),
    subject: z.string().min(1, "Subject is required"),
    message: z.string().min(1, "Message is required"),
    contactType: z.enum(["admin", "billing"])
  });

  app.post("/api/contact", contactLimiter, async (req, res) => {
    try {
      const parseResult = contactSchema.safeParse(req.body);
      if (!parseResult.success) {
        return res.status(400).json({ 
          message: "Invalid form data", 
          errors: parseResult.error.flatten().fieldErrors 
        });
      }

      const { name, email, subject, message, contactType } = parseResult.data;
      
      console.log(`[CONTACT] Form submission received from ${name}`);

      res.json({
        success: true,
        message: "Your message has been received. We'll be in touch shortly."
      });
    } catch (error: any) {
      console.error("Contact form error:", error);
      res.status(500).json({ message: safeErrorMessage(error) });
    }
  });

  // Verify specific promo code
  app.get("/api/stripe/promo-codes/:id", requireAuth(), async (req, res) => {
    try {
      const { stripeService } = await import("./stripeService");
      const result = await stripeService.verifyPromotionCode(req.params.id);
      res.json(result);
    } catch (error: any) {
      console.error("Error verifying promo code:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // Supplemental statement quota endpoints
  app.get("/api/supplemental-statement/status", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const status = await storage.getSupplementalStatus(session.user.id, session.accessToken);
      res.json({ used: status.used, allowed: status.allowed, remaining: Math.max(0, status.allowed - status.used) });
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "Failed to fetch statement status") });
    }
  });

  app.post("/api/supplemental-statement/use", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const result = await storage.checkAndUseSupplementalStatement(session.user.id, session.accessToken);
      if (!result.allowed) {
        return res.status(402).json({ allowed: false, reason: "payment_required" });
      }
      res.json({ allowed: true, used: result.used, allowedCount: result.allowedCount });
    } catch (error: any) {
      res.status(500).json({ message: safeErrorMessage(error, "Failed to process statement use") });
    }
  });

  const checkoutSchema = z.object({
    priceId: z.string().min(1, "Price ID is required"),
    tier: z.enum(["pro", "deluxe", "business"]).optional().default("pro"),
    returnTo: z.enum(["dashboard", "claim-builder"]).optional().default("dashboard"),
    addonType: z.enum(["supplemental_statement"]).optional(),
  });

  app.post("/api/stripe/checkout", requireAuth(), async (req, res) => {
    try {
      const session = (req as any).insforgeSession;
      const user = session.user;
      
      const parseResult = checkoutSchema.safeParse(req.body);
      if (!parseResult.success) {
        return res.status(400).json({ 
          message: "Invalid request data", 
          errors: parseResult.error.flatten().fieldErrors 
        });
      }
      
      const { priceId, tier, returnTo, addonType } = parseResult.data;
      const successPath = returnTo === "claim-builder" ? "/dashboard/claim-builder" : "/dashboard";
      const cancelPath = returnTo === "claim-builder" ? "/dashboard/claim-builder" : "/dashboard";

      // Only allow price IDs configured in env (avoids "no such price" from wrong/hardcoded IDs)
      const allowedPro = (process.env.STRIPE_PRICE_ID_PRO || "").trim();
      const allowedDeluxe = (process.env.STRIPE_PRICE_ID_DELUXE || "").trim();
      const allowedBusiness = (process.env.STRIPE_PRICE_ID_BUSINESS || "").trim();
      const allowedSupplemental = (process.env.STRIPE_PRICE_ID_SUPPLEMENTAL || "").trim();
      const allowedIds = [allowedPro, allowedDeluxe, allowedBusiness, allowedSupplemental].filter(Boolean);
      if (!allowedIds.length) {
        return res.status(503).json({
          message: "Payment is not configured. Admin: set STRIPE_PRICE_ID_PRO and STRIPE_PRICE_ID_DELUXE in .env from your Stripe Dashboard.",
        });
      }
      if (!allowedIds.includes(priceId)) {
        return res.status(400).json({
          message: "Invalid price for this tier. Use the price IDs from your Stripe Dashboard and set STRIPE_PRICE_ID_PRO / STRIPE_PRICE_ID_DELUXE in .env.",
        });
      }

      // Protection against unauthorized subscription upgrades (M5 Part 2): the entitlement tier is
      // derived SERVER-SIDE from the actually-purchased priceId, never from the client-supplied `tier`.
      // (The client `tier` is used only for cosmetic success-URL text.) This prevents paying for a
      // lower tier while requesting a higher one via the metadata.
      // Add-on eligibility and tier are BOTH derived from the server-configured priceId (M6 #6),
      // never from client-supplied `tier`/`addonType`. A supplemental-statement price is an add-on
      // (no tier change); any plan price maps to its tier.
      const priceTierMap: Record<string, string> = {};
      if (allowedPro) priceTierMap[allowedPro] = "pro";
      if (allowedDeluxe) priceTierMap[allowedDeluxe] = "deluxe";
      if (allowedBusiness) priceTierMap[allowedBusiness] = "business";
      const isSupplementalPrice = !!allowedSupplemental && priceId === allowedSupplemental;
      const serverAddonType = isSupplementalPrice ? "supplemental_statement" : undefined;
      const entitledTier = priceTierMap[priceId] || "pro";

      const { stripeService } = await import("./stripeService");

      // Ensure users row exists. Use the RETURNED row's id — it may differ from
      // user.id if a stale row exists (same email, different primary key).
      const dbUser = await ensureUserRow(user.id, user.email, session.accessToken);
      if (!dbUser) {
        return res.status(404).json({ message: "User not found. Please save your profile first, then try again." });
      }
      // effectiveUserId = the real DB row id; needed for UPDATE so the row is actually found
      const effectiveUserId = dbUser.id ?? user.id;

      // Create or get customer (verify existing customer still exists in Stripe)
      // dbUser is raw snake_case from DB — use stripe_customer_id not stripeCustomerId
      let customerId = dbUser.stripe_customer_id ?? dbUser.stripeCustomerId ?? null;
      let needsNewCustomer = !customerId;

      if (customerId) {
        // Verify customer still exists in Stripe
        const exists = await stripeService.customerExists(customerId);
        if (!exists) {
          needsNewCustomer = true;
        }
      }

      if (needsNewCustomer) {
        const customer = await stripeService.createCustomer(user.email, effectiveUserId);
        customerId = customer.id;
        // Persist new Stripe customer id to DB — non-fatal if it fails (checkout still proceeds)
        try {
          await storage.updateUser(effectiveUserId, { stripeCustomerId: customer.id });
        } catch (dbErr: any) {
          console.warn("[CHECKOUT] Could not save Stripe customer id to DB:", dbErr?.message);
        }
      }

      // Create checkout session with metadata so webhook can update user tier / quota
      const successUrl = addonType
        ? `${req.protocol}://${req.get('host')}${successPath}?payment=success&tier=${tier}&addon_type=${addonType}`
        : `${req.protocol}://${req.get('host')}${successPath}?payment=success&tier=${tier}`;
      // Attribute the purchase to an affiliate if the visitor carries a ref cookie.
      const affiliateRef = affiliateStore.parseCookie(req.headers.cookie, "aff_ref");
      const checkoutSession = await stripeService.createCheckoutSession(
        customerId!,
        priceId,
        successUrl,
        `${req.protocol}://${req.get('host')}${cancelPath}?payment=cancelled`,
        undefined,
        {
          userId: user.id,
          tier: entitledTier, // server-derived from priceId, not client-supplied
          ...(serverAddonType ? { addon_type: serverAddonType } : {}), // server-derived, not client
          ...(affiliateRef ? { affiliate_ref: affiliateRef } : {}),
        }
      );

      res.json({ url: checkoutSession.url });
    } catch (error: any) {
      console.error("Stripe checkout error:", error.message);
      res.status(500).json({ message: safeErrorMessage(error, "Failed to create checkout session") });
    }
  });

  // File upload routes using Insforge storage
  const uploadRequestSchema = z.object({
    name: z.string().min(1).max(255),
    size: z.number().max(100 * 1024 * 1024).optional(), // 100MB max
    contentType: z.string().max(100).optional(),
  });

  app.post("/api/uploads/request-url", optionalAuth(), async (req, res) => {
    try {
      const parseResult = uploadRequestSchema.safeParse(req.body ?? {});
      if (!parseResult.success) {
        return res.status(400).json({
          error: "Invalid upload request",
          details: parseResult.error.flatten().fieldErrors,
        });
      }
      const { name, size, contentType } = parseResult.data;
      console.log("[UPLOAD-URL] Request received:", { name, size, contentType });

      const objectId = randomUUID();
      const storagePath = `uploads/${objectId}/${name}`;
      const uploadURL = `/api/storage/upload/${storagePath}`;
      const objectPath = `/objects/${storagePath}`;

      console.log("[UPLOAD-URL] Returning:", { uploadURL, objectPath });
      res.json({
        uploadURL,
        objectPath,
        metadata: { name, size, contentType },
      });
    } catch (error: any) {
      console.error("[UPLOAD-URL] Error generating upload path:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to generate upload path" });
      }
    }
  });

  // Serve/download files - requires auth, tries Insforge storage first, falls back to local temp directory
  app.get("/objects/:path(*)", optionalAuth(), async (req, res) => {
    try {
      const objectPath = req.params.path;
      const filePath = objectPath.replace(/^\/?objects\//, '');

      // Reject suspicious path components (path traversal defense)
      if (/(\.\.|%2e%2e|%252e)/i.test(filePath)) {
        return res.status(400).json({ error: "Invalid path" });
      }

      // Object storage: Insforge (default) handles its own auth/RLS. When the Supabase backend is
      // selected we do NOT call Insforge at all (isolation).
      if (isSupabaseBackend()) {
        // Supabase objects are namespaced "u/<userId>/...". Serving one REQUIRES an authenticated
        // session whose id owns the prefix — a user can never download another user's object, even
        // though the download itself uses the privileged storage client.
        if (filePath.startsWith("u/")) {
          const session = (req as any).authSession || (req as any).insforgeSession;
          if (!session) return res.status(401).json({ error: "Authentication required" });
          if (!filePath.startsWith(`u/${session.user.id}/`)) {
            return res.status(403).json({ error: "Forbidden" });
          }
          try {
            const { downloadUserFile } = await import("./supabase/storage");
            const { buffer, contentType } = await downloadUserFile(filePath);
            if (contentType) res.setHeader("Content-Type", contentType);
            return res.send(buffer);
          } catch {
            return res.status(404).json({ error: "File not found" });
          }
        }
        // SECURITY: in Supabase mode we do NOT serve non-namespaced paths from the local temp store.
        // Temp files are not tagged by owner, so serving them here would allow unauthorized/cross-user
        // access to another user's uploaded bytes via a guessed /objects/uploads/<uuid> path.
        // Persistent documents are always stored (and served) under the ownership-checked "u/<id>/"
        // namespace; authenticated uploads delete their temp copy. Anything else is not retrievable.
        return res.status(404).json({ error: "File not found" });
      } else {
        try {
          await insforgeStorage.serveFile(filePath, res);
          return;
        } catch (storageErr: any) {
          console.warn("Insforge storage serve failed, checking local files:", storageErr.message);
        }
      }

      // Fallback: look for the file in temp-uploads with strict path validation
      if (!fs.existsSync(TEMP_UPLOAD_DIR)) {
        return res.status(404).json({ error: "File not found" });
      }
      const files = fs.readdirSync(TEMP_UPLOAD_DIR);
      const normalizedPath = filePath.replace(/\//g, '_');

      // Only match if normalizedPath is specific enough (not just an extension)
      if (normalizedPath.length < 8) {
        return res.status(404).json({ error: "File not found" });
      }

      const matchingFile = files.find(f => f.endsWith(normalizedPath));
      if (matchingFile) {
        const localPath = path.resolve(TEMP_UPLOAD_DIR, matchingFile);
        const resolvedTempDir = path.resolve(TEMP_UPLOAD_DIR);

        // Ensure resolved path is within temp directory (prevents traversal)
        if (!localPath.startsWith(resolvedTempDir)) {
          return res.status(400).json({ error: "Invalid path" });
        }

        const buffer = fs.readFileSync(localPath);
        const ext = path.extname(filePath).toLowerCase();
        const mimeMap: Record<string, string> = {
          '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
          '.png': 'image/png', '.gif': 'image/gif', '.doc': 'application/msword',
          '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        };
        res.set({
          'Content-Type': mimeMap[ext] || 'application/octet-stream',
          'Content-Length': buffer.length.toString(),
        });
        return res.send(buffer);
      }

      res.status(404).json({ error: "File not found" });
    } catch (error: any) {
      console.error("Error serving file:", error.message);
      if (!res.headersSent) {
        res.status(404).json({ error: "File not found" });
      }
    }
  });

  // ─── Affiliate Program Stub Routes ──────────────────────────────────────────
  // These endpoints are called by the affiliate frontend pages.
  // They return structured 501 responses (not 404) so the frontend can show
  // "coming soon" gracefully instead of unhandled network errors.
  // All write routes are rate-limited to prevent abuse of the stubs.

  const affiliateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests. Please try again later." },
  });

  // Affiliate accounts are persisted via the self-contained affiliateStore
  // (file-backed, cookie sessions). Signup notices route to the admin desk.
  const AFFILIATE_NOTIFY_EMAIL = "Admindesk@vaclaimnavigator.com";

  // Cookie-session auth middleware for affiliate portal routes.
  const requireAffiliate = async (req: any, res: any, next: any) => {
    const token = affiliateStore.parseCookie(req.headers.cookie, affiliateStore.AFFILIATE_COOKIE);
    const affiliateId = token ? affiliateStore.verifySession(token) : null;
    if (!affiliateId) return res.status(401).json({ message: "Not authenticated." });
    let affiliate;
    try {
      affiliate = await getAffiliateService().getById(affiliateId);
    } catch (err) {
      // A durable-store read error must NOT masquerade as "not authenticated" (M7 #7).
      return res.status(503).json({ message: "Affiliate service temporarily unavailable." });
    }
    if (!affiliate) return res.status(401).json({ message: "Not authenticated." });
    req.affiliate = affiliate;
    next();
  };

  // Public: affiliate registration — creates the account, logs them in, returns their link.
  app.post("/api/affiliates/register", affiliateLimiter, async (req, res) => {
    const { email, firstName, lastName, password, phone, website, promoMethod } = req.body || {};
    if (!email || !firstName || !lastName || !password) {
      return res.status(400).json({ message: "firstName, lastName, email, and password are required." });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ message: "Password must be at least 8 characters." });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
      return res.status(400).json({ message: "Please provide a valid email address." });
    }
    try {
      const affiliate = await getAffiliateService().createAffiliate({ email, firstName, lastName, password, phone, website, promoMethod });
      const baseUrl = process.env.PUBLIC_APP_URL || "https://www.vaclaimnavigator.com";
      const affiliateLink = `${baseUrl}/?ref=${affiliate.code}`;
      const token = affiliateStore.signSession(affiliate.id);
      res.setHeader("Set-Cookie", affiliateStore.buildSessionCookie(token));
      // Notify the admin desk of the new partner (no personal inboxes).
      console.log(`[AFFILIATE] New signup ${maskEmail(String(email))} — code ${affiliate.code}. Notify ${AFFILIATE_NOTIFY_EMAIL}`);
      return res.status(201).json({
        success: true,
        affiliateCode: affiliate.code,
        affiliateLink,
        notifyEmail: AFFILIATE_NOTIFY_EMAIL,
        message: "Your affiliate account is active. Share your unique link to earn 20% recurring commission.",
      });
    } catch (err: any) {
      const msg = err?.message || "Registration failed.";
      const status = msg.toLowerCase().includes("already") ? 409 : 400;
      return res.status(status).json({ message: msg });
    }
  });

  // Public: affiliate login — sets the session cookie.
  app.post("/api/affiliates/login", affiliateLimiter, async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required." });
    }
    let affiliate;
    try {
      affiliate = await getAffiliateService().verifyLogin(String(email), String(password));
    } catch (err) {
      return res.status(503).json({ message: "Affiliate service temporarily unavailable." });
    }
    if (!affiliate) {
      return res.status(401).json({ message: "Invalid email or password." });
    }
    const token = affiliateStore.signSession(affiliate.id);
    res.setHeader("Set-Cookie", affiliateStore.buildSessionCookie(token));
    return res.json({ success: true, affiliate: affiliateStore.publicView(affiliate) });
  });

  // Public: affiliate forgot password (transactional email not yet configured —
  // always return 200 to prevent account enumeration).
  app.post("/api/affiliates/forgot-password", affiliateLimiter, (_req, res) => {
    return res.json({ message: "If an affiliate account exists with that email, a reset link has been sent." });
  });

  // Authenticated: current affiliate profile
  app.get("/api/affiliates/me", requireAffiliate, (req: any, res) => {
    return res.json(affiliateStore.publicView(req.affiliate));
  });

  // Authenticated: performance stats
  app.get("/api/affiliates/stats", requireAffiliate, async (req: any, res) => {
    try {
      return res.json(await getAffiliateService().statsFor(req.affiliate));
    } catch (err) {
      return res.status(503).json({ message: "Affiliate stats temporarily unavailable." });
    }
  });

  // Public: record an affiliate link click and drop a 30-day attribution cookie.
  // Called by the app when a visitor lands with ?ref=CODE.
  app.post("/api/affiliates/track", affiliateLimiter, async (req, res) => {
    const code = String((req.body && req.body.ref) || req.query.ref || "").trim();
    if (!code) return res.status(400).json({ message: "ref is required." });
    let matched = false;
    try {
      matched = await getAffiliateService().recordClick(code);
    } catch (err) {
      // Click tracking is best-effort; a durable-store error should not break the visitor flow.
      return res.json({ ok: true, tracked: false });
    }
    if (matched) {
      const isProd = process.env.NODE_ENV === "production";
      const maxAge = 30 * 24 * 60 * 60; // 30 days
      const attrs = [
        `aff_ref=${encodeURIComponent(code.toUpperCase())}`,
        "Path=/",
        "SameSite=Lax",
        `Max-Age=${maxAge}`,
      ];
      if (isProd) attrs.push("Secure");
      res.setHeader("Set-Cookie", attrs.join("; "));
    }
    // Always 200 so we never reveal whether a code exists.
    return res.json({ ok: true, tracked: matched });
  });

  // Authenticated: referral list (real conversions attributed to this affiliate)
  app.get("/api/affiliates/referrals", requireAffiliate, async (req: any, res) => {
    try {
      return res.json(await getAffiliateService().referralsFor(req.affiliate.id));
    } catch (err) {
      return res.status(503).json({ message: "Affiliate referrals temporarily unavailable." });
    }
  });

  // Authenticated: marketing assets (managed by admin; empty until assets are added)
  app.get("/api/affiliates/assets", requireAffiliate, (_req, res) => {
    return res.json([]);
  });

  // Authenticated: update profile / password
  app.patch("/api/affiliates/settings", requireAffiliate, affiliateLimiter, async (req: any, res) => {
    const { firstName, lastName, email, currentPassword, newPassword, confirmPassword } = req.body || {};
    if (newPassword && newPassword !== confirmPassword) {
      return res.status(400).json({ message: "New passwords do not match." });
    }
    let result;
    try {
      result = await getAffiliateService().updateAffiliate(req.affiliate.id, { firstName, lastName, email, currentPassword, newPassword });
    } catch (err) {
      return res.status(503).json({ message: "Affiliate service temporarily unavailable." });
    }
    if (result.error) return res.status(400).json({ message: result.error });
    return res.json({ success: true, affiliate: affiliateStore.publicView(result.affiliate!) });
  });

  // Authenticated: update payout method
  app.patch("/api/affiliates/payout-method", requireAffiliate, affiliateLimiter, async (req: any, res) => {
    const { paypalEmail, bankAccount } = req.body || {};
    let result;
    try {
      result = await getAffiliateService().updateAffiliate(req.affiliate.id, { paypalEmail, bankAccount });
    } catch (err) {
      return res.status(503).json({ message: "Affiliate service temporarily unavailable." });
    }
    if (result.error) return res.status(400).json({ message: result.error });
    return res.json({ success: true });
  });

  // Authenticated: logout — clears the session cookie
  app.post("/api/affiliates/logout", (_req, res) => {
    res.setHeader("Set-Cookie", affiliateStore.buildClearCookie());
    return res.json({ success: true });
  });

  // Admin affiliate routes (Insforge-authenticated; management UI wiring is separate)
  const affiliateAdminStub = (_req: any, res: any) => res.json([]);
  app.get("/api/affiliates/admin", requireAuth(), affiliateAdminStub);
  app.post("/api/affiliates/admin/assets", requireAuth(), affiliateLimiter, (_req, res) => res.status(201).json({ success: true }));
  app.delete("/api/affiliates/admin/assets/:id", requireAuth(), (_req, res) => res.json({ success: true }));
  app.patch("/api/affiliates/admin/:id/status", requireAuth(), affiliateLimiter, (_req, res) => res.json({ success: true }));
  app.post("/api/affiliates/admin/:id/payout", requireAuth(), affiliateLimiter, (_req, res) => res.json({ success: true }));

  // ─── Onboarding Consulting Call — booking ───────────────────────────────────
  // Accepts a booking, emails a confirmation to the veteran and a notification
  // (with all form details) to the admin desk. SMTP is configured via env vars
  // (see server/mailer.ts). Rate-limited to prevent abuse.
  const BOOKING_NOTIFY_EMAIL = "admindesk@vaclaimnavigator.com";
  const bookingLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many booking requests. Please try again shortly." },
  });

  app.post("/api/consultations/book", bookingLimiter, async (req, res) => {
    const { fullName, email, phone, subject, date, time } = req.body || {};

    // Validate required fields.
    if (!fullName || !email || !phone || !subject || !date || !time) {
      return res.status(400).json({
        message: "Full name, email, phone, subject, date, and time are all required.",
      });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
      return res.status(400).json({ message: "Please provide a valid email address." });
    }

    // Strip CR/LF and cap length — prevents email header injection when these
    // values are used in Subject / addresses, and blocks oversized payloads.
    const oneLine = (s: any, max = 200) => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
    const cleanEmail = oneLine(email, 254);
    const cleanName = oneLine(fullName, 120);
    const cleanPhone = oneLine(phone, 40);
    const cleanSubject = oneLine(subject, 1000);
    const cleanDate = oneLine(date, 60);
    const cleanTime = oneLine(time, 40);

    // Escape user input before embedding in HTML email bodies (XSS-safe).
    const esc = (s: string) =>
      String(s).replace(/[&<>"']/g, (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string),
      );

    const safe = {
      fullName: esc(cleanName),
      email: esc(cleanEmail),
      phone: esc(cleanPhone),
      subject: esc(cleanSubject),
      date: esc(cleanDate),
      time: esc(cleanTime),
    };

    // 1) Confirmation email to the veteran who booked.
    const userHtml = `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1f2937">
        <h2 style="color:#1e3a5f">Your Onboarding Consulting Call is booked</h2>
        <p>Hi ${safe.fullName},</p>
        <p>Thank you for booking an Onboarding Consulting Call with VA Claim Navigator. Here are your details:</p>
        <table style="border-collapse:collapse;width:100%;margin:16px 0">
          <tr><td style="padding:6px 0;font-weight:bold">Date:</td><td>${safe.date}</td></tr>
          <tr><td style="padding:6px 0;font-weight:bold">Time:</td><td>${safe.time}</td></tr>
          <tr><td style="padding:6px 0;font-weight:bold">Subject:</td><td>${safe.subject}</td></tr>
        </table>
        <p><strong>One of our staff members will be in touch with you within one business day.</strong></p>
        <p style="color:#6b7280;font-size:12px">VA Claim Navigator is an independent private platform and is not affiliated with the U.S. Department of Veterans Affairs.</p>
      </div>`;

    // 2) Notification email to the admin desk with all form details.
    const adminHtml = `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1f2937">
        <h2 style="color:#1e3a5f">New Onboarding Consulting Call booking</h2>
        <table style="border-collapse:collapse;width:100%;margin:16px 0">
          <tr><td style="padding:6px 0;font-weight:bold">Full Name:</td><td>${safe.fullName}</td></tr>
          <tr><td style="padding:6px 0;font-weight:bold">Email:</td><td>${safe.email}</td></tr>
          <tr><td style="padding:6px 0;font-weight:bold">Phone:</td><td>${safe.phone}</td></tr>
          <tr><td style="padding:6px 0;font-weight:bold">Subject/Issue:</td><td>${safe.subject}</td></tr>
          <tr><td style="padding:6px 0;font-weight:bold">Requested Date:</td><td>${safe.date}</td></tr>
          <tr><td style="padding:6px 0;font-weight:bold">Requested Time:</td><td>${safe.time}</td></tr>
        </table>
      </div>`;

    try {
      const [userResult, adminResult] = await Promise.all([
        sendMail({
          to: cleanEmail,
          subject: "Your Onboarding Consulting Call is booked — VA Claim Navigator",
          html: userHtml,
          text: `Hi ${cleanName}, your Onboarding Consulting Call is booked for ${cleanDate} at ${cleanTime}. One of our staff members will be in touch with you within one business day.`,
        }),
        sendMail({
          to: BOOKING_NOTIFY_EMAIL,
          replyTo: cleanEmail,
          subject: oneLine(`New booking: ${cleanSubject} — ${cleanName}`, 200),
          html: adminHtml,
          text: `New Onboarding Consulting Call booking\nName: ${cleanName}\nEmail: ${cleanEmail}\nPhone: ${cleanPhone}\nSubject: ${cleanSubject}\nDate: ${cleanDate}\nTime: ${cleanTime}`,
        }),
      ]);

      console.log(
        `[BOOKING] ${maskEmail(cleanEmail)} — ${cleanDate} ${cleanTime} | user email ${userResult.ok ? "sent" : "skipped"}, admin email ${adminResult.ok ? "sent" : "skipped"}`,
      );

      // Success even if SMTP is unconfigured, so the UX popup still shows and the
      // booking is logged; emailed reflects whether mail actually went out.
      return res.status(201).json({
        success: true,
        emailed: userResult.ok && adminResult.ok,
        message: "One of our staff members will be in touch with you within one business day.",
      });
    } catch (err: any) {
      console.error("[BOOKING] Failed:", err?.message || err);
      return res.status(500).json({ message: "Could not process your booking. Please try again." });
    }
  });

  // Public Personal Narrative — editable preview + DOCX/PDF export (neutral template only).
  registerNarrativeRoutes(app);

  // Regulatory reference library (verified-only) + admin update mechanism.
  registerRegulatoryRoutes(app);

  return httpServer;
}
