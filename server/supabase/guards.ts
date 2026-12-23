/**
 * Fail-closed safeguard for staging migrations/seeds.
 *
 * Prevents migration/seed scripts from EVER connecting to a production database.
 * A script must call assertStagingTarget() before opening any connection. It throws
 * (fail-closed) unless the operator has explicitly marked the target as staging AND
 * the connection string does not look like production.
 *
 * Required to proceed:
 *   MIGRATION_ENV = "staging"            (explicit opt-in)
 *   ALLOW_STAGING_MIGRATION = "true"     (explicit opt-in)
 *   DATABASE_URL                          (the staging pooler/direct string)
 * And DATABASE_URL must NOT contain any token from PROD_URL_DENYLIST, and (if set)
 * must contain STAGING_DB_HOST_ALLOWLIST tokens.
 */

const PROD_URL_DENYLIST = [
  "prod", "production", "live", "vaclaimnavigator.com",
];

export interface StagingGuardResult {
  ok: boolean;
  reason?: string;
}

export function evaluateStagingTarget(env: NodeJS.ProcessEnv = process.env): StagingGuardResult {
  if (env.MIGRATION_ENV !== "staging") {
    return { ok: false, reason: 'MIGRATION_ENV must equal "staging".' };
  }
  if (env.ALLOW_STAGING_MIGRATION !== "true") {
    return { ok: false, reason: 'ALLOW_STAGING_MIGRATION must equal "true".' };
  }
  const url = (env.DATABASE_URL || "").trim();
  if (!url) return { ok: false, reason: "DATABASE_URL is not set." };

  const lower = url.toLowerCase();
  for (const bad of PROD_URL_DENYLIST) {
    if (lower.includes(bad)) {
      return { ok: false, reason: `DATABASE_URL contains a production marker ("${bad}"). Refusing.` };
    }
  }
  // Optional positive allowlist (host substrings that identify the staging DB).
  const allow = (env.STAGING_DB_HOST_ALLOWLIST || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allow.length > 0 && !allow.some((a) => lower.includes(a.toLowerCase()))) {
    return { ok: false, reason: "DATABASE_URL does not match STAGING_DB_HOST_ALLOWLIST." };
  }
  return { ok: true };
}

/** Throws (fail-closed) unless the target is a confirmed staging database. */
export function assertStagingTarget(env: NodeJS.ProcessEnv = process.env): void {
  const r = evaluateStagingTarget(env);
  if (!r.ok) {
    throw new Error(
      `[FAIL-CLOSED] Refusing to run migration/seed against this target: ${r.reason}\n` +
      `Set MIGRATION_ENV=staging, ALLOW_STAGING_MIGRATION=true, and a staging DATABASE_URL ` +
      `(optionally STAGING_DB_HOST_ALLOWLIST). Production migration is not permitted in this phase.`,
    );
  }
}
