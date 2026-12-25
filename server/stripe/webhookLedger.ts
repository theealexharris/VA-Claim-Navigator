/**
 * Stripe webhook event ledger (M6 Part 1, items 1–3).
 *
 * Problem: idempotency was per-process/in-memory and events were marked processed BEFORE their side
 * effects, so a restart lost dedup state and a failed entitlement write could be "swallowed" (no retry).
 *
 * This ledger separates CLAIM → side effects → COMMIT:
 *   - claim(id): returns true only if this process may process the event now. Returns false if the
 *     event is already committed (done) OR currently in-flight (concurrent duplicate). This is the
 *     single choke point that prevents double grants / duplicate affiliate commissions.
 *   - markDone(id): commit — the event will never be processed again.
 *   - release(id): the side effects FAILED; release the claim so a later Stripe re-delivery can retry.
 *
 * Two implementations:
 *   - InMemoryWebhookLedger: default; correct within one process (synchronous claim via Sets).
 *   - SupabaseWebhookLedger: DURABLE and multi-instance — backed by a unique-keyed table so a claim is
 *     an atomic INSERT and dedup survives restarts/redeploys. PREPARED; enabled once the migration in
 *     migrations/0001_stripe_webhook_events.sql is applied (separate authorization) and a durable
 *     ledger is installed via setWebhookLedger().
 */
export type ClaimResult = "claimed" | "duplicate" | "already_done";

export interface WebhookEventLedger {
  claim(eventId: string, eventType: string): Promise<ClaimResult> | ClaimResult;
  markDone(eventId: string): Promise<void> | void;
  release(eventId: string): Promise<void> | void;
}

export class InMemoryWebhookLedger implements WebhookEventLedger {
  private done = new Set<string>();
  private inFlight = new Set<string>();
  private order: string[] = [];
  private readonly cap = 10000;

  claim(eventId: string): ClaimResult {
    if (this.done.has(eventId)) return "already_done";
    if (this.inFlight.has(eventId)) return "duplicate";
    this.inFlight.add(eventId);
    return "claimed";
  }
  markDone(eventId: string): void {
    this.inFlight.delete(eventId);
    if (!this.done.has(eventId)) {
      this.done.add(eventId); this.order.push(eventId);
      if (this.order.length > this.cap) { const old = this.order.shift(); if (old) this.done.delete(old); }
    }
  }
  release(eventId: string): void { this.inFlight.delete(eventId); }
}

/**
 * DURABLE, multi-instance ledger. Each claim is an atomic INSERT of (event_id) with status
 * 'processing'; the table's PRIMARY KEY on event_id makes concurrent/duplicate claims fail, which we
 * translate to "duplicate". A row already 'done' → "already_done". On success we UPDATE to 'done'; on
 * failure we DELETE the row so Stripe's retry can re-claim. Uses the service-role admin client (this
 * table holds no user data and is not subject to RLS); see the migration for the schema + grants.
 *
 * NOTE: not wired by default — getWebhookLedger() returns the in-memory ledger until a durable one is
 * installed (after the migration is authorized + applied).
 */
export class SupabaseWebhookLedger implements WebhookEventLedger {
  constructor(private adminFrom: (table: string) => any) {}
  private readonly table = "stripe_webhook_events";

  async claim(eventId: string, eventType: string): Promise<ClaimResult> {
    // Atomic insert; PK collision => already claimed/processed by someone.
    const ins = await this.adminFrom(this.table)
      .insert({ event_id: eventId, event_type: eventType, status: "processing" })
      .select("event_id")
      .maybeSingle();
    if (!ins.error && ins.data) return "claimed";
    // Collision: inspect existing row's status.
    const existing = await this.adminFrom(this.table).select("status").eq("event_id", eventId).maybeSingle();
    if (!existing.error && existing.data?.status === "done") return "already_done";
    return "duplicate";
  }
  async markDone(eventId: string): Promise<void> {
    await this.adminFrom(this.table).update({ status: "done", processed_at: new Date().toISOString() }).eq("event_id", eventId);
  }
  async release(eventId: string): Promise<void> {
    await this.adminFrom(this.table).delete().eq("event_id", eventId);
  }
}

let _ledger: WebhookEventLedger = new InMemoryWebhookLedger();

/** Install a ledger (e.g. a durable Supabase-backed one, or a test double). */
export function setWebhookLedger(ledger: WebhookEventLedger): void { _ledger = ledger; }
/** Reset to a fresh in-memory ledger (tests). */
export function resetWebhookLedger(): void { _ledger = new InMemoryWebhookLedger(); }
export function getWebhookLedger(): WebhookEventLedger { return _ledger; }
