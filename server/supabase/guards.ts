/**
 * Fail-closed safeguard for staging migrations/seeds — REQUIRED positive, component-based identity.
 *
 * Identity is verified by PARSING the connection URL and checking each component exactly — never by
 * substring-matching the whole DATABASE_URL. All of the following must hold:
 *   MIGRATION_ENV = "staging"; ALLOW_STAGING_MIGRATION = "true"
 *   DATABASE_URL parseable; contains no production marker (defense in depth)
 *   STAGING_DB_HOST_ALLOWLIST set (REQUIRED) and the parsed HOST matches an entry
 *   STAGING_SUPABASE_PROJECT_REF set (REQUIRED) and:
 *     - username  === "postgres.<ref>"
 *     - hostname  ends with ".pooler.supabase.com"
 *     - database  === "postgres"
 *     - port      ∈ {5432, 6543}  (or exactly opts.requirePort when given — 5432 for migrations)
 *   When opts.requireApiTarget: SUPABASE_URL host === "<ref>.supabase.co" (API target matches DB).
 */

const PROD_URL_DENYLIST = ["prod", "production", "live", "vaclaimnavigator.com"];
const DEFAULT_ALLOWED_PORTS = ["5432", "6543"];

export interface StagingGuardOptions {
  requirePort?: string;       // e.g. "5432" for migrations (session pooler)
  requireApiTarget?: boolean; // also validate SUPABASE_URL matches the project ref
}
export interface StagingIdentity {
  projectRef: string;
  host: string;
  username: string;
  database: string;
  port: string;
  apiUrl?: string;
}
export interface StagingGuardResult {
  ok: boolean;
  reason?: string;
  identity?: StagingIdentity;
}

export function evaluateStagingTarget(
  env: NodeJS.ProcessEnv = process.env,
  opts: StagingGuardOptions = {},
): StagingGuardResult {
  if (env.MIGRATION_ENV !== "staging") return { ok: false, reason: 'MIGRATION_ENV must equal "staging".' };
  if (env.ALLOW_STAGING_MIGRATION !== "true") return { ok: false, reason: 'ALLOW_STAGING_MIGRATION must equal "true".' };

  const url = (env.DATABASE_URL || "").trim();
  if (!url) return { ok: false, reason: "DATABASE_URL is not set." };

  const ref = (env.STAGING_SUPABASE_PROJECT_REF || "").trim();
  if (!ref) return { ok: false, reason: "STAGING_SUPABASE_PROJECT_REF is required (exact staging project reference)." };
  if (!/^[a-z0-9]{16,}$/i.test(ref)) return { ok: false, reason: "STAGING_SUPABASE_PROJECT_REF is not a valid Supabase project ref." };

  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ok: false, reason: "DATABASE_URL is not a parseable connection URL." }; }

  const host = parsed.hostname;
  const username = decodeURIComponent(parsed.username || "");
  const port = parsed.port || "";
  const database = (parsed.pathname || "").replace(/^\//, "");

  // Defense in depth: reject obvious production markers in the HOST (parsed component only).
  for (const bad of PROD_URL_DENYLIST) {
    if (host.toLowerCase().includes(bad)) return { ok: false, reason: `Host contains a production marker ("${bad}"). Refusing.` };
  }

  // STAGING_DB_HOST_ALLOWLIST is REQUIRED and matched against the parsed HOST (not the whole URL).
  const allow = (env.STAGING_DB_HOST_ALLOWLIST || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allow.length === 0) return { ok: false, reason: "STAGING_DB_HOST_ALLOWLIST is required (positive staging identity)." };
  if (!allow.some((a) => host.toLowerCase().includes(a.toLowerCase()) || a.toLowerCase() === ref.toLowerCase())) {
    return { ok: false, reason: "Parsed DB host does not match STAGING_DB_HOST_ALLOWLIST." };
  }

  if (!host.endsWith(".pooler.supabase.com")) return { ok: false, reason: `Host "${host}" is not a Supabase pooler host (*.pooler.supabase.com).` };
  if (username !== `postgres.${ref}`) return { ok: false, reason: `Username "${username}" must equal "postgres.${ref}".` };
  if (database !== "postgres") return { ok: false, reason: `Database name "${database}" must be "postgres".` };

  const allowedPorts = opts.requirePort ? [opts.requirePort] : DEFAULT_ALLOWED_PORTS;
  if (!allowedPorts.includes(port)) {
    return { ok: false, reason: `Port "${port}" is not allowed (expected ${allowedPorts.join("/")}).` };
  }

  const identity: StagingIdentity = { projectRef: ref, host, username, database, port };

  if (opts.requireApiTarget) {
    const apiUrl = (env.SUPABASE_URL || "").trim();
    if (!apiUrl) return { ok: false, reason: "SUPABASE_URL is required to validate the API target." };
    let apiHost: string;
    try { apiHost = new URL(apiUrl).hostname; } catch { return { ok: false, reason: "SUPABASE_URL is not a parseable URL." }; }
    if (apiHost !== `${ref}.supabase.co`) {
      return { ok: false, reason: `SUPABASE_URL host "${apiHost}" does not match "${ref}.supabase.co".` };
    }
    identity.apiUrl = apiUrl;
  }

  return { ok: true, identity };
}

/** Throws (fail-closed) unless the target is the confirmed, named staging database. */
export function assertStagingTarget(
  opts: StagingGuardOptions = {},
  env: NodeJS.ProcessEnv = process.env,
): StagingIdentity {
  const r = evaluateStagingTarget(env, opts);
  if (!r.ok || !r.identity) {
    throw new Error(
      `[FAIL-CLOSED] Refusing to run against this target: ${r.reason}\n` +
      `Required: MIGRATION_ENV=staging, ALLOW_STAGING_MIGRATION=true, DATABASE_URL, ` +
      `STAGING_DB_HOST_ALLOWLIST, STAGING_SUPABASE_PROJECT_REF (username postgres.<ref>, ` +
      `host *.pooler.supabase.com, db postgres, port ${opts.requirePort || "5432/6543"})` +
      `${opts.requireApiTarget ? ", and SUPABASE_URL matching <ref>.supabase.co" : ""}. ` +
      `Production is not permitted.`,
    );
  }
  return r.identity;
}
