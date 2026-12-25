/**
 * Offline adapter-level regression: proves SupabaseStorageService applies the field mapping
 * END-TO-END at its call sites (not just the helper in isolation) by stubbing the PostgREST query
 * builder and capturing the payload/returned shape. No network, no DB. Run: npm run test:adapter
 *
 * Guards the Milestone-2 defect: create and update previously inserted camelCase keys into snake_case
 * columns (writes would fail), and list/create/update returned raw snake_case (client fields undefined).
 */
import assert from "node:assert";
import { SupabaseStorageService } from "./storage-service";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

/** A chainable fake of the supabase-js query builder that records insert/update payloads and
 *  resolves to a caller-supplied { data, error } when awaited. */
function fakeClient(captured: any, returnRow: any) {
  const builder: any = {};
  const methods = ["from", "select", "eq", "order", "single", "maybeSingle", "delete"];
  for (const m of methods) builder[m] = (...args: any[]) => { if (m === "from") captured.table = args[0]; return builder; };
  builder.insert = (rows: any[]) => { captured.op = "insert"; captured.payload = rows[0]; return builder; };
  builder.update = (row: any) => { captured.op = "update"; captured.payload = row; return builder; };
  // thenable so `await <chain>` resolves to the PostgREST-style result
  builder.then = (resolve: any) => resolve({ data: returnRow, error: null });
  return builder;
}

function svcWith(captured: any, returnRow: any) {
  const svc = new SupabaseStorageService();
  (svc as any).getClient = () => fakeClient(captured, returnRow);
  return svc;
}

async function main() {
console.log("Supabase adapter field-mapping (end-to-end) tests\n");

await check("createClaim sends snake_case columns to PostgREST and returns camelCase", async () => {
  const cap: any = {};
  const svc = svcWith(cap, { id: "c1", user_id: "u1", condition_name: "tinnitus" });
  const out = await svc.createClaim({ userId: "u1", conditionName: "tinnitus" }, "tok");
  assert.strictEqual(cap.table, "claims");
  assert.strictEqual(cap.op, "insert");
  assert.strictEqual(cap.payload.user_id, "u1", "insert payload must be snake_case");
  assert.strictEqual(cap.payload.condition_name, "tinnitus");
  assert.ok(!("userId" in cap.payload), "no camelCase keys may reach PostgREST");
  assert.strictEqual(out.userId, "u1", "returned row must be camelCase for the client/route");
  assert.strictEqual(out.conditionName, "tinnitus");
});

await check("updateClaim maps payload to snake_case and still sets updated_at", async () => {
  const cap: any = {};
  const svc = svcWith(cap, { id: "c1", user_id: "u1", functional_impact: "sleep loss" });
  const out = await svc.updateClaim("c1", { functionalImpact: "sleep loss" }, "tok");
  assert.strictEqual(cap.op, "update");
  assert.strictEqual(cap.payload.functional_impact, "sleep loss");
  assert.ok("updated_at" in cap.payload, "updated_at must still be set");
  assert.strictEqual(out.functionalImpact, "sleep loss");
});

await check("getClaims returns a camelCase array (list parity)", async () => {
  const cap: any = {};
  const svc = svcWith(cap, [{ id: "c1", user_id: "u1", condition_name: "tinnitus" }]);
  const out = await svc.getClaims("u1", "tok");
  assert.ok(Array.isArray(out) && out.length === 1);
  assert.strictEqual(out[0].userId, "u1");
  assert.strictEqual(out[0].conditionName, "tinnitus");
});

await check("createServiceHistory + createConsultation also map writes to snake_case", async () => {
  const c1: any = {}; const s1 = svcWith(c1, { id: "s1", user_id: "u1", branch_of_service: "Army" });
  await s1.createServiceHistory({ userId: "u1", branchOfService: "Army" }, "tok");
  assert.strictEqual(c1.payload.user_id, "u1");
  assert.strictEqual(c1.payload.branch_of_service, "Army");
  const c2: any = {}; const s2 = svcWith(c2, { id: "x1", user_id: "u1", scheduled_at: "t" });
  await s2.createConsultation({ userId: "u1", scheduledAt: "t" }, "tok");
  assert.strictEqual(c2.payload.user_id, "u1");
  assert.strictEqual(c2.payload.scheduled_at, "t");
});

console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
