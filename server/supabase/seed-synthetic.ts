/**
 * Synthetic staging seed — SYNTHETIC DATA ONLY. Fail-closed.
 *
 * Usage (only after owner confirms staging is configured):
 *   MIGRATION_ENV=staging ALLOW_STAGING_MIGRATION=true \
 *   DATABASE_URL="<staging connection>" \
 *   SUPABASE_URL=... SUPABASE_SECRET_KEY=... \
 *   npx tsx server/supabase/seed-synthetic.ts
 *
 * - assertStagingTarget() blocks any production target.
 * - Creates synthetic Supabase Auth users (admin API) and matching app rows.
 * - NEVER imports real customer records or production auth accounts.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { assertStagingTarget } from "./guards";
import { preflightReadOnly } from "./preflight";
import { adminClient } from "./client";
import { getDb } from "./db";
import { users, serviceHistory, medicalConditions } from "@shared/schema";

interface Fixtures {
  users: Array<{ id: string; email: string; firstName?: string; lastName?: string; state?: string; ssn?: string; profileCompleted?: boolean }>;
  serviceHistory: Array<{ userId: string; branch: string; component: string; dateEntered: string; dateSeparated?: string; mos?: string }>;
  medicalConditions: Array<{ userId: string; conditionName: string; provider?: string }>;
}

async function main() {
  const identity = assertStagingTarget(); // fail-closed: staging only
  await preflightReadOnly(identity);       // read-only verification BEFORE any writes

  // Password for ALL synthetic accounts is supplied securely by the owner (never hardcoded,
  // never committed). Enter it via a SecureString in PowerShell (see STAGING-INITIALIZATION.md).
  const seedPassword = (process.env.SEED_USER_PASSWORD || "").trim();
  if (seedPassword.length < 10) {
    console.error("[seed] SEED_USER_PASSWORD must be set (>=10 chars). Aborting — no hardcoded passwords.");
    process.exit(1);
  }

  const file = resolve("docs/modernization/fixtures/synthetic-staging.json");
  const fx = JSON.parse(readFileSync(file, "utf8")) as Fixtures;
  const db = getDb();
  const admin = adminClient();

  // 1) Synthetic Supabase Auth users (so JWTs can be issued for login tests)
  for (const u of fx.users) {
    const { error } = await admin.auth.admin.createUser({
      email: u.email,
      password: seedPassword,
      email_confirm: true,
      user_metadata: { synthetic: true },
    });
    if (error && !/already/i.test(error.message)) {
      console.warn(`[seed] auth user ${u.email}: ${error.message}`);
    }
  }

  // 2) App rows (password column is vestigial under Supabase Auth → placeholder)
  for (const u of fx.users) {
    await db.insert(users).values({
      id: u.id,
      email: u.email,
      password: "supabase-auth",
      firstName: u.firstName ?? null,
      lastName: u.lastName ?? null,
      state: u.state ?? null,
      ssn: u.ssn ?? null,
      profileCompleted: !!u.profileCompleted,
    }).onConflictDoNothing();
  }
  for (const s of fx.serviceHistory) {
    await db.insert(serviceHistory).values({
      userId: s.userId,
      branch: s.branch,
      component: s.component,
      dateEntered: new Date(s.dateEntered),
      dateSeparated: s.dateSeparated ? new Date(s.dateSeparated) : null,
      mos: s.mos ?? null,
    });
  }
  for (const m of fx.medicalConditions) {
    await db.insert(medicalConditions).values({
      userId: m.userId,
      conditionName: m.conditionName,
      provider: m.provider ?? null,
    });
  }

  console.log("[seed] synthetic staging data inserted.");
  process.exit(0);
}

main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
