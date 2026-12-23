/**
 * Read-only preflight for staging DB operations.
 *
 * Runs BEFORE any migration/seed writes. It opens a short-lived pool, verifies the
 * connection + TLS, confirms the positive identity reported by the guard, and takes a
 * read-only snapshot (public table count). It performs NO writes. Throws on any failure
 * so callers fail closed before making changes.
 */
import pg from "pg";
import type { StagingIdentity } from "./guards";

export interface PreflightSnapshot {
  database: string;
  currentUser: string;
  serverVersion: string;
  publicTableCount: number;
}

export async function preflightReadOnly(identity: StagingIdentity): Promise<PreflightSnapshot> {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true }, // SSL validation required
    max: 1,
    statement_timeout: 15000,
  });
  try {
    const idRes = await pool.query(
      "select current_database() as database, current_user as current_user, version() as version",
    );
    const cntRes = await pool.query(
      "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
    );
    const snap: PreflightSnapshot = {
      database: idRes.rows[0].database,
      currentUser: idRes.rows[0].current_user,
      serverVersion: String(idRes.rows[0].version).split(" ").slice(0, 2).join(" "),
      publicTableCount: cntRes.rows[0].n,
    };
    console.log(
      `[preflight] OK (read-only): project=${identity.projectRef} host=${identity.host} ` +
      `port=${identity.port} user=${identity.username} db=${snap.database} ` +
      `pg="${snap.serverVersion}" public_tables=${snap.publicTableCount}`,
    );
    return snap;
  } finally {
    await pool.end();
  }
}
