import Stripe from 'stripe';
import { getUncachableStripeClient } from './stripeClient';
import { getStorage } from './storage-provider';
import { getWebhookLedger, setWebhookLedger, resetWebhookLedger, LedgerUnavailableError, type WebhookEventLedger } from './stripe/webhookLedger';
import { getAffiliateService } from './affiliate/affiliateService';

/**
 * Stripe webhook processing (M5 Part 2 + M6 Part 1).
 *
 * Properties:
 *  - SIGNATURE VERIFICATION before any logic (constructEvent). Invalid signatures => non-retryable.
 *  - CLAIM → side effects → COMMIT via a webhook ledger (getWebhookLedger). The claim is the single
 *    choke point against double grants / duplicate affiliate commissions, and survives restarts when a
 *    durable (Supabase) ledger is installed.
 *  - ATOMIC-ish + RETRYABLE: the event is committed (markDone) ONLY after side effects succeed. If a
 *    side effect throws, the claim is RELEASED and a RetryableWebhookError propagates so the HTTP route
 *    returns 5xx and Stripe redelivers.
 *  - PROVIDER-NEUTRAL entitlement writes via getStorage().
 *  - SECURE ENTITLEMENTS: tier/addon come from SERVER-SET signed metadata (checkout derives them from
 *    the purchased priceId) and, for subscription events, from the ACTUAL subscribed price; the user is
 *    associated strictly via customer.metadata.userId (ownership).
 *  - PAYMENT COMPLETION validated before granting (checkout payment_status/status).
 */

/** Thrown when processing failed in a way Stripe should retry (⇒ HTTP 5xx). */
export class RetryableWebhookError extends Error {}

export interface WebhookIdempotencyStore { has(id: string): Promise<boolean> | boolean; add(id: string): Promise<void> | void; }

/** Back-compat shims for existing tests/callers that injected a simple store. */
export function __setWebhookStoreForTests(_store?: WebhookIdempotencyStore) { resetWebhookLedger(); }
export function __setWebhookLedgerForTests(ledger?: WebhookEventLedger) { if (ledger) setWebhookLedger(ledger); else resetWebhookLedger(); }

/** Map a Stripe price id to an entitlement tier using server-controlled env configuration. */
function tierForPriceId(priceId: string | undefined | null): string | null {
  if (!priceId) return null;
  const map: Record<string, string> = {};
  const pro = (process.env.STRIPE_PRICE_ID_PRO || '').trim();
  const deluxe = (process.env.STRIPE_PRICE_ID_DELUXE || '').trim();
  const business = (process.env.STRIPE_PRICE_ID_BUSINESS || '').trim();
  if (pro) map[pro] = 'pro';
  if (deluxe) map[deluxe] = 'deluxe';
  if (business) map[business] = 'business';
  return map[priceId] ?? null;
}

export class WebhookHandlers {
  static async processWebhook(payload: Buffer, signature: string): Promise<void> {
    if (!Buffer.isBuffer(payload)) {
      throw new Error('STRIPE WEBHOOK ERROR: Payload must be a Buffer. Received type: ' + typeof payload +
        '. Ensure the webhook route is registered BEFORE app.use(express.json()).');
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
      throw new Error('Webhook signature verification failed'); // non-retryable (bad signature)
    }
    await WebhookHandlers.handleEvent(event);
  }

  /**
   * Process a VERIFIED event exactly once. Exposed for offline testing with synthetic events.
   * Throws RetryableWebhookError if a side effect fails (caller should return 5xx).
   */
  static async handleEvent(event: Stripe.Event): Promise<void> {
    const ledger = getWebhookLedger();
    let claim;
    try {
      claim = await ledger.claim(event.id, event.type);
    } catch (err: any) {
      // A ledger datastore error is NOT a duplicate — signal retry so Stripe redelivers (M7 #4).
      if (err instanceof LedgerUnavailableError) {
        console.error(`[STRIPE WEBHOOK] Ledger unavailable for ${event.id} (${event.type}); will retry.`);
        throw new RetryableWebhookError('Webhook ledger unavailable');
      }
      throw err;
    }
    if (claim === 'already_done' || claim === 'duplicate') {
      console.log(`[STRIPE WEBHOOK] Event ${event.id} (${event.type}) ${claim} — skipped`);
      return;
    }
    try {
      await WebhookHandlers.applyEvent(event);
      await ledger.markDone(event.id); // commit ONLY after success
    } catch (err: any) {
      await ledger.release(event.id); // allow Stripe to retry
      console.error(`[STRIPE WEBHOOK] Processing failed for ${event.id} (${event.type}); will retry. (${err?.name || 'Error'})`);
      throw new RetryableWebhookError(`Processing failed for ${event.type}`);
    }
  }

  /** The actual side effects. Must throw on failure (so handleEvent releases + signals retry). */
  private static async applyEvent(event: Stripe.Event): Promise<void> {
    const storage = getStorage();

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;

        // (M6 #5 / M7 #5) Validate payment completion EXPLICITLY. A session can be status==='complete'
        // while payment_status is 'unpaid' (e.g. async/invoice payment) — that must NOT grant. Require a
        // true paid state (or a legitimately free session).
        const ps = session.payment_status;
        const paid = ps === 'paid' || ps === 'no_payment_required';
        if (!paid) {
          console.log(`[STRIPE WEBHOOK] checkout.session ${session.id} not paid (payment_status=${ps}, status=${session.status}); no entitlement granted.`);
          return;
        }

        const userId = session.metadata?.userId; // server-set at checkout (ownership)
        const addonType = session.metadata?.addon_type; // server-derived from priceId at checkout (M6 #6)
        const validTiers = ['starter', 'pro', 'deluxe', 'business'];
        const rawTier = (session.metadata?.tier as string) || 'pro';
        const tier = validTiers.includes(rawTier) ? rawTier : 'pro';
        if (userId) {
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
        }

        const affiliateRef = session.metadata?.affiliate_ref;
        if (affiliateRef && addonType !== 'supplemental_statement') {
          const amountPaid = (session.amount_total ?? 0) / 100;
          const email = session.customer_details?.email || session.customer_email || 'referral';
          // Idempotent on the Stripe event id so a retry/redelivery never double-credits (M7 #3).
          const referral = await getAffiliateService().recordConversion(affiliateRef, email, amountPaid, event.id);
          if (referral) console.log(`[AFFILIATE] Conversion for code ${affiliateRef}: $${referral.monthlyEarn.toFixed(2)} commission`);
          else console.log(`[AFFILIATE] Conversion carried unknown code ${affiliateRef} — skipped`);
        }
        break;
      }

      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        // (M6 #4) Derive tier from the ACTUAL subscribed price, not a hardcoded 'pro'. This prevents
        // incorrectly downgrading Deluxe/Business subscribers. Canceled/incomplete => starter.
        const activeStatuses = ['active', 'trialing', 'past_due'];
        const isActive = activeStatuses.includes(subscription.status);
        const priceId = subscription.items?.data?.[0]?.price?.id;
        const mappedTier = tierForPriceId(priceId);
        const tier = event.type === 'customer.subscription.deleted' || !isActive
          ? 'starter'
          : (mappedTier || 'pro');

        const stripe = await getUncachableStripeClient();
        const customer = await stripe.customers.retrieve(customerId);
        // (M6 #9) Ownership: only act on the user named in THIS customer's metadata.
        if (!customer.deleted && customer.metadata?.userId) {
          const userId = customer.metadata.userId;
          // (M7 #6) Verify the association against the user's STORED Stripe customer id. If the user
          // record names a different customer, refuse to act — the metadata association is not trusted
          // on its own. (A user with no stored customer id yet is allowed: first-time association.)
          const user = await storage.getUser(userId);
          if (!user) {
            console.warn(`[STRIPE WEBHOOK] Subscription event for unknown user ${userId}; ignored.`);
            break;
          }
          const storedCustomerId = (user as any).stripe_customer_id ?? (user as any).stripeCustomerId ?? null;
          if (storedCustomerId && storedCustomerId !== customerId) {
            console.warn(`[STRIPE WEBHOOK] Customer/user ownership mismatch for user ${userId} (stored ${storedCustomerId} ≠ event ${customerId}); ignored.`);
            break;
          }
          await storage.updateUser(userId, {
            subscription_tier: tier as any,
            stripe_subscription_id: isActive ? subscription.id : undefined,
          });
          console.log(`[STRIPE WEBHOOK] Subscription ${subscription.status} → tier ${tier} for user ${userId}`);
        }
        break;
      }

      case 'invoice.payment_failed': {
        // (M6 #7) Preserve business rules: recognize and record; do NOT change entitlement here —
        // Stripe drives the eventual state via subscription.updated/.deleted after dunning.
        const invoice = event.data.object as Stripe.Invoice;
        console.log(`[STRIPE WEBHOOK] Payment failed for customer ${invoice.customer} (invoice ${invoice.id}); entitlement unchanged pending Stripe dunning.`);
        break;
      }

      default:
        console.log(`[STRIPE WEBHOOK] Unhandled event type: ${event.type}`);
    }
  }
}
