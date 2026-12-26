import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";

const { Pool } = pg;

// DATABASE_URL is optional — the app uses Insforge SDK for all database operations.
// This module is only needed if you run Drizzle migrations (db:push) or use the legacy DatabaseStorage.
if (!process.env.DATABASE_URL) {
  console.warn(
    "[DB] DATABASE_URL is not set. This is fine — the app uses Insforge SDK for database access. " +
    "Only set DATABASE_URL if you need to run Drizzle migrations (npm run db:push).",
  );
}

// Bounded pool + timeouts (M6 Part 5): this pool backs migrations/legacy Drizzle access. Behind the
// Supabase connection pooler a small max avoids exhausting pooler slots; the timeouts prevent a hung
// connection from blocking shutdown. All env-overridable; defaults preserve existing behavior.
export const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX) || 10,
      idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS) || 30_000,
      connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS) || 10_000,
    })
  : (null as unknown as pg.Pool);

export const db = process.env.DATABASE_URL
  ? drizzle(pool, { schema })
  : (null as any);
