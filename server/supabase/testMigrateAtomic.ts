/**
 * Failure-injection test for the atomic migration applier (item 1).
 * Proves that if RLS installation fails, the whole transaction ROLLS BACK (no COMMIT), so the
 * CREATE TABLE statements never persist. No database — uses a fake SQL runner. Run: npm run test:atomic
 */
import assert from "node:assert";
import { applyAtomic, composeAtomicStatements, RLS_MARKER, type SqlRunner } from "./migrateAtomic";

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log(`  ✓ ${name}`); })
    .catch((e) => { console.error(`  ✗ ${name}\n    ${e?.message || e}`); process.exitCode = 1; });
}

class FakeRunner implements SqlRunner {
  log: string[] = [];
  constructor(private failOn?: (sql: string) => boolean) {}
  async query(sql: string): Promise<unknown> {
    const tag = sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" ? sql : sql.slice(0, 24).replace(/\s+/g, " ");
    this.log.push(tag);
    if (this.failOn && this.failOn(sql)) throw new Error("injected failure");
    return undefined;
  }
}

async function main() {
  console.log("Atomic migration failure-injection tests\n");

  const statements = composeAtomicStatements();
  await check("composition has schema before the RLS marker", () => {
    const idx = statements.indexOf(RLS_MARKER);
    assert.ok(idx > 0 && idx < statements.length - 1, "RLS marker should sit between schema and RLS SQL");
    assert.ok(statements.slice(0, idx).some((s) => /create table/i.test(s)), "schema CREATE TABLEs precede RLS");
    assert.ok(/enable row level security/i.test(statements[statements.length - 1]), "RLS section enables RLS");
  });

  await check("happy path commits once, no rollback", async () => {
    const r = new FakeRunner();
    await applyAtomic(r, statements);
    assert.strictEqual(r.log[0], "BEGIN");
    assert.strictEqual(r.log[r.log.length - 1], "COMMIT");
    assert.ok(!r.log.includes("ROLLBACK"));
  });

  await check("RLS failure => ROLLBACK and NO COMMIT (tables not persisted)", async () => {
    const r = new FakeRunner((sql) => /enable row level security/i.test(sql));
    await assert.rejects(() => applyAtomic(r, statements), /injected failure/);
    assert.strictEqual(r.log[0], "BEGIN");
    assert.ok(r.log.includes("ROLLBACK"), "must roll back on failure");
    assert.ok(!r.log.includes("COMMIT"), "must NOT commit when RLS fails");
  });

  await check("schema failure => ROLLBACK and NO COMMIT", async () => {
    const r = new FakeRunner((sql) => /create table/i.test(sql));
    await assert.rejects(() => applyAtomic(r, statements), /injected failure/);
    assert.ok(r.log.includes("ROLLBACK"));
    assert.ok(!r.log.includes("COMMIT"));
  });

  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}

main();
