/**
 * Stripe webhook event ledger (M6 Part 1 + M7 Part 1 corrections).
 *
 * CLAIM → side effects → COMMIT, with durable recovery of interrupted events:
 *   - claim(id): "claimed" (process now), "duplicate" (another attempt is in-flight / already recorded),
 *     or "already_done" (committed; never reprocess). Throws LedgerUnavailableError on an actual
 *     datastore error so a DB failure is NEVER mistaken for a duplicate (M7 #4).
 *   - markDone(id): commit — never processed again. Verifies the write (M7 #4).
 *   - release(id): side effects FAILED — release so Stripe's redelivery can retry. Verifies the write.
 *
 * Interruption (crash AFTER a grant but BEFORE markDone) is handled by a LEASE: a 'processing' row
 * older than LEASE_MS is considered abandoned and may be re-claimed, so the event is retried rather
 * than stranded (M7 #3). Because entitlement/commission side effects are idempotent, a retry of a
 * partially-applied event is safe.
 *
 * Implementations: InMemoryWebhookLedger (single-process default for the InsForge/file backend) and
 * SupabaseWebhookLedger (durable, multi-instance). In the Supabase backend the active ledger is ALWAYS
 * durable and MUST NOT silently fall back to memory (M7 "cannot silently fall back to memory").
 */
import { isSupabaseBackend } from "../supabase/env";

export type ClaimResult = "claimed" | "duplicate" | "already_done";

/** Thrown when the ledger datastore is unreachable/errored — callers treat this as a retryable failure. */
export class LedgerUnavailableError extends Error {}

export interface WebhookEventLedger {
  claim(eventId: string, eventType: string): Promise<ClaimResult> | ClaimResult;
  markDone(eventId: string): Promise<void> | void;
  release(eventId: string): Promise<void> | void;
}

/** Lease after which an in-flight ('processing') claim is treated as abandoned and re-claimable. */
export const LEASE_MS = 15 * 60 * 1000;

export class InMemoryWebhookLedger implements WebhookEventLedger {
  private done = new Set<string>();
  private inFlight = new Map<string, number>(); // eventId -> claimedAt(ms)
  private order: string[] = [];
  private readonly cap = 10000;

  claim(eventId: string, _eventType?: string): ClaimResult {
    if (this.done.has(eventId)) return "already_done";
    const since = this.inFlight.get(eventId);
    if (since !== undefined && Date.now() - since < LEASE_MS) return "duplicate";
    // fresh claim, or re-claim of an abandoned lease
    this.inFlight.set(eventId, Date.now());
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
 * DURABLE, multi-instance ledger. A claim is an atomic INSERT of (event_id, status='processing',
 * claimed_at). The PRIMARY KEY makes concurrent/duplicate claims collide; we then inspect the existing
 * row: 'done' → already_done; 'processing' within the lease → duplicate; 'processing' past the lease →
 * re-claim via a guarded UPDATE (so a crashed attempt is retried). Any datastore error throws
 * LedgerUnavailableError — it is never reported as "duplicate". Uses the service-role admin client.
 */
export class SupabaseWebhookLedger implements WebhookEventLedger {
  constructor(private adminFrom: (table: string) => any) {}
  private readonly table = "stripe_webhook_events";

  async claim(eventId: string, eventType: string): Promise<ClaimResult> {
    const now = new Date().toISOString();
    const ins = await this.adminFrom(this.table)
      .insert({ event_id: eventId, event_type: eventType, status: "processing", claimed_at: now })
      .select("event_id")
      .maybeSingle();
    if (!ins.error && ins.data) return "claimed";
    if (!ins.error && !ins.data) {
      // Insert reported neither error nor row — treat as indeterminate, not success.
      throw new LedgerUnavailableError("webhook ledger insert returned no row");
    }
    // There was an insert error. Determine whether it is a PK collision (expected) or a real fault.
    const existing = await this.adminFrom(this.table)
      .select("status, claimed_at")
      .eq("event_id", eventId)
      .maybeSingle();
    if (existing.error) {
      // Could not read the row back → the insert error was NOT a provable collision → retryable.
      throw new LedgerUnavailableError("webhook ledger read-back failed after insert error");
    }
    if (!existing.data) {
      // Insert failed yet no row exists → not a collision (e.g. constraint/permission/connection fault).
      throw new LedgerUnavailableError("webhook ledger insert failed without a conflicting row");
    }
    if (existing.data.status === "done") return "already_done";
    // status === 'processing': re-claim only if the lease has expired (abandoned attempt).
    const claimedAt = Date.parse(existing.data.claimed_at ?? "") || 0;
    if (Date.now() - claimedAt >= LEASE_MS) {
      const upd = await this.adminFrom(this.table)
        .update({ claimed_at: now })
        .eq("event_id", eventId)
        .eq("status", "processing")
        .select("event_id")
        .maybeSingle();
      if (upd.error) throw new LedgerUnavailableError("webhook ledger re-claim update failed");
      if (upd.data) return "claimed"; // recovered an abandoned event
    }
    return "duplicate";
  }

  async markDone(eventId: string): Promise<void> {
    const res = await this.adminFrom(this.table)
      .update({ status: "done", processed_at: new Date().toISOString() })
      .eq("event_id", eventId)
      .select("event_id")
      .maybeSingle();
    if (res.error) throw new LedgerUnavailableError("webhook ledger markDone failed");
    if (!res.data) throw new LedgerUnavailableError("webhook ledger markDone matched no row");
  }

  async release(eventId: string): Promise<void> {
    // Only release a still-'processing' claim; never delete a committed ('done') row.
    const res = await this.adminFrom(this.table)
      .delete()
      .eq("event_id", eventId)
      .eq("status", "processing")
      .select("event_id");
    if (res.error) throw new LedgerUnavailableError("webhook ledger release failed");
  }
}

let _ledger: WebhookEventLedger | null = null; // explicit override (tests / custom durable install)

/** Install a ledger (durable Supabase-backed one, or a test double). */
export function setWebhookLedger(ledger: WebhookEventLedger): void { _ledger = ledger; }
/** Reset to default selection (tests). */
export function resetWebhookLedger(): void { _ledger = null; }

/**
 * Active ledger. If one was installed explicitly, use it. Otherwise select by backend:
 *   - Supabase backend  → DURABLE ledger built from the service-role client. If that client cannot be
 *     constructed, THROW — never fall back to memory in the durable production configuration (M7).
 *   - InsForge/file backend → in-memory (single-instance; durable store not required/available).
 */
export function getWebhookLedger(): WebhookEventLedger {
  if (_ledger) return _ledger;
  if (isSupabaseBackend()) {
    // Lazy import to avoid loading the Supabase client in the default (InsForge) runtime.
    const { adminClient } = require("../supabase/client");
    const client = adminClient();
    if (!client || typeof client.from !== "function") {
      throw new LedgerUnavailableError(
        "Supabase backend requires a durable webhook ledger but the service-role client is unavailable; refusing to fall back to in-memory.",
      );
    }
    _ledger = new SupabaseWebhookLedger((t: string) => client.from(t));
    return _ledger;
  }
  _ledger = new InMemoryWebhookLedger();
  return _ledger;
}
