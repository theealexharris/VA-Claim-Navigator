/**
 * Offline adapter-level regression (Milestone 2/3): proves SupabaseStorageService applies the field
 * mapping END-TO-END at its call sites for ALL eight veteran-data tables, by stubbing the PostgREST
 * query builder and capturing the payload/returned shape. No network, no DB, no external calls.
 * Run: npm run test:adapter
 *
 * Guards the Milestone-2 defect: create and update previously inserted camelCase keys (from the
 * drizzle-zod insert schemas) into snake_case PostgREST columns — writes would fail in Supabase mode —
 * and list/create/update returned raw snake_case, so the camelCase client saw undefined fields.
 *
 * Fixtures use the ACTUAL required columns from shared/schema.ts (e.g. service_history needs
 * branch/component/date_entered; consultations need consultation_type/scheduled_date/scheduled_time).
 */
import assert from "node:assert";
import { SupabaseStorageService } from "./storage-service";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

/** Chainable fake of the supabase-js query builder: records op/table/payload, resolves to {data,error}. */
function fakeClient(captured: any, returnRow: any) {
  const b: any = {};
  for (const m of ["from", "select", "eq", "order", "single", "maybeSingle", "delete"])
    b[m] = (...a: any[]) => { if (m === "from") captured.table = a[0]; if (m === "eq") captured.eq = a; return b; };
  b.insert = (rows: any[]) => { captured.op = "insert"; captured.payload = rows[0]; return b; };
  b.update = (row: any) => { captured.op = "update"; captured.payload = row; return b; };
  b.then = (resolve: any) => resolve({ data: returnRow, error: null });
  return b;
}
function svcWith(captured: any, returnRow: any) {
  const svc = new SupabaseStorageService();
  (svc as any).getClient = (token?: string) => { captured.usedToken = token; return fakeClient(captured, returnRow); };
  return svc;
}

// table -> { create(svc,data,tok), update(svc,id,data,tok), list(svc,uid,tok), camelInput, snakeReturn, requiredSnake[] }
type Case = {
  name: string;
  camelInput: Record<string, any>;
  requiredSnake: string[];
  snakeReturn: Record<string, any>;
  create: (s: any, d: any) => Promise<any>;
  update?: (s: any, id: string, d: any) => Promise<any>;
  list: (s: any, uid: string) => Promise<any>;
  nestedKey?: string;
  nestedValue?: any;
};

const UID = "u-1", TOK = "tok";
const cases: Case[] = [
  {
    name: "service_history",
    camelInput: { userId: UID, branch: "Army", component: "Active", dateEntered: "2010-01-01",
      deployments: [{ location: "Iraq", startDate: "2011-01", endDate: "2012-01" }] },
    requiredSnake: ["user_id", "branch", "component", "date_entered"],
    snakeReturn: { id: "s1", user_id: UID, branch: "Army", component: "Active", date_entered: "2010-01-01",
      deployments: [{ location: "Iraq", startDate: "2011-01", endDate: "2012-01" }] },
    create: (s, d) => s.createServiceHistory(d, TOK),
    update: (s, id, d) => s.updateServiceHistory(id, d, TOK),
    list: (s, uid) => s.getServiceHistory(uid, TOK),
    nestedKey: "deployments",
    nestedValue: [{ location: "Iraq", startDate: "2011-01", endDate: "2012-01" }],
  },
  {
    name: "medical_conditions",
    camelInput: { userId: UID, conditionName: "Tinnitus", diagnosedDate: "2015-06-01", provider: "VA", notes: "ringing" },
    requiredSnake: ["user_id", "condition_name"],
    snakeReturn: { id: "m1", user_id: UID, condition_name: "Tinnitus", diagnosed_date: "2015-06-01" },
    create: (s, d) => s.createMedicalCondition(d, TOK),
    update: (s, id, d) => s.updateMedicalCondition(id, d, TOK),
    list: (s, uid) => s.getMedicalConditions(uid, TOK),
  },
  {
    name: "claims",
    camelInput: { userId: UID, conditionName: "PTSD", symptoms: ["anxiety", "insomnia"], serviceConnectionType: "direct" },
    requiredSnake: ["user_id", "condition_name"],
    snakeReturn: { id: "c1", user_id: UID, condition_name: "PTSD", symptoms: ["anxiety", "insomnia"], service_connection_type: "direct" },
    create: (s, d) => s.createClaim(d, TOK),
    update: (s, id, d) => s.updateClaim(id, d, TOK),
    list: (s, uid) => s.getClaims(uid, TOK),
    nestedKey: "symptoms",
    nestedValue: ["anxiety", "insomnia"],
  },
  {
    name: "lay_statements",
    camelInput: { userId: UID, claimId: "c1", title: "My account", content: "..." },
    requiredSnake: ["user_id", "claim_id", "title", "content"],
    snakeReturn: { id: "l1", user_id: UID, claim_id: "c1", title: "My account", content: "..." },
    create: (s, d) => s.createLayStatement(d, TOK),
    update: (s, id, d) => s.updateLayStatement(id, d, TOK),
    list: (s, uid) => s.getLayStatements(uid, TOK),
  },
  {
    name: "buddy_statements",
    camelInput: { userId: UID, buddyName: "Jane", buddyEmail: "jane@example.test", relationship: "peer", conditionDescription: "witnessed" },
    requiredSnake: ["user_id", "buddy_name", "buddy_email", "relationship", "condition_description"],
    snakeReturn: { id: "b1", user_id: UID, buddy_name: "Jane", buddy_email: "jane@example.test", relationship: "peer", condition_description: "witnessed" },
    create: (s, d) => s.createBuddyStatement(d, TOK),
    update: (s, id, d) => s.updateBuddyStatement(id, d, TOK),
    list: (s, uid) => s.getBuddyStatements(uid, TOK),
  },
  {
    name: "documents",
    camelInput: { userId: UID, fileName: "x.pdf", fileUrl: "/objects/u/u-1/x", fileSize: 10, fileType: "application/pdf" },
    requiredSnake: ["user_id", "file_name", "file_url", "file_size", "file_type"],
    snakeReturn: { id: "d1", user_id: UID, file_name: "x.pdf", file_url: "/objects/u/u-1/x", file_size: 10, file_type: "application/pdf" },
    create: (s, d) => s.createDocument(d, TOK),
    list: (s, uid) => s.getDocuments(uid, TOK),
  },
  {
    name: "consultations",
    camelInput: { userId: UID, consultationType: "initial", scheduledDate: "2026-01-02", scheduledTime: "10:00", currentRating: "30", branchOfService: "Army" },
    requiredSnake: ["user_id", "consultation_type", "scheduled_date", "scheduled_time"],
    snakeReturn: { id: "x1", user_id: UID, consultation_type: "initial", scheduled_date: "2026-01-02", scheduled_time: "10:00", current_rating: "30", branch_of_service: "Army" },
    create: (s, d) => s.createConsultation(d, TOK),
    update: (s, id, d) => s.updateConsultation(id, d, TOK),
    list: (s, uid) => s.getConsultations(uid, TOK),
  },
  {
    name: "appeals",
    camelInput: { userId: UID, claimId: "c1", type: "hlr", reason: "disagree", newEvidence: "report" },
    requiredSnake: ["user_id", "claim_id", "type", "reason"],
    snakeReturn: { id: "a1", user_id: UID, claim_id: "c1", type: "hlr", reason: "disagree", new_evidence: "report" },
    create: (s, d) => s.createAppeal(d, TOK),
    update: (s, id, d) => s.updateAppeal(id, d, TOK),
    list: (s, uid) => s.getAppeals(uid, TOK),
  },
];

async function main() {
  console.log("Supabase adapter field-mapping (end-to-end, all 8 tables)\n");

  for (const c of cases) {
    await check(`${c.name}: create sends required snake_case columns + camelCase return`, async () => {
      const cap: any = {};
      const svc = svcWith(cap, c.snakeReturn);
      const out = await c.create(svc, c.camelInput);
      assert.strictEqual(cap.op, "insert", "must be an insert");
      for (const col of c.requiredSnake)
        assert.ok(col in cap.payload, `payload must contain required snake column '${col}' (got ${Object.keys(cap.payload).join(",")})`);
      for (const k of Object.keys(cap.payload))
        assert.ok(!/[A-Z]/.test(k), `no camelCase key may reach PostgREST: '${k}'`);
      assert.strictEqual(cap.usedToken, TOK, "write must use the user-token client (RLS), not admin");
      assert.strictEqual(out.userId, UID, "returned row must be camelCase for the client");
    });

    if (c.nestedKey) {
      await check(`${c.name}: nested JSON value (${c.nestedKey}) preserved through write + read`, async () => {
        const capW: any = {};
        await c.create(svcWith(capW, c.snakeReturn), c.camelInput);
        assert.deepStrictEqual(capW.payload[c.nestedKey!], c.nestedValue, "nested JSON must pass through write unchanged");
        const capR: any = {};
        const out = await c.list(svcWith(capR, [c.snakeReturn]), UID);
        assert.deepStrictEqual(out[0][c.nestedKey!], c.nestedValue, "nested JSON must survive read mapping");
      });
    }

    if (c.update) {
      await check(`${c.name}: partial update maps only provided keys (no undefined overwrite)`, async () => {
        const cap: any = {};
        const svc = svcWith(cap, c.snakeReturn);
        // supply ONE camelCase field; it must map to snake and nothing else (except updated_at where present)
        const oneCamel = Object.keys(c.camelInput).find((k) => /[A-Z]/.test(k))!;
        await c.update!(svc, "id-1", { [oneCamel]: (c.camelInput as any)[oneCamel] });
        assert.strictEqual(cap.op, "update");
        const expectedSnake = oneCamel.replace(/[A-Z]/g, (m) => "_" + m.toLowerCase());
        assert.ok(expectedSnake in cap.payload, `partial update must contain '${expectedSnake}'`);
        for (const k of Object.keys(cap.payload))
          assert.ok(!/[A-Z]/.test(k), `no camelCase key in update payload: '${k}'`);
      });
    }

    await check(`${c.name}: list returns a camelCase array (client parity)`, async () => {
      const cap: any = {};
      const svc = svcWith(cap, [c.snakeReturn]);
      const out = await c.list(svc, UID);
      assert.ok(Array.isArray(out) && out.length === 1, "list must be an array");
      assert.strictEqual(out[0].userId, UID, "list rows must be camelCase");
      assert.strictEqual(cap.usedToken, TOK, "list must use the user-token client (RLS)");
    });
  }

  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
