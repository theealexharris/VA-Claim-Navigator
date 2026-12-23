/**
 * Drizzle ORM connection for Supabase Postgres (runtime) — preserves the existing
 * Drizzle configuration and schema (shared/schema.ts).
 *
 * Connection choice (see SUPABASE-STAGING-CONNECTION.md):
 * - RUNTIME uses the TRANSACTION POOLER (port 6543) via DATABASE_URL. The pg Pool is
 *   configured for pooled use; node-postgres issues unnamed (non-prepared) simple/extended
 *   queries by default, which are compatible with the transaction pooler.
 * - MIGRATIONS use the DIRECT/SESSION connection (5432) via a separate script (migrate.ts),
 *   never the runtime pool.
 *
 * Lazy singleton: importing this module never connects.
 */
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";
import { getSupabaseConfig } from "./env";

const { Pool } = pg;

let _pool: pg.Pool | null = null;
let _db: NodePgDatabase<typeof schema> | null = null;

export function getPool(): pg.Pool {
  if (_pool) return _pool;
  const { databaseUrl } = getSupabaseConfig();
  _pool = new Pool({
    connectionString: databaseUrl,
    // Supabase requires TLS; the pooler presents a valid cert chain.
    ssl: { rejectUnauthorized: true },
    max: Number(process.env.PG_POOL_MAX || 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // Keep statements unnamed/simple to stay compatible with the transaction pooler.
    statement_timeout: 20_000,
  });
  return _pool;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (_db) return _db;
  _db = drizzle(getPool(), { schema });
  return _db;
}
