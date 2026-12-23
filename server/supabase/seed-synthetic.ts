/**
 * Synthetic staging seed — SYNTHETIC DATA ONLY. Fail-closed.
 *
 * Usage (only after the owner confirms staging is configured):
 *   MIGRATION_ENV=staging ALLOW_STAGING_MIGRATION=true \
 *   STAGING_DB_HOST_ALLOWLIST=<ref> STAGING_SUPABASE_PROJECT_REF=<ref> \
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=... \
 *   DATABASE_URL="<staging session pooler 5432>" SEED_USER_PASSWORD=... \
 *   npx tsx server/supabase/seed-synthetic.ts
 *
 * IDENTITY INTEGRITY: public.users.id is set to the REAL Supabase Auth user id (auth.users.id),
 * so RLS (id = auth.uid()) works for the synthetic logins. All dependent records are remapped
 * from fixture placeholder ids to the real auth ids. Any unexpected Auth provisioning error aborts.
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

type Admin = ReturnType<typeof adminClient>;

/** Create (or locate) the synthetic Auth user and return its REAL id. Aborts on unexpected errors. */
async function provisionAuthUser(admin: Admin, email: string, password: string): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { synthetic: true },
  });
  if (!error && data?.user?.id) return data.user.id;

  const msg = error?.message || "";
  if (!/already|registered|exists/i.test(msg)) {
    // Unexpected provisioning error — ABORT (do not silently continue).
    throw new Error(`[seed] ABORT: Auth provisioning failed for ${email}: ${msg}`);
  }
  // Already exists → find the real id by listing users (synthetic set is tiny).
  const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listErr) throw new Error(`[seed] ABORT: could not list users to resolve ${email}: ${listErr.message}`);
  const found = list.users.find((u) => (u.email || "").toLowerCase() === email.toLowerCase());
  if (!found) throw new Error(`[seed] ABORT: ${email} reported as existing but not found via listUsers.`);
  return found.id;
}

async function main() {
  const identity = assertStagingTarget({ requireApiTarget: true }); // staging + API target match
  await preflightReadOnly(identity);

  const seedPassword = (process.env.SEED_USER_PASSWORD || "").trim();
  if (seedPassword.length < 10) {
    console.error("[seed] SEED_USER_PASSWORD must be set (>=10 chars). Aborting — no hardcoded passwords.");
    process.exit(1);
  }

  const file = resolve("docs/modernization/fixtures/synthetic-staging.json");
  const fx = JSON.parse(readFileSync(file, "utf8")) as Fixtures;
  const db = getDb();
  const admin = adminClient();

  // 1) Provision Auth users and build fixtureId -> realAuthId map.
  const idMap = new Map<string, string>();
  for (const u of fx.users) {
    const realId = await provisionAuthUser(admin, u.email, seedPassword);
    idMap.set(u.id, realId);
    console.log(`[seed] auth user ${u.email} -> ${realId}`);
  }

  // 2) App user rows keyed by the REAL auth id (so id == auth.uid()).
  for (const u of fx.users) {
    const realId = idMap.get(u.id)!;
    await db.insert(users).values({
      id: realId,
      email: u.email,
      password: "supabase-auth", // vestigial under Supabase Auth
      firstName: u.firstName ?? null,
      lastName: u.lastName ?? null,
      state: u.state ?? null,
      ssn: u.ssn ?? null,
      profileCompleted: !!u.profileCompleted,
    }).onConflictDoNothing();
  }

  // 3) Dependent records — remap every userId; abort on an unknown fixture id.
  const mapOrThrow = (fixtureId: string, kind: string): string => {
    const real = idMap.get(fixtureId);
    if (!real) throw new Error(`[seed] ABORT: ${kind} references unknown fixture user id ${fixtureId}.`);
    return real;
  };
  for (const s of fx.serviceHistory) {
    await db.insert(serviceHistory).values({
      userId: mapOrThrow(s.userId, "serviceHistory"),
      branch: s.branch, component: s.component,
      dateEntered: new Date(s.dateEntered),
      dateSeparated: s.dateSeparated ? new Date(s.dateSeparated) : null,
      mos: s.mos ?? null,
    });
  }
  for (const m of fx.medicalConditions) {
    await db.insert(medicalConditions).values({
      userId: mapOrThrow(m.userId, "medicalConditions"),
      conditionName: m.conditionName,
      provider: m.provider ?? null,
    });
  }

  console.log("[seed] synthetic staging data inserted (auth.users.id == public.users.id).");
  process.exit(0);
}

main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
