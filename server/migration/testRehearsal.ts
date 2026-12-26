/**
 * Offline rehearsal of the production migration engine (M7 Part 4) — SYNTHETIC fixtures only, no real
 * data, no network. Exercises dry-run, source/dest validation, duplicate prevention, FK verification,
 * storage-object checksum parity, incremental migration, resume-after-failure, redacted reporting, and
 * safe rollback.
 *
 * Run: npm run test:rehearsal
 */
import assert from "node:assert";
import {
  MigrationEngine, MigrationRecord, SourceStore, DestStore, Checkpoint, emptyCheckpoint,
  renderReport, sha256,
} from "./rehearsal";

// ── Synthetic in-memory stores ──
class FakeSource implements SourceStore {
  constructor(public data: Record<string, MigrationRecord[]>, public label = "synthetic-insforge", public okFlag = true) {}
  identity() { return { ok: this.okFlag, label: this.label }; }
  async list(c: string, since?: string) {
    const all = this.data[c] ?? [];
    return since ? all.filter((r) => r.updatedAt > since) : all;
  }
  async objectChecksum(c: string, id: string, name: string) {
    const rec = (this.data[c] ?? []).find((r) => r.id === id);
    const buf = rec?.objects?.[name];
    return buf ? sha256(buf) : null;
  }
}
class FakeDest implements DestStore {
  store: Record<string, Map<string, MigrationRecord>> = {};
  constructor(public label = "synthetic-supabase", public okFlag = true, public corruptObjects = false) {}
  identity() { return { ok: this.okFlag, label: this.label }; }
  private col(c: string) { return (this.store[c] ??= new Map()); }
  async has(c: string, id: string) { return this.col(c).has(id); }
  async put(c: string, rec: MigrationRecord) { this.col(c).set(rec.id, rec); }
  async remove(c: string, id: string) { this.col(c).delete(id); }
  async objectChecksum(c: string, id: string, name: string) {
    const rec = this.col(c).get(id);
    const buf = rec?.objects?.[name];
    if (!buf) return null;
    return this.corruptObjects ? "corrupted" : sha256(buf);
  }
}

const rec = (id: string, updatedAt: string, extra: Partial<MigrationRecord> = {}): MigrationRecord => ({ id, updatedAt, ...extra });

async function main() {
  let checks = 0;
  const pass = (m: string) => { checks++; console.log(`  ✓ ${m}`); };

  // Fixtures: users (parents) + documents (children with FK to a user + a storage object).
  const userA = rec("u_a", "2026-01-01T00:00:00Z");
  const userB = rec("u_b", "2026-01-02T00:00:00Z");
  const doc1 = rec("d_1", "2026-01-03T00:00:00Z", { refs: { owner: { collection: "users", id: "u_a" } }, objects: { file: Buffer.from("synthetic-pdf-1") } });
  const docOrphan = rec("d_orphan", "2026-01-04T00:00:00Z", { refs: { owner: { collection: "users", id: "u_missing" } } });

  // 1. Dry-run makes no writes.
  {
    const src = new FakeSource({ users: [userA, userB], documents: [doc1] });
    const dst = new FakeDest();
    const r = await new MigrationEngine(src, dst).migrate({ collections: ["users", "documents"], dryRun: true });
    assert.equal(r.mode, "dry-run");
    assert.equal(dst.store["users"]?.size ?? 0, 0, "dry-run wrote nothing");
    assert.ok(r.collections.find((c) => c.collection === "users")!.migrated === 2);
    pass("dry-run plans without writing");
  }

  // 2. Source/dest validation.
  await assert.rejects(() => new MigrationEngine(new FakeSource({}, "x", false), new FakeDest()).migrate({ collections: [] }), /source validation failed/);
  await assert.rejects(() => new MigrationEngine(new FakeSource({}), new FakeDest("y", false)).migrate({ collections: [] }), /dest validation failed/);
  pass("source & destination validation gate the run");

  // 3. Apply migrates parents then children; FK verified; object checksum parity.
  const cp: Checkpoint = emptyCheckpoint();
  {
    const src = new FakeSource({ users: [userA, userB], documents: [doc1] });
    const dst = new FakeDest();
    const eng = new MigrationEngine(src, dst);
    const r = await eng.migrate({ collections: ["users", "documents"], checkpoint: cp });
    assert.ok(r.ok, "apply ok");
    assert.equal(dst.store["users"].size, 2);
    assert.equal(dst.store["documents"].size, 1);
    assert.equal(r.collections.find((c) => c.collection === "documents")!.objectMismatches, 0, "checksum parity");
    pass("apply migrates with FK + storage-object checksum verification");
  }

  // 4. Duplicate prevention on a second run (idempotent).
  {
    const src = new FakeSource({ users: [userA, userB], documents: [doc1] });
    const dst = new FakeDest();
    const eng = new MigrationEngine(src, dst);
    await eng.migrate({ collections: ["users"] });
    const r2 = await eng.migrate({ collections: ["users"] });
    assert.equal(r2.collections[0].migrated, 0, "nothing re-migrated");
    assert.equal(r2.collections[0].skippedDuplicate, 2, "both skipped as duplicates");
    pass("duplicate prevention (re-run migrates nothing)");
  }

  // 5. FK violation surfaces (orphan child whose parent is absent).
  {
    const src = new FakeSource({ documents: [docOrphan] });
    const dst = new FakeDest();
    const r = await new MigrationEngine(src, dst).migrate({ collections: ["documents"] });
    assert.equal(r.ok, false, "run flagged not-ok");
    assert.equal(r.collections[0].fkViolations, 1, "orphan FK violation counted");
    assert.equal(dst.store["documents"]?.size ?? 0, 0, "orphan not written");
    pass("foreign-key violation detected and record withheld");
  }

  // 6. Storage-object mismatch surfaces.
  {
    const src = new FakeSource({ users: [userA], documents: [doc1] });
    const dst = new FakeDest("synthetic-supabase", true, /*corruptObjects*/ true);
    const r = await new MigrationEngine(src, dst).migrate({ collections: ["users", "documents"] });
    assert.equal(r.collections.find((c) => c.collection === "documents")!.objectMismatches, 1, "checksum mismatch counted");
    assert.equal(r.ok, false);
    pass("storage-object checksum mismatch detected");
  }

  // 7. Incremental migration (only records newer than cursor).
  {
    const src = new FakeSource({ users: [userA, userB] });
    const dst = new FakeDest();
    const eng = new MigrationEngine(src, dst);
    const c: Checkpoint = emptyCheckpoint();
    await eng.migrate({ collections: ["users"], checkpoint: c });        // migrates both, cursor advances
    const userC = rec("u_c", "2026-02-01T00:00:00Z");
    src.data["users"].push(userC);
    const r = await eng.migrate({ collections: ["users"], incremental: true, checkpoint: c });
    assert.equal(r.collections[0].sourceCount, 1, "only the new record considered");
    assert.equal(r.collections[0].migrated, 1, "only the new record migrated");
    pass("incremental migration respects the cursor");
  }

  // 8. Resume-after-failure (checkpoint of completed ids skips redo).
  {
    const src = new FakeSource({ users: [userA, userB] });
    const dst = new FakeDest();
    const c: Checkpoint = emptyCheckpoint();
    c.completed["users"] = ["u_a"]; // pretend u_a completed before a crash
    dst.store["users"] = new Map([["u_a", userA]]);
    const r = await new MigrationEngine(src, dst).migrate({ collections: ["users"], checkpoint: c });
    assert.equal(r.collections[0].resumedSkips + r.collections[0].skippedDuplicate >= 1, true, "u_a not redone");
    assert.ok(dst.store["users"].has("u_b"), "u_b completed on resume");
    pass("resume-after-failure skips already-completed ids");
  }

  // 9. Safe rollback removes ONLY this run's created ids.
  {
    const src = new FakeSource({ users: [userA, userB] });
    const dst = new FakeDest();
    const eng = new MigrationEngine(src, dst);
    const c: Checkpoint = emptyCheckpoint();
    await eng.migrate({ collections: ["users"], checkpoint: c });
    // a NEW record created after cutover must survive rollback
    dst.store["users"].set("u_new_after_cutover", rec("u_new_after_cutover", "2026-03-01T00:00:00Z"));
    const removed = await eng.rollback(c);
    assert.equal(removed["users"], 2, "only the 2 migrated ids removed");
    assert.ok(dst.store["users"].has("u_new_after_cutover"), "post-cutover record protected");
    pass("rollback removes only migrated ids, protects new data");
  }

  // 10. Redacted report has counts, no record payloads.
  {
    const src = new FakeSource({ users: [userA] });
    const dst = new FakeDest();
    const r = await new MigrationEngine(src, dst).migrate({ collections: ["users"], dryRun: true });
    const text = renderReport(r);
    assert.ok(text.includes("source=1") && text.includes("migrated=1"));
    assert.ok(!text.includes("u_a"), "report does not leak record ids/PII");
    pass("reconciliation report is redacted (counts only)");
  }

  console.log(`\nMigrationRehearsal: ALL PASS — ${checks} checks passed`);
}

main().catch((e) => { console.error("FAILED", e); process.exit(1); });
