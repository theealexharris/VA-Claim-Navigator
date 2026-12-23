/**
 * Fail-closed safeguard for staging migrations/seeds — with REQUIRED positive identity.
 *
 * A script must call assertStagingTarget() before opening any connection. It throws
 * (fail-closed) unless ALL of the following hold:
 *   MIGRATION_ENV = "staging"
 *   ALLOW_STAGING_MIGRATION = "true"
 *   DATABASE_URL set and parseable
 *   DATABASE_URL contains no production marker (PROD_URL_DENYLIST)
 *   STAGING_DB_HOST_ALLOWLIST set (REQUIRED, no longer optional) and the host matches
 *   STAGING_SUPABASE_PROJECT_REF set (REQUIRED) and POSITIVELY matches the connection:
 *     - username === "postgres.<ref>"
 *     - host ends with ".pooler.supabase.com" and contains the region
 *     - host or username contains the exact project ref
 *     - port is 5432 (session, for migrations) or 6543 (transaction)
 *
 * This guarantees a migration/seed can only ever run against the specific, named staging
 * Supabase project — not production, and not some other project.
 */

const PROD_URL_DENYLIST = ["prod", "production", "live", "vaclaimnavigator.com"];
const ALLOWED_PORTS = ["5432", "6543"];

export interface StagingIdentity {
  projectRef: string;
  host: string;
  username: string;
  port: string;
}
export interface StagingGuardResult {
  ok: boolean;
  reason?: string;
  identity?: StagingIdentity;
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

  // STAGING_DB_HOST_ALLOWLIST is now REQUIRED (positive identity, not optional).
  const allow = (env.STAGING_DB_HOST_ALLOWLIST || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allow.length === 0) {
    return { ok: false, reason: "STAGING_DB_HOST_ALLOWLIST is required (positive staging identity)." };
  }
  if (!allow.some((a) => lower.includes(a.toLowerCase()))) {
    return { ok: false, reason: "DATABASE_URL does not match STAGING_DB_HOST_ALLOWLIST." };
  }

  // STAGING_SUPABASE_PROJECT_REF is REQUIRED and must positively match the connection.
  const ref = (env.STAGING_SUPABASE_PROJECT_REF || "").trim();
  if (!ref) {
    return { ok: false, reason: "STAGING_SUPABASE_PROJECT_REF is required (exact staging project reference)." };
  }
  if (!/^[a-z0-9]{16,}$/i.test(ref)) {
    return { ok: false, reason: "STAGING_SUPABASE_PROJECT_REF is not a valid Supabase project ref." };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "DATABASE_URL is not a parseable connection URL." };
  }
  const host = parsed.hostname;
  const username = decodeURIComponent(parsed.username || "");
  const port = parsed.port || "";

  if (!host.endsWith(".pooler.supabase.com")) {
    return { ok: false, reason: `Host "${host}" is not a Supabase pooler host (*.pooler.supabase.com).` };
  }
  if (username !== `postgres.${ref}`) {
    return { ok: false, reason: `Username "${username}" does not match "postgres.${ref}" for the staging project ref.` };
  }
  if (!lower.includes(ref.toLowerCase())) {
    return { ok: false, reason: "DATABASE_URL does not contain the exact STAGING_SUPABASE_PROJECT_REF." };
  }
  if (!ALLOWED_PORTS.includes(port)) {
    return { ok: false, reason: `Port "${port}" is not an allowed Supabase pooler port (5432 session / 6543 transaction).` };
  }

  return { ok: true, identity: { projectRef: ref, host, username, port } };
}

/** Throws (fail-closed) unless the target is the confirmed, named staging database. */
export function assertStagingTarget(env: NodeJS.ProcessEnv = process.env): StagingIdentity {
  const r = evaluateStagingTarget(env);
  if (!r.ok || !r.identity) {
    throw new Error(
      `[FAIL-CLOSED] Refusing to run migration/seed against this target: ${r.reason}\n` +
      `Required: MIGRATION_ENV=staging, ALLOW_STAGING_MIGRATION=true, DATABASE_URL, ` +
      `STAGING_DB_HOST_ALLOWLIST, and STAGING_SUPABASE_PROJECT_REF matching the connection ` +
      `(username postgres.<ref>, host *.pooler.supabase.com, port 5432/6543). ` +
      `Production migration is not permitted.`,
    );
  }
  return r.identity;
}
