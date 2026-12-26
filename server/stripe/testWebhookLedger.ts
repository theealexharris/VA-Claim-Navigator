/**
 * Offline regression tests for the webhook event ledger (M7 Part 1 corrections).
 *
 * Covers:
 *  - InMemoryWebhookLedger: claim/duplicate/already_done + lease re-claim of an abandoned in-flight.
 *  - SupabaseWebhookLedger (fake PostgREST builder): atomic claim, duplicate within lease, already_done,
 *    LEASE-BASED RE-CLAIM of an interrupted event (M7 #3), and that datastore ERRORS raise
 *    LedgerUnavailableError rather than being reported as "duplicate" (M7 #4), plus markDone/release
 *    error checking.
 *
 * Run: npm run test:ledger
 */
import assert from "node:assert";
import { InMemoryWebhookLedger, SupabaseWebhookLedger, LedgerUnavailableError, LEASE_MS } from "./webhookLedger";

// ── Fake PostgREST-style table + query builder ──
interface Row { event_id: string; event_type: string; status: string; claimed_at: string; processed_at?: string }
class FakeTable {
  rows: Row[] = [];
  insertError = false;   // simulate a non-collision insert fault
  readError = false;     // simulate a read fault
  writeError = false;    // simulate update/delete fault
}
function makeFrom(t: FakeTable) {
  return (_table: string) => new Builder(t);
}
class Builder {
  private op: "insert" | "update" | "delete" | "select" | null = null;
  private payload: any = null;
  private filters: Record<string, any> = {};
  constructor(private t: FakeTable) {}
  insert(row: any) { this.op = "insert"; this.payload = row; return this; }
  update(patch: any) { this.op = "update"; this.payload = patch; return this; }
  delete() { this.op = "delete"; return this; }
  select(_c?: string) { if (!this.op) this.op = "select"; return this; }
  eq(col: string, val: any) { this.filters[col] = val; return this; }
  private match(r: Row) { return Object.entries(this.filters).every(([k, v]) => (r as any)[k] === v); }
  private run() {
    if (this.op === "insert") {
      if (this.t.insertError) return { data: null, error: { message: "insert fault" } };
      if (this.t.rows.some((r) => r.event_id === this.payload.event_id)) return { data: null, error: { code: "23505", message: "duplicate key" } };
      this.t.rows.push({ ...this.payload }); return { data: { event_id: this.payload.event_id }, error: null };
    }
    if (this.op === "update") {
      if (this.t.writeError) return { data: null, error: { message: "update fault" } };
      const row = this.t.rows.find((r) => this.match(r));
      if (!row) return { data: null, error: null };
      Object.assign(row, this.payload); return { data: { event_id: row.event_id }, error: null };
    }
    if (this.op === "delete") {
      if (this.t.writeError) return { data: null, error: { message: "delete fault" } };
      const before = this.t.rows.length;
      this.t.rows = this.t.rows.filter((r) => !this.match(r));
      return { data: [{ removed: before - this.t.rows.length }], error: null };
    }
    // select
    if (this.t.readError) return { data: null, error: { message: "read fault" } };
    const row = this.t.rows.find((r) => this.match(r));
    return { data: row ? { ...row } : null, error: null };
  }
  async maybeSingle() { return this.run(); }
  then(resolve: any) { resolve(this.run()); } // allow `await builder` without maybeSingle (delete path)
}

async function main() {
  let checks = 0;
  const pass = (m: string) => { checks++; console.log(`  ✓ ${m}`); };

  // ── In-memory ──
  {
    const l = new InMemoryWebhookLedger();
    assert.equal(l.claim("e1", "t"), "claimed");
    assert.equal(l.claim("e1", "t"), "duplicate", "in-flight duplicate");
    l.markDone("e1");
    assert.equal(l.claim("e1", "t"), "already_done", "committed");
    // lease re-claim: simulate an abandoned in-flight by manipulating time
    const real = Date.now; let now = real();
    (Date as any).now = () => now;
    assert.equal(l.claim("e2", "t"), "claimed");
    now += LEASE_MS + 1; // lease expires
    assert.equal(l.claim("e2", "t"), "claimed", "abandoned in-flight re-claimed after lease");
    (Date as any).now = real;
    pass("InMemoryWebhookLedger: claim/duplicate/already_done + lease re-claim");
  }

  // ── Supabase (fake) ──
  {
    const t = new FakeTable();
    const led = new SupabaseWebhookLedger(makeFrom(t));
    assert.equal(await led.claim("evt_a", "checkout"), "claimed", "first claim inserts");
    assert.equal(await led.claim("evt_a", "checkout"), "duplicate", "fresh in-flight => duplicate");
    await led.markDone("evt_a");
    assert.equal(await led.claim("evt_a", "checkout"), "already_done", "committed => already_done");
    pass("SupabaseWebhookLedger: claim → duplicate → done");
  }

  {
    // Lease-based re-claim of an interrupted (processing, stale) event.
    const t = new FakeTable();
    const led = new SupabaseWebhookLedger(makeFrom(t));
    await led.claim("evt_b", "checkout"); // status processing, claimed_at = now
    // age the claim beyond the lease
    t.rows[0].claimed_at = new Date(Date.now() - LEASE_MS - 1000).toISOString();
    assert.equal(await led.claim("evt_b", "checkout"), "claimed", "stale processing re-claimed (M7 #3)");
    // within lease now => duplicate
    assert.equal(await led.claim("evt_b", "checkout"), "duplicate", "fresh claim within lease => duplicate");
    pass("SupabaseWebhookLedger: interrupted event re-claimed after lease");
  }

  {
    // DB errors must NOT be reported as duplicate (M7 #4).
    const t = new FakeTable();
    const led = new SupabaseWebhookLedger(makeFrom(t));
    t.insertError = true; t.readError = true;
    await assert.rejects(() => led.claim("evt_c", "checkout"), LedgerUnavailableError, "insert+read fault => LedgerUnavailableError, not duplicate");
    // markDone / release error checking
    t.insertError = false; t.readError = false;
    await led.claim("evt_d", "checkout");
    t.writeError = true;
    await assert.rejects(() => led.markDone("evt_d"), LedgerUnavailableError, "markDone surfaces write fault");
    await assert.rejects(() => led.release("evt_d"), LedgerUnavailableError, "release surfaces write fault");
    pass("SupabaseWebhookLedger: datastore errors raise LedgerUnavailableError (never 'duplicate')");
  }

  {
    // markDone on a missing row is an error (not silently ignored).
    const t = new FakeTable();
    const led = new SupabaseWebhookLedger(makeFrom(t));
    await assert.rejects(() => led.markDone("ghost"), LedgerUnavailableError, "markDone with no row => error");
    pass("SupabaseWebhookLedger: markDone matching no row raises");
  }

  console.log(`\nWebhookLedger: ALL PASS — ${checks} checks passed`);
}

main().catch((e) => { console.error("FAILED", e); process.exit(1); });
