/**
 * LIVE document-isolation tests over ACTUAL authenticated application endpoints (item 4).
 * Exercises upload, download, listing, deletion, and cross-user access against a running staging
 * server — NOT just namespacing. Fail-closed and no-skip: any failed/missing setup makes the whole
 * suite FAIL (never a false pass).
 *
 * Requires a running staging server:
 *   BASE_URL=https://<staging>.onrender.com  (or http://localhost:3000 with staging env)
 *   + staging guard env + SUPABASE_URL + SUPABASE_SECRET_KEY + SEED_USER_PASSWORD
 * Run:  npm run test:docs
 */
import { createHmac } from "node:crypto";
import { assertStagingTarget } from "./guards";
import { adminClient, authClient, userClient } from "./client";
import { deleteUserFile } from "./storage";

// When the owner-only staging lock is enabled, every request (incl. /api, /objects) must present the
// staging access token out-of-band via X-Staging-Access so it coexists with Authorization: Bearer.
const STAGING_ACCESS = process.env.STAGING_LOCK_PASSWORD
  ? createHmac("sha256", process.env.STAGING_LOCK_PASSWORD).update("vcn-staging-access-v1").digest("hex")
  : "";

const EMAIL1 = "synthetic.tester1@example.test";
const EMAIL2 = "synthetic.tester2@example.test";
const BASE = (process.env.BASE_URL || "").replace(/\/$/, "");

let failures = 0;
let ran = 0;
function ok(name: string, cond: boolean) {
  ran++;
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name}`); }
}
/** Hard precondition — throws (aborts the suite) if it fails, so setup can never yield a pass. */
function must(name: string, cond: boolean): void {
  if (!cond) throw new Error(`PRECONDITION FAILED: ${name}`);
  console.log(`  · setup ok: ${name}`);
}

async function api(method: string, path: string, opts: { token?: string; json?: any; body?: Buffer; contentType?: string } = {}) {
  const headers: Record<string, string> = {};
  if (STAGING_ACCESS) headers["X-Staging-Access"] = STAGING_ACCESS;
  if (opts.token) headers["Authorization"] = `Bearer ${opts.token}`;
  let body: any;
  if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }
  else if (opts.body) { headers["Content-Type"] = opts.contentType || "application/octet-stream"; body = opts.body; }
  const res = await fetch(`${BASE}${path}`, { method, headers, body });
  const text = await res.text();
  let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed, raw: text };
}

async function login(email: string, password: string): Promise<{ token: string; id: string }> {
  const r = await api("POST", "/api/auth/login", { json: { email, password } });
  must(`login ${email} returns 200`, r.status === 200);
  const token = r.body?.accessToken || r.body?.token;
  must(`login ${email} returns an access token`, typeof token === "string" && token.length > 10);
  // Resolve the canonical id via Supabase on a FRESH, non-shared publishable-key client (authClient) —
  // never the shared admin client — so this sign-in cannot contaminate privileged queries.
  const { data, error } = await authClient().auth.signInWithPassword({ email, password });
  must(`resolve auth id for ${email}`, !error && !!data?.user?.id);
  return { token, id: data!.user!.id };
}

async function insertDocRow(token: string, userId: string, name: string): Promise<string> {
  const { data, error } = await userClient(token).from("documents").insert({
    user_id: userId, file_name: name, file_url: `/objects/u/${userId}/placeholder`, file_size: 10, file_type: "text/plain",
  }).select("id").maybeSingle();
  must(`insert document row (${name})`, !error && !!data?.id);
  return data!.id as string;
}

async function main() {
  assertStagingTarget({ requireApiTarget: true });
  must("BASE_URL is set", BASE.length > 0);
  const password = (process.env.SEED_USER_PASSWORD || "").trim();
  must("SEED_USER_PASSWORD is set", password.length >= 10);

  console.log("Live document-isolation tests (endpoints)\n");
  const u1 = await login(EMAIL1, password);
  const u2 = await login(EMAIL2, password);

  // ── Upload via the real endpoint (u1) ───────────────────────────────────────
  // Correct route is POST /api/uploads/request-url -> { uploadURL, objectPath, metadata }.
  const urlRes = await api("POST", "/api/uploads/request-url", { token: u1.token, json: { name: "doc-iso.txt", size: 20, contentType: "text/plain" } });
  must(`request-url returns 200 (got ${urlRes.status})`, urlRes.status === 200);
  must("request-url response contract { uploadURL, objectPath, metadata }",
    typeof urlRes.body?.uploadURL === "string" && typeof urlRes.body?.objectPath === "string" && !!urlRes.body?.metadata);

  // Supabase uploads REQUIRE auth. A MISSING token must be rejected (401), never stored on temp disk.
  const putNone = await api("PUT", urlRes.body.uploadURL, { body: Buffer.from("x"), contentType: "text/plain" });
  must(`PUT with NO token is rejected (401, got ${putNone.status})`, putNone.status === 401 && putNone.body?.success !== true);

  // A Supabase upload FAILURE must not masquerade as success: a bogus token must be rejected
  // (401), never return success:true — otherwise the file would persist only on unguarded temp disk.
  const putBad = await api("PUT", urlRes.body.uploadURL, { token: "invalid.jwt.token", body: Buffer.from("x"), contentType: "text/plain" });
  must(`PUT with invalid token is rejected, not masqueraded as success (got ${putBad.status})`,
    putBad.status === 401 && putBad.body?.success !== true);

  const putRes = await api("PUT", urlRes.body.uploadURL, { token: u1.token, body: Buffer.from("doc isolation body"), contentType: "text/plain" });
  must(`PUT upload returns 200 (got ${putRes.status})`, putRes.status === 200);
  must("PUT response contract { success:true, key, objectPath, fileId }",
    putRes.body?.success === true && typeof putRes.body?.key === "string" && typeof putRes.body?.objectPath === "string" && typeof putRes.body?.fileId === "string");
  const key: string = putRes.body?.key || "";
  must("upload returned a namespaced object key for u1", key.startsWith(`u/${u1.id}/`));
  must("returned objectPath points at the namespaced (ownership-checked) key",
    putRes.body?.objectPath === `/objects/${key}`);

  // ── Download via /objects (real endpoint) ───────────────────────────────────
  const dl1 = await api("GET", `/objects/${key}`, { token: u1.token });
  ok(`owner (u1) can download own object (200, got ${dl1.status})`, dl1.status === 200);
  const dlCross = await api("GET", `/objects/${key}`, { token: u2.token });
  ok(`other user (u2) CANNOT download u1's object (403, got ${dlCross.status})`, dlCross.status === 403);
  const dlAnon = await api("GET", `/objects/${key}`);
  ok(`unauthenticated download of a namespaced object is denied (401, got ${dlAnon.status})`, dlAnon.status === 401);

  // Non-namespaced /objects paths (the old local-temp fallback) must NOT be served in Supabase mode —
  // temp files are not owner-tagged, so serving them would allow cross-user access via a guessed path.
  const nonNs = urlRes.body.objectPath.replace(/^\/objects\//, ""); // uploads/<uuid>/doc-iso.txt
  const tempProbeOwner = await api("GET", `/objects/${nonNs}`, { token: u1.token });
  ok(`non-namespaced temp path not served to owner (404, got ${tempProbeOwner.status})`, tempProbeOwner.status === 404);
  const tempProbeCross = await api("GET", `/objects/${nonNs}`, { token: u2.token });
  ok(`non-namespaced temp path not served cross-user (404, got ${tempProbeCross.status})`, tempProbeCross.status === 404);

  // ── Listing + deletion via /api/documents (real endpoints) ──────────────────
  const d1 = await insertDocRow(u1.token, u1.id, "u1-doc.txt");
  const d2 = await insertDocRow(u2.token, u2.id, "u2-doc.txt");

  const list1 = await api("GET", "/api/documents", { token: u1.token });
  ok(`u1 list returns 200 (got ${list1.status})`, list1.status === 200);
  ok("u1 list INCLUDES own document", Array.isArray(list1.body) && list1.body.some((d: any) => d.id === d1));
  ok("u1 list EXCLUDES user2's document", Array.isArray(list1.body) && !list1.body.some((d: any) => d.id === d2));

  const list2 = await api("GET", "/api/documents", { token: u2.token });
  ok("u2 list EXCLUDES user1's document", Array.isArray(list2.body) && !list2.body.some((d: any) => d.id === d1));

  const delCross = await api("DELETE", `/api/documents/${d1}`, { token: u2.token });
  ok(`u2 CANNOT delete u1's document (404, got ${delCross.status})`, delCross.status === 404);
  const stillThere = await api("GET", "/api/documents", { token: u1.token });
  ok("u1's document still present after cross-user delete attempt", Array.isArray(stillThere.body) && stillThere.body.some((d: any) => d.id === d1));

  // Document-RECORD deletion (DELETE /api/documents/:id) — distinct from physical storage-object
  // deletion (the uploaded bucket object `key`, removed via deleteUserFiles below). This asserts the
  // DB record lifecycle specifically: the owner can delete it, and it is then gone from the listing.
  const delOwn = await api("DELETE", `/api/documents/${d1}`, { token: u1.token });
  ok(`u1 CAN delete own document RECORD (200, got ${delOwn.status})`, delOwn.status === 200);
  const afterDel = await api("GET", "/api/documents", { token: u1.token });
  ok("deleted document record is no longer present in u1's listing",
    Array.isArray(afterDel.body) && !afterDel.body.some((d: any) => d.id === d1));

  // Cleanup — remove ONLY the objects/rows this test created (not the whole namespace).
  const admin = adminClient();
  await admin.from("documents").delete().eq("id", d2);
  await deleteUserFile(key).catch(() => {});

  // No-skip guard: require that the expected number of assertions actually ran.
  ok("expected number of checks executed (no skipped setup)", ran >= 11);

  console.log(`\n${failures ? "FAILED" : "ALL PASS"} — document-isolation endpoint checks (${ran} ran)`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
