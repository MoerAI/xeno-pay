import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { ErrorBody } from '@agentpay/shared';
import { db } from './db.ts';
import { env } from './env.ts';
import { getIssuer } from './issuer/index.ts';
import { logger } from './logger.ts';
import { agentPayRouter, reconcilePendingExecutions } from './routes/agent-pay.ts';
import { mandatesRouter } from './routes/mandates.ts';
import { paidRouter } from './routes/paid.ts';

export const app = new Hono();

app.use('*', cors({ origin: ['http://localhost:3000', 'http://localhost:3001'], exposeHeaders: ['Mandate-Payment-Required', 'Mandate-Payment-Receipt'] }));

app.get('/health', (c) => {
  return c.json({
    ok: true,
    chainId: 5003,
    contract: env.CONTRACT_ADDRESS ?? null,
    issuer: env.ISSUER_PROVIDER,
  });
});

app.route('/mandates', mandatesRouter);
app.route('/agent', agentPayRouter);
app.route('/paid', paidRouter);

app.onError((err, c) => {
  logger.error('Unhandled error', { message: err.message });
  const body: ErrorBody = { error: { code: 'mandate_not_found', message: 'Internal server error' } };
  return c.json(body, 500);
});

app.notFound((c) => {
  const body: ErrorBody = { error: { code: 'mandate_not_found', message: 'Route not found' } };
  return c.json(body, 404);
});

const issuer = getIssuer(env.ISSUER_PROVIDER, db, env.STRIPE_SECRET_KEY);
void issuer;
reconcilePendingExecutions(db);

logger.info('Server starting', { port: env.PORT, issuer: env.ISSUER_PROVIDER });

export default {
  port: env.PORT,
  fetch: app.fetch,
};
