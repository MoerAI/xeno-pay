import type { Database } from 'bun:sqlite';
import { Hono } from 'hono';
import { type AgentPayRequest, type ErrorBody, type ErrorCode } from '@agentpay/shared';
import { db } from '../db.ts';
import { env } from '../env.ts';
import { getIssuer } from '../issuer/index.ts';
import type { IssuerAdapter } from '../issuer/types.ts';
import { logger } from '../logger.ts';
import { settlePayment } from '../payments/settlement.ts';

export const agentPayRouter = createAgentPayRouter(db);

export function createAgentPayRouter(database: Database, issuer: IssuerAdapter = getIssuer(env.ISSUER_PROVIDER, database, env.STRIPE_SECRET_KEY)): Hono {
  const router = new Hono();

  router.post('/pay', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<AgentPayRequest> | null;
    if (!isAgentPayRequest(body)) {
      return c.json(errorBody('policy_hash_mismatch', 'Invalid agent pay request'), 422);
    }

    const result = await settlePayment(database, issuer, body);
    return c.json(result.body, result.httpStatus);
  });

  return router;
}

export function reconcilePendingExecutions(database: Database): void {
  const result = database.query("UPDATE payment_executions SET status = 'needs_review' WHERE status = 'pending' AND created_at < unixepoch() - 300").run();
  if (result.changes > 0) {
    logger.warn('Payment executions need review after startup reconciliation', { count: result.changes });
  }
}

function isAgentPayRequest(body: Partial<AgentPayRequest> | null): body is AgentPayRequest {
  const mandateId = body?.mandateId;
  const amountCents = body?.amountCents;
  return Boolean(
    body &&
      typeof mandateId === 'number' &&
      Number.isInteger(mandateId) &&
      mandateId > 0 &&
      typeof body.agentId === 'string' &&
      body.agentId.length > 0 &&
      typeof amountCents === 'number' &&
      Number.isInteger(amountCents) &&
      amountCents > 0 &&
      body.currency === 'USD' &&
      body.merchant &&
      typeof body.merchant.domain === 'string' &&
      body.merchant.domain.length > 0 &&
      typeof body.merchant.name === 'string' &&
      typeof body.merchant.category === 'string' &&
      typeof body.cartHash === 'string' &&
      /^0x[0-9a-fA-F]{64}$/.test(body.cartHash) &&
      typeof body.capabilityToken === 'string' &&
      body.capabilityToken.length > 0 &&
      typeof body.idempotencyKey === 'string' &&
      body.idempotencyKey.length > 0,
  );
}

function errorBody(code: ErrorCode, message: string): ErrorBody {
  return { error: { code, message } };
}
