/**
 * GUARDED LIVE CRUD suite (Milestone 2) — exercises create/read/update/list/delete and ownership
 * enforcement for all eight veteran-data tables over the ACTUAL authenticated REST API, using
 * EXCLUSIVELY synthetic records. Run: npm run test:crud
 *
 * SAFETY / GUARDS:
 *  - PENDING-by-default: if BASE_URL + staging creds are not configured, it prints PENDING and exits 0
 *    WITHOUT running (so the offline gate is unaffected and live results are never faked).
 *  - assertStagingTarget() refuses to run against a non-staging target.
 *  - Cleanup removes ONLY the records (and storage objects) this specific run created — tracked by id.
 *  - On failure it DIAGNOSES and REPORTS; it NEVER auto-runs permission repair or any DB mutation
 *    beyond deleting its own synthetic rows.
 *  - Uses the two synthetic accounts only; no real veteran data.
 */
import { createHmac } from "node:crypto";
import { assertStagingTarget } from "./guards";
import { adminClient, authClient } from "./client";

const BASE = (process.env.BASE_URL || "").replace(/\/$/, "");
const EMAIL1 = "synthetic.tester1@example.test";
const EMAIL2 = "synthetic.tester2@example.test";
const PW = process.env.SEED_USER_PASSWORD || "";
const STAGING_ACCESS = process.env.STAGING_LOCK_PASSWORD
  ? createHmac("sha256", process.env.STAGING_LOCK_PASSWORD).update("vcn-staging-access-v1").digest("hex")
  : "";

// ── PENDING guard: only run when fully configured for a live staging target ──
function configured(): boolean {
  return !!BASE && !!PW && !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SECRET_KEY;
}

let failures = 0, ran = 0;
const ok = (n: string, cond: boolean, diag?: string) => {
  ran++;
  if (cond) console.log(`  ✓ ${n}`);
  else { failures++; console.error(`  ✗ ${n}${diag ? `  —  ${diag}` : ""}`); }
};
function must(n: string, cond: boolean, diag?: string) {
  if (!cond) throw new Error(`PRECONDITION FAILED: ${n}${diag ? `  —  ${diag}` : ""}`);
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
  must(`login ${email} (${r.status})`, r.status === 200, JSON.stringify(r.body).slice(0, 160));
  const token = r.body?.accessToken || r.body?.token;
  must(`access token for ${email}`, typeof token === "string" && token.length > 10);
  const { data, error } = await authClient().auth.signInWithPassword({ email, password: PW });
  must(`auth id for ${email}`, !error && !!data?.user?.id);
  return { token: token as string, id: data!.user!.id };
}

// Resource specs. `table` is the DB table for cleanup; `path` is the REST collection.
type Spec = {
  name: string; table: string; path: string;
  body: (uid: string) => Record<string, any>;
  patch: Record<string, any>;
  patchField: string;           // camelCase field expected to change
  nested?: { field: string; value: any };
  hasPost: boolean;             // documents has no POST (created via upload); insert directly
};
const specs: Spec[] = [
  { name: "service-history", table: "service_history", path: "/api/service-history", hasPost: true,
    body: () => ({ branch: "Army", component: "Active", dateEntered: "2010-01-01T00:00:00Z", mos: "11B",
      deployments: [{ location: "Iraq", startDate: "2011-01-01", endDate: "2012-01-01" }] }),
    patch: { mos: "11C" }, patchField: "mos", nested: { field: "deployments", value: [{ location: "Iraq", startDate: "2011-01-01", endDate: "2012-01-01" }] } },
  { name: "medical-conditions", table: "medical_conditions", path: "/api/medical-conditions", hasPost: true,
    body: () => ({ conditionName: "Tinnitus", diagnosedDate: "2015-06-01T00:00:00Z", provider: "VA", notes: "ringing" }),
    patch: { notes: "updated" }, patchField: "notes" },
  { name: "claims", table: "claims", path: "/api/claims", hasPost: true,
    body: () => ({ conditionName: "PTSD", symptoms: ["anxiety", "insomnia"], serviceConnectionType: "direct" }),
    patch: { severity: "severe" }, patchField: "severity", nested: { field: "symptoms", value: ["anxiety", "insomnia"] } },
  { name: "lay-statements", table: "lay_statements", path: "/api/lay-statements", hasPost: true,
    body: () => ({ title: "My account", content: "what I witnessed" }),
    patch: { content: "revised account" }, patchField: "content" },
  { name: "buddy-statements", table: "buddy_statements", path: "/api/buddy-statements", hasPost: true,
    body: () => ({ buddyName: "Jane Doe", buddyEmail: "jane@example.test", relationship: "peer", conditionDescription: "witnessed symptoms" }),
    patch: { relationship: "friend" }, patchField: "relationship" },
  { name: "appeals", table: "appeals", path: "/api/appeals", hasPost: true,
    body: () => ({ type: "higher_level_review", reason: "disagree with rating", newEvidence: "new nexus letter" }),
    patch: { reason: "updated reason" }, patchField: "reason" },
  { name: "consultations", table: "consultations", path: "/api/consultations", hasPost: true,
    body: () => ({ consultationType: "initial_rating", scheduledDate: "2026-02-02T00:00:00Z", scheduledTime: "10:00",
      currentRating: "30", branchOfService: "Army", timezone: "America/New_York" }),
    patch: { notes: "follow-up needed" }, patchField: "notes" },
];

// track created ids for scoped cleanup: { table -> [ids] }
const created: Record<string, string[]> = {};
function track(table: string, id: string) { (created[table] ??= []).push(id); }

async function run() {
  assertStagingTarget();
  const u1 = await login(EMAIL1);
  const u2 = await login(EMAIL2);

  for (const s of specs) {
    console.log(`\n[${s.name}]`);
    // CREATE
    const c = await api("POST", s.path, { token: u1.token, json: s.body(u1.id) });
    ok(`${s.name}: create 200/201 (${c.status})`, c.status === 200 || c.status === 201, JSON.stringify(c.body).slice(0, 200));
    const id = c.body?.id;
    if (!id) { ok(`${s.name}: created id present`, false, "no id returned — skipping rest"); continue; }
    track(s.table, id);

    // camelCase field parity on the create response
    ok(`${s.name}: create returns camelCase (userId present)`, c.body?.userId === u1.id || c.body?.userId != null,
      `userId=${c.body?.userId}`);
    if (s.nested) ok(`${s.name}: nested JSON (${s.nested.field}) round-trips`,
      JSON.stringify(c.body?.[s.nested.field]) === JSON.stringify(s.nested.value), JSON.stringify(c.body?.[s.nested.field]));

    // LIST includes it (owner)
    const list = await api("GET", s.path, { token: u1.token });
    ok(`${s.name}: owner list includes record`, Array.isArray(list.body) && list.body.some((r: any) => r.id === id));

    // PARTIAL UPDATE (owner)
    const upd = await api("PATCH", `${s.path}/${id}`, { token: u1.token, json: s.patch });
    ok(`${s.name}: owner partial update 200 (${upd.status})`, upd.status === 200, JSON.stringify(upd.body).slice(0, 160));
    ok(`${s.name}: update applied (${s.patchField})`, upd.body?.[s.patchField] === (s.patch as any)[s.patchField],
      `got ${upd.body?.[s.patchField]}`);

    // OWNERSHIP: u2 cannot update or delete u1's record
    const crossUpd = await api("PATCH", `${s.path}/${id}`, { token: u2.token, json: s.patch });
    ok(`${s.name}: cross-user update denied (404/403, got ${crossUpd.status})`, crossUpd.status === 404 || crossUpd.status === 403);
    const crossDel = await api("DELETE", `${s.path}/${id}`, { token: u2.token });
    ok(`${s.name}: cross-user delete denied (404/403, got ${crossDel.status})`, crossDel.status === 404 || crossDel.status === 403);

    // u2 list excludes it
    const list2 = await api("GET", s.path, { token: u2.token });
    ok(`${s.name}: cross-user list excludes record`, Array.isArray(list2.body) && !list2.body.some((r: any) => r.id === id));

    // DELETE (owner) then verify gone
    const del = await api("DELETE", `${s.path}/${id}`, { token: u1.token });
    ok(`${s.name}: owner delete 200 (${del.status})`, del.status === 200);
    const after = await api("GET", s.path, { token: u1.token });
    const gone = Array.isArray(after.body) && !after.body.some((r: any) => r.id === id);
    ok(`${s.name}: record no longer present after delete`, gone);
    if (gone) created[s.table] = (created[s.table] || []).filter((x) => x !== id); // already removed
  }

  // documents: no POST route (created via upload). Insert a synthetic row with the user client, then
  // exercise list + delete through the API (mirrors the document-isolation suite's record lifecycle).
  console.log(`\n[documents]`);
  const { data: docRow, error: docErr } = await (await import("./client")).userClient(u1.token)
    .from("documents").insert({ user_id: u1.id, file_name: "synthetic.txt",
      file_url: `/objects/u/${u1.id}/synthetic`, file_size: 12, file_type: "text/plain" }).select("id").maybeSingle();
  ok("documents: synthetic row inserted", !docErr && !!docRow?.id, docErr?.message);
  if (docRow?.id) {
    track("documents", docRow.id);
    const dl = await api("GET", "/api/documents", { token: u1.token });
    ok("documents: owner list includes record (camelCase)", Array.isArray(dl.body) && dl.body.some((r: any) => r.id === docRow.id && r.fileName === "synthetic.txt"));
    const dd = await api("DELETE", `/api/documents/${docRow.id}`, { token: u1.token });
    ok(`documents: owner delete 200 (${dd.status})`, dd.status === 200);
    const dAfter = await api("GET", "/api/documents", { token: u1.token });
    if (Array.isArray(dAfter.body) && !dAfter.body.some((r: any) => r.id === docRow.id)) created["documents"] = [];
  }
}

/** Scoped cleanup: delete ONLY rows this run created (by id), via the service client. Never touches
 *  anything else. Storage objects: this suite creates none (document rows reference placeholders). */
async function cleanup() {
  const admin = adminClient();
  for (const [table, ids] of Object.entries(created)) {
    for (const id of ids) {
      try { await admin.from(table).delete().eq("id", id); console.log(`  · cleaned ${table}/${id}`); }
      catch (e: any) { console.warn(`  ! cleanup failed for ${table}/${id}: ${e?.message}`); }
    }
  }
}

async function main() {
  if (!configured()) {
    console.log("LIVE CRUD suite: PENDING — not executed (BASE_URL + staging credentials not configured).");
    console.log("Configure BASE_URL, SUPABASE_URL, SUPABASE_SECRET_KEY, SEED_USER_PASSWORD (+ staging lock) to run.");
    process.exit(0);
  }
  console.log("Live veteran-data CRUD + ownership suite (synthetic accounts only)\n");
  try {
    await run();
  } catch (e: any) {
    // DIAGNOSE AND REPORT — do NOT auto-repair permissions or mutate the DB beyond our own cleanup.
    console.error(`\nSTOP: ${e?.message}`);
    console.error("Diagnosis: a precondition failed. If this is 'permission denied', inspect Data-API grants");
    console.error("and RLS manually (do NOT auto-run staging:repair-perms); verify the synthetic accounts exist.");
    failures++;
  } finally {
    await cleanup();
  }
  console.log(`\n${failures ? "FAILED" : "ALL PASS"} — live CRUD checks (${ran} ran, ${failures} failed)`);
  process.exit(failures ? 1 : 0);
}
main();
