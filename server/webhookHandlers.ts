import Stripe from 'stripe';
import { getUncachableStripeClient } from './stripeClient';
import { getStorage } from './storage-provider';
import * as affiliateStore from './affiliateStore';

/**
 * Stripe webhook processing (M5 Part 2).
 *
 * Security / correctness properties:
 *  - SIGNATURE VERIFICATION: every payload is verified with stripe.webhooks.constructEvent against
 *    STRIPE_WEBHOOK_SECRET before any logic runs. Unsigned/tampered payloads are rejected.
 *  - PROVIDER-NEUTRAL: entitlement writes go through getStorage() (Supabase or InsForge by
 *    BACKEND_PROVIDER), not a hard-coded InsForge client.
 *  - IDEMPOTENT / DUPLICATE-SAFE: each event.id is recorded and re-delivered events are skipped, so a
 *    replay cannot double-grant supplemental statements or double-credit an affiliate.
 *  - SECURE ENTITLEMENTS: the tier granted comes from the signed event metadata (set server-side at
 *    checkout from the purchased priceId), and the user is associated via customer.metadata.userId.
 *
 * NOTE (documented limitation): the default idempotency store is PER-PROCESS and in-memory — a
 * backstop, not a durable ledger. In production, back it with a durable table (set via
 * __setWebhookStoreForTests / a real store) so dedup survives restarts and spans instances.
 */

export interface WebhookIdempotencyStore {
  has(eventId: string): Promise<boolean> | boolean;
  add(eventId: string): Promise<void> | void;
}

class InMemoryIdempotencyStore implements WebhookIdempotencyStore {
  private seen = new Set<string>();
  private order: string[] = [];
  private readonly cap = 5000;
  has(id: string) { return this.seen.has(id); }
  add(id: string) {
    if (this.seen.has(id)) return;
    this.seen.add(id); this.order.push(id);
    if (this.order.length > this.cap) { const old = this.order.shift(); if (old) this.seen.delete(old); }
  }
}

let idempotencyStore: WebhookIdempotencyStore = new InMemoryIdempotencyStore();

/** Test hook: inject an idempotency store (e.g. a durable one) or reset the in-memory default. */
export function __setWebhookStoreForTests(store?: WebhookIdempotencyStore) {
  idempotencyStore = store ?? new InMemoryIdempotencyStore();
}

export class WebhookHandlers {
  /** Verify the signature, then process the event exactly once. */
  static async processWebhook(payload: Buffer, signature: string): Promise<void> {
    if (!Buffer.isBuffer(payload)) {
      throw new Error(
        'STRIPE WEBHOOK ERROR: Payload must be a Buffer. Received type: ' + typeof payload + '. ' +
        'Ensure the webhook route is registered BEFORE app.use(express.json()).'
      );
    }
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.warn('[STRIPE WEBHOOK] STRIPE_WEBHOOK_SECRET not set; webhook events will not be processed.');
      throw new Error('Webhook secret not configured');
    }

    let event: Stripe.Event;
    try {
      const stripe = await getUncachableStripeClient();
      event = stripe.webhooks.constructEvent(payload, signature, webhookSecret);
    } catch (err: any) {
      console.error('[STRIPE WEBHOOK] Signature verification failed:', err.message);
      throw new Error('Webhook signature verification failed');
    }

    await WebhookHandlers.handleEvent(event);
  }

  /**
   * Process a VERIFIED Stripe event, exactly once. Exposed for offline testing with synthetic
   * events (no signature / network). Duplicate-safe via the idempotency store.
   */
  static async handleEvent(event: Stripe.Event): Promise<void> {
    if (await idempotencyStore.has(event.id)) {
      console.log(`[STRIPE WEBHOOK] Duplicate event ${event.id} (${event.type}) — skipped`);
      return;
    }
    // Mark processed BEFORE side effects so a concurrent re-delivery cannot double-apply.
    await idempotencyStore.add(event.id);

    const storage = getStorage();

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const userId = session.metadata?.userId;
        const rawTier = (session.metadata?.tier as string) || 'pro';
        const addonType = session.metadata?.addon_type;
        const validTiers = ['starter', 'pro', 'deluxe', 'business'];
        const tier = validTiers.includes(rawTier) ? rawTier : 'pro';
        if (userId) {
          try {
            if (addonType === 'supplemental_statement') {
              await storage.incrementSupplementalAllowed(userId, 1, undefined);
              console.log(`[STRIPE WEBHOOK] Granted 1 extra supplemental statement to user ${userId}`);
            } else {
              await storage.updateUser(userId, {
                subscription_tier: tier as any,
                stripe_subscription_id: (session.subscription as string) || undefined,
              });
              console.log(`[STRIPE WEBHOOK] Updated user ${userId} to tier ${tier}`);
              if (tier === 'pro' || tier === 'deluxe' || tier === 'business') {
                const status = await storage.getSupplementalStatus(userId, undefined);
                if (status.allowed === 0) {
                  await storage.incrementSupplementalAllowed(userId, 2, undefined);
                  console.log(`[STRIPE WEBHOOK] Granted 2 supplemental statements to new ${tier} user ${userId}`);
                }
              }
            }
          } catch (e: any) {
            console.error('[STRIPE WEBHOOK] Failed to update user:', e.message);
          }
        }

        const affiliateRef = session.metadata?.affiliate_ref;
        if (affiliateRef && addonType !== 'supplemental_statement') {
          try {
            const amountPaid = (session.amount_total ?? 0) / 100;
            const email = session.customer_details?.email || session.customer_email || 'referral';
            const referral = affiliateStore.recordConversion(affiliateRef, email, amountPaid);
            if (referral) console.log(`[AFFILIATE] Conversion for code ${affiliateRef}: $${referral.monthlyEarn.toFixed(2)} commission`);
            else console.log(`[AFFILIATE] Conversion carried unknown code ${affiliateRef} — skipped`);
          } catch (e: any) {
            console.error('[AFFILIATE] Failed to record conversion:', e.message);
          }
        }
        break;
      }
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;
        const tier = subscription.status === 'active' ? 'pro' : 'starter';
        try {
          const stripe = await getUncachableStripeClient();
          const customer = await stripe.customers.retrieve(customerId);
          if (!customer.deleted && customer.metadata?.userId) {
            await storage.updateUser(customer.metadata.userId, {
              subscription_tier: tier as any,
              stripe_subscription_id: subscription.status === 'active' ? subscription.id : undefined,
            });
            console.log(`[STRIPE WEBHOOK] Updated subscription for user ${customer.metadata.userId}`);
          }
        } catch (e: any) {
          console.error('[STRIPE WEBHOOK] Subscription update failed:', e.message);
        }
        break;
      }
      case 'invoice.payment_failed': {
        // Failed-payment handling: recognize and record the event deterministically. We intentionally
        // do NOT alter the user's entitlement here (that would change existing commercial rules);
        // Stripe drives the eventual subscription state change via customer.subscription.updated/
        // .deleted once its dunning/retry process concludes. This branch exists so a failed payment is
        // handled (not an "unhandled event") and is the single, documented place to add a grace-period
        // policy if the business later authorizes one.
        const invoice = event.data.object as Stripe.Invoice;
        console.log(`[STRIPE WEBHOOK] Payment failed for customer ${invoice.customer} (invoice ${invoice.id}); entitlement unchanged pending Stripe dunning.`);
        break;
      }
      default:
        console.log(`[STRIPE WEBHOOK] Unhandled event type: ${event.type}`);
    }
  }
}
