import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { Hono } from 'hono';
import { decodeChallenge, decodeReceipt, encodeAuthorization, type ErrorBody, type MandateOffer, type PaymentAuthorization } from '@agentpay/shared';
import { createMandatesRouter } from '../routes/mandates.ts';
import { requireMandatePayment } from './requireMandatePayment.ts';

const appSchema = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet_address TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  brand TEXT,
  last4 TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS mandates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_id INTEGER NOT NULL DEFAULT 5003,
  contract_address TEXT,
  onchain_mandate_id INTEGER,
  user_address TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  policy_hash TEXT NOT NULL,
  payment_ref_hash TEXT NOT NULL,
  max_amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  merchant_allowlist_json TEXT NOT NULL DEFAULT '[]',
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  capability_token_hash TEXT,
  created_tx_hash TEXT,
  spent_tx_hash TEXT,
  nonce TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS payment_executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mandate_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  provider_auth_id TEXT,
  provider_card_id TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  merchant_domain TEXT,
  cart_hash TEXT,
  receipt_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error_code TEXT,
  onchain_tx_hash TEXT,
  idempotency_key TEXT UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (mandate_id) REFERENCES mandates(id)
);
`;

const userAddress = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const agentAddress = '0x0000000000000000000000000000000000000001';
const merchant = { domain: 'agentpay-demo', name: 'AgentPay Demo', category: 'digital_goods' };
const offer: MandateOffer = {
  offerId: 'mpn-offer-1',
  amountCents: 2500,
  currency: 'USD',
  merchant,
  description: 'MPN protected resource',
  resource: '/test',
};

interface CreatedMandate {
  mandateId: number;
  capabilityToken: string;
}

describe('requireMandatePayment', () => {
  let database: Database;
  let app: Hono;

  beforeEach(() => {
    database = new Database(':memory:');
    executeSchema(appSchema);
    executeSchema(readFileSync(new URL('../issuer/schema.sql', import.meta.url), 'utf-8'));

    app = new Hono();
    app.route('/mandates', createMandatesRouter(database));
    app.get('/test', requireMandatePayment(offer, database), (c) => c.json({ ok: true }));
  });

  afterEach(() => {
    database.close();
  });

  it('issues a payment challenge when authorization is missing', async () => {
    const response = await app.request('/test');
    const body = (await response.json()) as ErrorBody;
    const challenge = decodeChallenge(requiredHeader(response, 'Mandate-Payment-Required'));

    expect(response.status).toBe(402);
    expect(body.error.code).toBe('issuer_declined');
    expect(body.error.message).toBe('Payment required');
    expect(challenge?.version).toBe(1);
    expect(challenge?.resource).toBe(offer.resource);
    expect(challenge?.reason).toBe('payment required');
    expect(challenge?.accepts[0]?.amountCents).toBe(2500);
  });

  it('settles a valid authorization and attaches a receipt header', async () => {
    const mandate = await createActiveMandate();

    const response = await getProtectedResource(buildAuthorization(mandate, { amountCents: 1_000_000, idempotencyKey: 'idem-approved' }));
    const body = (await response.json()) as { ok: boolean };
    const receipt = decodeReceipt(requiredHeader(response, 'Mandate-Payment-Receipt'));

    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true });
    expect(receipt?.status).toBe('settled');
    expect(receipt?.amountCents).toBe(2500);
    expect(receipt?.receiptHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('returns a terminal conflict for a spent mandate reuse attempt', async () => {
    const mandate = await createActiveMandate();
    const approvedResponse = await getProtectedResource(buildAuthorization(mandate, { idempotencyKey: 'idem-approved' }));
    expect(approvedResponse.status).toBe(200);

    const reuseResponse = await getProtectedResource(buildAuthorization(mandate, { idempotencyKey: 'idem-reuse' }));
    const body = (await reuseResponse.json()) as ErrorBody;

    expect(reuseResponse.status).toBe(409);
    expect(body.error.code).toBe('mandate_already_spent');
    expect(reuseResponse.headers.get('Mandate-Payment-Required')).toBeNull();
  });

  it('returns a fresh challenge for malformed authorization', async () => {
    const response = await app.request('/test', { headers: { 'Mandate-Payment-Authorization': 'not-base64-@@@' } });
    const body = (await response.json()) as ErrorBody;
    const challenge = decodeChallenge(requiredHeader(response, 'Mandate-Payment-Required'));

    expect(response.status).toBe(402);
    expect(body.error.code).toBe('issuer_declined');
    expect(challenge?.accepts[0]?.offerId).toBe(offer.offerId);
  });

  it('does not spend the mandate or attach a receipt when the protected handler fails', async () => {
    app.get('/test-handler-error', requireMandatePayment(offer, database), (c) => c.json({ error: 'boom' }, 500));
    const mandate = await createActiveMandate();

    const response = await app.request('/test-handler-error', {
      headers: { 'Mandate-Payment-Authorization': encodeAuthorization(buildAuthorization(mandate, { idempotencyKey: 'idem-handler-error' })) },
    });

    expect(response.status).toBe(500);
    expect(response.headers.get('Mandate-Payment-Receipt')).toBeNull();

    const row = database.query<{ status: string }, [number]>('SELECT status FROM mandates WHERE id = ?').get(mandate.mandateId);
    expect(row?.status).toBe('active');
  });

  it('does not run the protected handler when the capability token is invalid', async () => {
    let handlerRan = false;
    app.get('/test-guarded', requireMandatePayment(offer, database), (c) => {
      handlerRan = true;
      return c.json({ ok: true });
    });
    const mandate = await createActiveMandate();

    const response = await app.request('/test-guarded', {
      headers: { 'Mandate-Payment-Authorization': encodeAuthorization(buildAuthorization(mandate, { capabilityToken: `${'ab'.repeat(32)}`, idempotencyKey: 'idem-bad-token' })) },
    });

    expect(handlerRan).toBe(false);
    expect(response.status).toBe(402);
  });

  it('does not deliver the protected body when settlement fails after the handler succeeds', async () => {
    app.get('/test-late-decline', requireMandatePayment(offer, database), (c) => c.json({ secret: 'protected-data' }));
    const mandate = await createActiveMandate();
    database.query('DELETE FROM payment_methods').run();

    const response = await app.request('/test-late-decline', {
      headers: { 'Mandate-Payment-Authorization': encodeAuthorization(buildAuthorization(mandate, { idempotencyKey: 'idem-late-decline' })) },
    });
    const text = await response.text();

    expect(response.status).toBe(402);
    expect(text).not.toContain('protected-data');
  });

  async function createActiveMandate(): Promise<CreatedMandate> {
    const createResponse = await app.request('/mandates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userAddress,
        agentId: agentAddress,
        maxAmountCents: 5000,
        currency: 'USD',
        merchantAllowlist: [offer.merchant.domain],
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        paymentMethodRef: 'pm_mock_4242',
      }),
    });
    expect(createResponse.status).toBe(200);

    const created = (await createResponse.json()) as { mandateDraftId: number; capabilityToken: string };
    const confirmResponse = await app.request(`/mandates/${created.mandateDraftId}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ txHash: `0x${'aa'.repeat(32)}`, onchainMandateId: created.mandateDraftId }),
    });
    expect(confirmResponse.status).toBe(200);

    return { mandateId: created.mandateDraftId, capabilityToken: created.capabilityToken };
  }

  function buildAuthorization(mandate: CreatedMandate, overrides: Partial<PaymentAuthorization> = {}): PaymentAuthorization {
    return {
      version: 1,
      offerId: offer.offerId,
      mandateId: mandate.mandateId,
      capabilityToken: mandate.capabilityToken,
      amountCents: offer.amountCents,
      merchant: offer.merchant,
      cartHash: `0x${'11'.repeat(32)}`,
      idempotencyKey: crypto.randomUUID(),
      ...overrides,
    };
  }

  async function getProtectedResource(authorization: PaymentAuthorization): Promise<Response> {
    return app.request('/test', { headers: { 'Mandate-Payment-Authorization': encodeAuthorization(authorization) } });
  }

  function requiredHeader(response: Response, name: string): string {
    const value = response.headers.get(name);
    expect(value).toBeTruthy();
    return value ?? '';
  }

  function executeSchema(schema: string): void {
    for (const statement of schema.split(';').map((value) => value.trim()).filter(Boolean)) {
      database.query(statement).run();
    }
  }
});
