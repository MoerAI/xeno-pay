import type { Database } from 'bun:sqlite';
import { Hono } from 'hono';
import type { MandateOffer } from '@agentpay/shared';
import { db } from '../db.ts';
import { requireMandatePayment } from '../middleware/requireMandatePayment.ts';

const PAID_QUOTE_OFFER: MandateOffer = {
  offerId: 'paid-quote-v1',
  amountCents: 2500,
  currency: 'USD',
  merchant: {
    domain: 'agentpay-demo',
    name: 'AgentPay Demo Shop',
    category: 'computer_software_stores',
  },
  resource: '/paid/quote',
  description: 'Premium quote',
};

export function createPaidRouter(database: Database = db): Hono {
  const router = new Hono();

  router.get(
    '/quote',
    requireMandatePayment(PAID_QUOTE_OFFER, database),
    (c) => c.json({ quote: { item: 'premium-data', priceCents: 2500 }, generatedAt: Date.now() }),
  );

  return router;
}

export const paidRouter = createPaidRouter();
