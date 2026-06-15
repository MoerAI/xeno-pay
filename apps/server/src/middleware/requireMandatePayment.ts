import type { Database } from 'bun:sqlite';
import type { Context, Next } from 'hono';
import type { AgentPayRequest, ErrorBody, MandateOffer } from '@agentpay/shared';
import { decodeAuthorization, encodeChallenge, encodeReceipt } from '@agentpay/shared';
import { db } from '../db.ts';
import { env } from '../env.ts';
import { getIssuer } from '../issuer/index.ts';
import { getMandateAgentId, preflightPaymentPolicy, settlePayment } from '../payments/settlement.ts';

const challengeReason = 'payment required';
const challengeBody: ErrorBody = { error: { code: 'issuer_declined', message: 'Payment required' } };
const replayedBody: ErrorBody = { error: { code: 'mandate_already_spent', message: 'Mandate already spent' } };
const terminalErrorStatuses = new Set([409, 410]);

export function requireMandatePayment(offer: MandateOffer, database: Database = db): (c: Context, next: Next) => Promise<Response | undefined> {
  return async (c, next) => {
    const authorizationHeader = c.req.header('Mandate-Payment-Authorization');
    if (!authorizationHeader) {
      return challengeResponse(c, offer);
    }

    const authorization = decodeAuthorization(authorizationHeader);
    if (!authorization || authorization.offerId !== offer.offerId) {
      return challengeResponse(c, offer);
    }

    const mandateAgentId = getMandateAgentId(database, authorization.mandateId);
    const body: AgentPayRequest = {
      mandateId: authorization.mandateId,
      agentId: mandateAgentId ?? authorization.offerId,
      amountCents: offer.amountCents,
      currency: 'USD',
      merchant: offer.merchant,
      cartHash: authorization.cartHash,
      cartSummary: offer.description,
      capabilityToken: authorization.capabilityToken,
      idempotencyKey: authorization.idempotencyKey,
    };

    const preflight = preflightPaymentPolicy(database, body);
    if (!preflight.allow) {
      return failureResponse(c, offer, preflight.body, preflight.httpStatus);
    }

    await next();

    if (c.res.status >= 400) {
      return undefined;
    }

    const issuer = getIssuer(env.ISSUER_PROVIDER, database, env.STRIPE_SECRET_KEY);
    const result = await settlePayment(database, issuer, body);

    if (result.outcome === 'approved') {
      if (result.replayed) {
        c.res = c.json(replayedBody, 409);
        return undefined;
      }
      c.res.headers.set(
        'Mandate-Payment-Receipt',
        encodeReceipt({
          version: 1,
          status: 'settled',
          receiptHash: result.body.receiptHash,
          mantleTxHash: result.body.mantleTxHash,
          amountCents: offer.amountCents,
        }),
      );
      return undefined;
    }

    c.res = failureResponse(c, offer, result.body, result.httpStatus);
    return undefined;
  };
}

function failureResponse(c: Context, offer: MandateOffer, body: ErrorBody, httpStatus: 401 | 402 | 404 | 409 | 410 | 422): Response {
  if (terminalErrorStatuses.has(httpStatus)) {
    return c.json(body, httpStatus);
  }
  const response = c.json(body, 402);
  response.headers.set('Mandate-Payment-Required', encodePaymentChallenge(offer));
  return response;
}

function challengeResponse(c: Context, offer: MandateOffer): Response {
  c.header('Mandate-Payment-Required', encodePaymentChallenge(offer));
  return c.json(challengeBody, 402);
}

function encodePaymentChallenge(offer: MandateOffer): string {
  return encodeChallenge({ version: 1, resource: offer.resource, accepts: [offer], reason: challengeReason });
}
