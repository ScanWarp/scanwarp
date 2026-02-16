/**
 * Stripe billing routes.
 * Handles checkout sessions, customer portal, and subscription webhooks.
 * Only active when STRIPE_SECRET_KEY is set.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import Stripe from 'stripe';
import type { Database, PlanType } from '../db/index.js';
import { requireAuth, isCloudMode } from '../auth/middleware.js';

let stripe: Stripe | null = null;

function getStripe(): Stripe | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  if (!stripe) {
    stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripe;
}

export function registerBillingRoutes(fastify: FastifyInstance, db: Database) {
  const s = getStripe();
  if (!s || !isCloudMode()) {
    console.log('Billing routes disabled (missing STRIPE_SECRET_KEY or self-hosted mode)');
    return;
  }

  // POST /billing/checkout — create a Stripe Checkout session
  fastify.post<{
    Body: { plan: 'pro' | 'team'; success_url: string; cancel_url: string };
  }>('/billing/checkout', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.user || !request.organization) {
      return reply.code(401).send({ error: 'Not authenticated' });
    }

    const { plan, success_url, cancel_url } = request.body;

    const priceId = plan === 'pro'
      ? process.env.STRIPE_PRO_PRICE_ID
      : process.env.STRIPE_TEAM_PRICE_ID;

    if (!priceId) {
      return reply.code(500).send({ error: `No price configured for ${plan} plan` });
    }

    // Get or create Stripe customer
    let customerId = request.organization.stripe_customer_id;
    if (!customerId) {
      const customer = await s.customers.create({
        email: request.user.email,
        metadata: {
          organization_id: request.organization.id,
          user_id: request.user.id,
        },
      });
      customerId = customer.id;
      await db.updateOrganizationStripe(request.organization.id, customerId, null);
    }

    const session = await s.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url,
      cancel_url,
      metadata: {
        organization_id: request.organization.id,
        plan,
      },
    });

    return { url: session.url };
  });

  // POST /billing/portal — create a Stripe Customer Portal session
  fastify.post<{
    Body: { return_url: string };
  }>('/billing/portal', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.organization?.stripe_customer_id) {
      return reply.code(400).send({ error: 'No billing account found' });
    }

    const session = await s.billingPortal.sessions.create({
      customer: request.organization.stripe_customer_id,
      return_url: request.body.return_url,
    });

    return { url: session.url };
  });

  // POST /ingest/stripe-billing — Stripe webhook for subscription events
  fastify.post('/ingest/stripe-billing', async (request: FastifyRequest, reply) => {
    const sig = request.headers['stripe-signature'];
    const webhookSecret = process.env.STRIPE_BILLING_WEBHOOK_SECRET;

    if (!sig || !webhookSecret) {
      return reply.code(400).send({ error: 'Missing signature or webhook secret' });
    }

    let event: Stripe.Event;
    try {
      const rawBody = (request as FastifyRequest & { rawBody?: Buffer }).rawBody;
      if (!rawBody) {
        return reply.code(400).send({ error: 'Missing raw body' });
      }
      event = s.webhooks.constructEvent(rawBody, sig as string, webhookSecret);
    } catch (err) {
      return reply.code(400).send({ error: 'Invalid webhook signature' });
    }

    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = typeof subscription.customer === 'string'
          ? subscription.customer
          : subscription.customer.id;

        const org = await db.getOrganizationByStripeCustomerId(customerId);
        if (!org) break;

        // Determine plan from price
        const priceId = subscription.items.data[0]?.price?.id;
        let plan: PlanType = 'free';
        if (priceId === process.env.STRIPE_PRO_PRICE_ID) plan = 'pro';
        else if (priceId === process.env.STRIPE_TEAM_PRICE_ID) plan = 'team';

        if (subscription.status === 'active' || subscription.status === 'trialing') {
          await db.updateOrganizationPlan(org.id, plan);
          await db.updateOrganizationStripe(org.id, customerId, subscription.id);
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = typeof subscription.customer === 'string'
          ? subscription.customer
          : subscription.customer.id;

        const org = await db.getOrganizationByStripeCustomerId(customerId);
        if (!org) break;

        // Downgrade to free
        await db.updateOrganizationPlan(org.id, 'free');
        await db.updateOrganizationStripe(org.id, customerId, null);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = typeof invoice.customer === 'string'
          ? invoice.customer
          : invoice.customer?.id;

        if (customerId) {
          // Could send notification here — for now just log
          console.warn(`Payment failed for customer ${customerId}`);
        }
        break;
      }
    }

    return { received: true };
  });

  // GET /billing/status — get current billing status
  fastify.get('/billing/status', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.organization) {
      return reply.code(400).send({ error: 'No organization found' });
    }

    return {
      plan: request.organization.plan,
      stripe_customer_id: request.organization.stripe_customer_id,
      stripe_subscription_id: request.organization.stripe_subscription_id,
      limits: {
        max_projects: request.organization.max_projects,
        max_events_per_day: request.organization.max_events_per_day,
        retention_days: request.organization.retention_days,
        max_seats: request.organization.max_seats,
      },
    };
  });
}
