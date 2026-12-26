/**
 * Migration safety guards (M7 Part 2) — pure, side-effect-free checks used by the guarded migration
 * runner and validated offline. These enforce the owner's constraints BEFORE any SQL touches a database:
 *   - additive / non-destructive only (no drop/truncate/delete/reset of existing objects),
 *   - transactional (each migration wraps its own begin/commit),
 *   - staging project IDENTITY validation (never run against production / the wrong project),
 *   - service-role-only privilege shape for sensitive operational tables.
 */

/** Statements that would reset, reseed, or recreate existing data/objects — forbidden in a migration. */
const DESTRUCTIVE = [
  /\bdrop\s+table\b/i,
  /\bdrop\s+schema\b/i,
  /\bdrop\s+database\b/i,
  /\btruncate\b/i,
  /\bdelete\s+from\b/i,
  /\bdrop\s+column\b/i,                 // column removal is destructive
  /\balter\s+table\s+\S+\s+drop\b/i,
  /\breset\b/i,
  /\bcreate\s+or\s+replace\s+table\b/i, // not valid PG, but guard anyway
  // `drop ... if exists` on a table/schema is still destructive:
  /\bdrop\s+(table|schema)\s+if\s+exists\b/i,
];

/** A `drop` that is acceptable inside an idempotent additive migration (policies/constraints re-created). */
const ALLOWED_DROP = [
  /\bdrop\s+policy\s+if\s+exists\b/i,
  /\bdrop\s+constraint\s+if\s+exists\b/i,
  /\bdrop\s+index\s+if\s+exists\b/i,
];

export interface AdditiveScan { ok: boolean; violations: string[] }

/** Reject any destructive statement. Returns the offending lines (if any). */
export function assertAdditiveOnly(sql: string): AdditiveScan {
  const violations: string[] = [];
  const lines = sql.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(/--.*$/, ""); // strip line comments
    if (!line.trim()) continue;
    if (ALLOWED_DROP.some((re) => re.test(line))) continue;
    for (const re of DESTRUCTIVE) {
      if (re.test(line)) { violations.push(raw.trim()); break; }
    }
  }
  return { ok: violations.length === 0, violations };
}

/** Require the migration to be wrapped in a single transaction. */
export function assertTransactional(sql: string): boolean {
  return /\bbegin\s*;/i.test(sql) && /\bcommit\s*;/i.test(sql);
}

export interface StagingIdentity { ok: boolean; reason: string }

/**
 * Validate that the connection targets the EXPECTED Supabase staging project, never production.
 * Supabase pooled/direct connection strings carry the project ref in the username (postgres.<ref>)
 * and/or host (<ref>.supabase.co / <ref>.pooler.supabase.com).
 */
export function validateStagingIdentity(databaseUrl: string | undefined, expectedRef: string | undefined, productionRefs: string[] = []): StagingIdentity {
  if (!expectedRef) return { ok: false, reason: "STAGING_SUPABASE_PROJECT_REF is not set — refusing to run." };
  if (!databaseUrl) return { ok: false, reason: "DATABASE_URL is not set — refusing to run." };
  let url: URL;
  try { url = new URL(databaseUrl); } catch { return { ok: false, reason: "DATABASE_URL is not a valid URL." }; }
  const host = url.hostname.toLowerCase();
  const user = decodeURIComponent(url.username || "").toLowerCase();
  const refFromUser = user.startsWith("postgres.") ? user.slice("postgres.".length) : "";
  const hostHasRef = host.includes(expectedRef.toLowerCase());
  const userHasRef = refFromUser === expectedRef.toLowerCase();
  if (!hostHasRef && !userHasRef) {
    return { ok: false, reason: `Connection does not reference staging project '${expectedRef}' (host='${host}', user-ref='${refFromUser || "none"}').` };
  }
  for (const prod of productionRefs.filter(Boolean)) {
    if (host.includes(prod.toLowerCase()) || refFromUser === prod.toLowerCase()) {
      return { ok: false, reason: `Connection references a PRODUCTION project ref '${prod}' — refusing to run.` };
    }
  }
  return { ok: true, reason: `Target validated as staging project '${expectedRef}'.` };
}

/**
 * Verify a table's privilege shape is SERVICE-ROLE ONLY from information_schema rows.
 * `grants` rows: { grantee, privilege_type }. Returns ok=false if anon/authenticated/public hold any.
 */
export function assertServiceRoleOnly(grants: Array<{ grantee: string; privilege_type: string }>): { ok: boolean; leaked: string[] } {
  const forbidden = new Set(["anon", "authenticated", "public"]);
  const leaked = grants.filter((g) => forbidden.has(g.grantee.toLowerCase())).map((g) => `${g.grantee}:${g.privilege_type}`);
  return { ok: leaked.length === 0, leaked };
}
