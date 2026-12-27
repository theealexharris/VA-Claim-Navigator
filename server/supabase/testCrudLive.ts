/**
 * GUARDED LIVE CRUD suite (Milestone 2/4) — create/read/update/list/delete + ownership for all eight
 * veteran-data tables over the ACTUAL authenticated REST API, using EXCLUSIVELY synthetic records.
 * Run: npm run test:crud
 *
 * SAFETY / GUARDS (M4 req. 8):
 *  - PENDING-by-default when unconfigured, EXCEPT when REQUIRE_LIVE_VERIFICATION=true, which turns a
 *    missing/invalid configuration into a HARD FAILURE (so a required live gate cannot silently pass).
 *  - assertLiveStagingSafe(): the Supabase API ref, the DATABASE_URL project ref, and the exact
 *    staging application URL must all agree before any request is made (no prod, no mismatched target).
 *  - Strict ownership: every cross-user mutation must be denied (403/404).
 *  - Login responses are REDACTED in diagnostics (never print tokens/bodies).
 *  - Cleanup removes ONLY ids this run created and VERIFIES each deletion; consultations use the
 *    cancellation endpoint (there is no DELETE route).
 *  - On failure it DIAGNOSES/REPORTS and NEVER auto-runs permission repair or any other DB mutation.
 */
import { createHmac } from "node:crypto";
import { adminClient, authClient, userClient } from "./client";
import { nestedValueEquals, isCleanupConfirmed } from "./crudCompare";

const BASE = (process.env.BASE_URL || "").replace(/\/$/, "");
const EXPECTED_APP_URL = (process.env.STAGING_APP_URL || "https://va-claim-navigator-staging.onrender.com").replace(/\/$/, "");
const EMAIL1 = "synthetic.tester1@example.test";
const EMAIL2 = "synthetic.tester2@example.test";
const PW = process.env.SEED_USER_PASSWORD || "";
const REQUIRE_LIVE = process.env.REQUIRE_LIVE_VERIFICATION === "true";
const STAGING_ACCESS = process.env.STAGING_LOCK_PASSWORD
  ? createHmac("sha256", process.env.STAGING_LOCK_PASSWORD).update("vcn-staging-access-v1").digest("hex")
  : "";

function configured(): boolean {
  return !!BASE && !!PW && !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SECRET_KEY;
}

/** Project-ref + exact-URL consistency check — fail closed before any request. */
function assertLiveStagingSafe(): void {
  const ref = (process.env.STAGING_SUPABASE_PROJECT_REF || "").trim();
  if (!ref) throw new Error("STAGING_SUPABASE_PROJECT_REF is required to validate the live target.");
  const apiHost = new URL(process.env.SUPABASE_URL as string).hostname;
  if (apiHost !== `${ref}.supabase.co`) throw new Error(`SUPABASE_URL host "${apiHost}" != "${ref}.supabase.co".`);
  const dbUser = decodeURIComponent(new URL(process.env.DATABASE_URL || "http://x").username || "");
  if (process.env.DATABASE_URL && dbUser !== `postgres.${ref}`) throw new Error(`DATABASE_URL project ref != ${ref}.`);
  if (BASE !== EXPECTED_APP_URL && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(BASE)) {
    throw new Error(`BASE_URL "${BASE}" is not the expected staging app URL "${EXPECTED_APP_URL}".`);
  }
}

let failures = 0, ran = 0;
const ok = (n: string, cond: boolean, diag?: string) => {
  ran++;
  if (cond) console.log(`  ✓ ${n}`);
  else { failures++; console.error(`  ✗ ${n}${diag ? `  —  ${diag}` : ""}`); }
};
function must(n: string, cond: boolean) {
  if (!cond) throw new Error(`PRECONDITION FAILED: ${n}`); // never include response bodies/tokens
  console.log(`  · setup ok: ${n}`);
}

async function api(method: string, path: string, opts: { token?: string; json?: any } = {}) {
  const headers: Record<string, string> = {};
  if (STAGING_ACCESS) headers["X-Staging-Access"] = STAGING_ACCESS;
  if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
  let body: any;
  if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }
  const res = await fetch(`${BASE}${path}`, { method, headers, body });
  const text = await res.text();
  let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

async function login(email: string) {
  const r = await api("POST", "/api/auth/login", { json: { email, password: PW } });
  must(`login ${email} (${r.status})`, r.status === 200); // redacted: no body/token in diagnostics
  const token = r.body?.accessToken || r.body?.token;
  must(`access token present for ${email}`, typeof token === "string" && token.length > 10);
  const { data, error } = await authClient().auth.signInWithPassword({ email, password: PW });
  must(`auth id for ${email}`, !error && !!data?.user?.id);
  return { token: token as string, id: data!.user!.id };
}

type Spec = {
  name: string; table: string; path: string;
  body: (uid: string) => Record<string, any>;
  patch: Record<string, any>; patchField: string;
  nested?: { field: string; value: any };
  finalize: "delete" | "cancel";   // consultations use cancel (no DELETE route)
};
const specs: Spec[] = [
  { name: "service-history", table: "service_history", path: "/api/service-history", finalize: "delete",
    body: () => ({ branch: "Army", component: "Active", dateEntered: "2010-01-01T00:00:00Z", mos: "11B",
      deployments: [{ location: "Iraq", startDate: "2011-01-01", endDate: "2012-01-01" }] }),
    patch: { mos: "11C" }, patchField: "mos", nested: { field: "deployments", value: [{ location: "Iraq", startDate: "2011-01-01", endDate: "2012-01-01" }] } },
  { name: "medical-conditions", table: "medical_conditions", path: "/api/medical-conditions", finalize: "delete",
    body: () => ({ conditionName: "Tinnitus", diagnosedDate: "2015-06-01T00:00:00Z", provider: "VA", notes: "ringing" }),
    patch: { notes: "updated" }, patchField: "notes" },
  { name: "claims", table: "claims", path: "/api/claims", finalize: "delete",
    body: () => ({ conditionName: "PTSD", symptoms: ["anxiety", "insomnia"], serviceConnectionType: "direct" }),
    patch: { severity: "severe" }, patchField: "severity", nested: { field: "symptoms", value: ["anxiety", "insomnia"] } },
  { name: "lay-statements", table: "lay_statements", path: "/api/lay-statements", finalize: "delete",
    body: () => ({ title: "My account", content: "what I witnessed" }), patch: { content: "revised" }, patchField: "content" },
  { name: "buddy-statements", table: "buddy_statements", path: "/api/buddy-statements", finalize: "delete",
    body: () => ({ buddyName: "Jane Doe", buddyEmail: "jane@example.test", relationship: "peer", conditionDescription: "witnessed symptoms" }),
    patch: { relationship: "friend" }, patchField: "relationship" },
  { name: "appeals", table: "appeals", path: "/api/appeals", finalize: "delete",
    body: () => ({ type: "higher_level_review", reason: "disagree with rating", newEvidence: "new nexus letter" }),
    patch: { reason: "updated reason" }, patchField: "reason" },
  { name: "consultations", table: "consultations", path: "/api/consultations", finalize: "cancel",
    body: () => ({ consultationType: "initial_rating", scheduledDate: "2026-02-02T00:00:00Z", scheduledTime: "10:00",
      currentRating: "30", branchOfService: "Army", timezone: "America/New_York" }),
    patch: { notes: "follow-up needed" }, patchField: "notes" },
];

const created: Record<string, string[]> = {};
const track = (t: string, id: string) => (created[t] ??= []).push(id);

async function run() {
  assertLiveStagingSafe();
  const u1 = await login(EMAIL1);
  const u2 = await login(EMAIL2);

  for (const s of specs) {
    console.log(`\n[${s.name}]`);
    const c = await api("POST", s.path, { token: u1.token, json: s.body(u1.id) });
    ok(`${s.name}: create 200/201 (${c.status})`, c.status === 200 || c.status === 201);
    const id = c.body?.id;
    if (!id) { ok(`${s.name}: created id present`, false, "no id — skipping"); continue; }
    track(s.table, id);
    ok(`${s.name}: create returns camelCase (userId present)`, c.body?.userId != null);
    // Semantic deep equality (M8): jsonb round-trips object-array values with canonical (reordered) KEY
    // order, so an order-sensitive JSON.stringify compare produced a false negative for `deployments`.
    // isDeepStrictEqual ignores object-key order but still enforces value/type equality, object nesting,
    // ARRAY order+length, and detection of missing/extra properties and key-casing differences.
    if (s.nested) ok(`${s.name}: nested JSON (${s.nested.field}) round-trips`,
      nestedValueEquals(c.body?.[s.nested.field], s.nested.value));

    ok(`${s.name}: owner list includes record`, Array.isArray((await api("GET", s.path, { token: u1.token })).body)
      && (await api("GET", s.path, { token: u1.token })).body.some((r: any) => r.id === id));

    const upd = await api("PATCH", `${s.path}/${id}`, { token: u1.token, json: s.patch });
    ok(`${s.name}: owner partial update 200 (${upd.status})`, upd.status === 200);
    ok(`${s.name}: update applied (${s.patchField})`, upd.body?.[s.patchField] === (s.patch as any)[s.patchField]);

    // Ownership: u2 must not update, and must not delete/cancel u1's record
    const crossUpd = await api("PATCH", `${s.path}/${id}`, { token: u2.token, json: s.patch });
    ok(`${s.name}: cross-user update denied (403/404, got ${crossUpd.status})`, crossUpd.status === 403 || crossUpd.status === 404);
    if (s.finalize === "delete") {
      const crossDel = await api("DELETE", `${s.path}/${id}`, { token: u2.token });
      ok(`${s.name}: cross-user delete denied (403/404, got ${crossDel.status})`, crossDel.status === 403 || crossDel.status === 404);
    } else {
      const crossCancel = await api("POST", `${s.path}/${id}/cancel`, { token: u2.token });
      ok(`${s.name}: cross-user cancel denied (403/404, got ${crossCancel.status})`, crossCancel.status === 403 || crossCancel.status === 404);
    }
    ok(`${s.name}: cross-user list excludes record`,
      Array.isArray((await api("GET", s.path, { token: u2.token })).body)
      && !(await api("GET", s.path, { token: u2.token })).body.some((r: any) => r.id === id));

    if (s.finalize === "delete") {
      const del = await api("DELETE", `${s.path}/${id}`, { token: u1.token });
      ok(`${s.name}: owner delete 200 (${del.status})`, del.status === 200);
      ok(`${s.name}: record no longer present after delete`,
        !(await api("GET", s.path, { token: u1.token })).body.some((r: any) => r.id === id));
    } else {
      // Consultations: cancel via the existing endpoint (record remains, status => cancelled).
      const cancel = await api("POST", `${s.path}/${id}/cancel`, { token: u1.token });
      ok(`${s.name}: owner cancel 200 (${cancel.status})`, cancel.status === 200);
      const after = await api("GET", `${s.path}/${id}`, { token: u1.token });
      ok(`${s.name}: cancelled status reflected`, after.body?.status === "cancelled");
    }
  }

  // documents: no POST route — insert a synthetic row with the USER client, then list + delete via API.
  console.log(`\n[documents]`);
  const { data: docRow, error: docErr } = await userClient(u1.token).from("documents")
    .insert({ user_id: u1.id, file_name: "synthetic.txt", file_url: `/objects/u/${u1.id}/synthetic`, file_size: 12, file_type: "text/plain" })
    .select("id").maybeSingle();
  ok("documents: synthetic row inserted", !docErr && !!docRow?.id);
  if (docRow?.id) {
    track("documents", docRow.id);
    const dl = await api("GET", "/api/documents", { token: u1.token });
    ok("documents: owner list includes record (camelCase fileName)", Array.isArray(dl.body) && dl.body.some((r: any) => r.id === docRow.id && r.fileName === "synthetic.txt"));
    const dd = await api("DELETE", `/api/documents/${docRow.id}`, { token: u1.token });
    ok(`documents: owner delete 200 (${dd.status})`, dd.status === 200);
  }
}

/** Scoped cleanup: delete ONLY ids this run created (by id), via the service client, and VERIFY each. */
async function cleanup() {
  const admin = adminClient();
  for (const [table, ids] of Object.entries(created)) {
    for (const id of ids) {
      try {
        // A delete OR read error must NOT be misclassified as a successful cleanup just because the
        // follow-up select returned no row. Removal is confirmed ONLY when the delete succeeded, the
        // verifying read succeeded, AND no row remains.
        const del = await admin.from(table).delete().eq("id", id);
        const sel = await admin.from(table).select("id").eq("id", id).maybeSingle();
        const removed = isCleanupConfirmed(del, sel);
        const reason = del.error?.message
          ? `delete error: ${del.error.message}`
          : sel.error?.message
            ? `verify-read error: ${sel.error.message}`
            : sel.data
              ? "row still present after delete"
              : undefined;
        ok(`cleanup verified: ${table}/${id} removed`, removed, reason);
      } catch (e: any) {
        ok(`cleanup verified: ${table}/${id} removed`, false, e?.message);
      }
    }
  }
}

async function main() {
  if (!configured()) {
    if (REQUIRE_LIVE) {
      console.error("REQUIRED LIVE VERIFICATION requested but configuration is missing — FAILING.");
      process.exit(1);
    }
    console.log("LIVE CRUD suite: PENDING — not executed (BASE_URL + staging credentials not configured).");
    console.log("Set REQUIRE_LIVE_VERIFICATION=true to make missing configuration a hard failure.");
    process.exit(0);
  }
  console.log("Live veteran-data CRUD + ownership suite (synthetic accounts only)\n");
  try {
    assertLiveStagingSafe();
  } catch (e: any) {
    console.error(`SAFEGUARD FAILED: ${e?.message}`);
    process.exit(1);
  }
  try {
    await run();
  } catch (e: any) {
    console.error(`\nSTOP: ${e?.message}`);
    console.error("Diagnosis: a precondition failed. If 'permission denied', inspect Data-API grants/RLS");
    console.error("MANUALLY (do NOT auto-run staging:repair-perms); verify the synthetic accounts exist.");
    failures++;
  } finally {
    await cleanup();
  }
  console.log(`\n${failures ? "FAILED" : "ALL PASS"} — live CRUD checks (${ran} ran, ${failures} failed)`);
  process.exit(failures ? 1 : 0);
}
main();
