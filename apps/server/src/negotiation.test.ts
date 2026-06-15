import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { Hono } from 'hono';
import { decodeChallenge, decodeReceipt, encodeAuthorization, type ErrorBody, type PaymentAuthorization } from '@agentpay/shared';
import { createAgentPayRouter } from './routes/agent-pay.ts';
import { createMandatesRouter } from './routes/mandates.ts';
import { createPaidRouter } from './routes/paid.ts';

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

CREATE UNIQUE INDEX IF NOT EXISTS payment_executions_one_active_per_mandate
ON payment_executions(mandate_id) WHERE status IN ('pending','approved');
`;

const userAddress = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const agentAddress = '0x0000000000000000000000000000000000000001';
const paidOfferId = 'paid-quote-v1';
const paidMerchant = { domain: 'agentpay-demo', name: 'AgentPay Demo Shop', category: 'computer_software_stores' };

interface CreatedMandate {
  mandateId: number;
  capabilityToken: string;
}

interface PaidQuoteBody {
  quote: { item: string; priceCents: number };
  generatedAt: number;
}

describe('GET /paid/quote negotiation', () => {
  let database: Database;
  let app: Hono;

  beforeEach(() => {
    database = new Database(':memory:');
    executeSchema(appSchema);
    executeSchema(readFileSync(new URL('./issuer/schema.sql', import.meta.url), 'utf-8'));

    app = new Hono();
    app.route('/mandates', createMandatesRouter(database));
    app.route('/agent', createAgentPayRouter(database));
    app.route('/paid', createPaidRouter(database));
  });

  afterEach(() => {
    database.close();
  });

  test('GET /paid/quote without auth returns 402 with a decodable challenge', async () => {
    const response = await app.request('/paid/quote');

    expect(response.status).toBe(402);
    const challengeHeader = response.headers.get('Mandate-Payment-Required');
    expect(challengeHeader).toBeTruthy();
    const challenge = decodeChallenge(challengeHeader!);
    expect(challenge).not.toBeNull();
    expect(challenge!.accepts[0]?.amountCents).toBe(2500);
  });

  test('GET /paid/quote with valid authorization returns 200 with a receipt', async () => {
    const mandate = await createActiveMandate();

    const response = await getPaidQuote(buildAuthorization(mandate, { idempotencyKey: 'idem-paid-quote' }));
    const body = (await response.json()) as PaidQuoteBody;
    const receipt = decodeReceipt(requiredHeader(response, 'Mandate-Payment-Receipt'));

    expect(response.status).toBe(200);
    expect(receipt?.status).toBe('settled');
    expect(body.quote.priceCents).toBe(2500);
  });

  test('GET /paid/quote blocks spent mandate reuse with mandate_already_spent', async () => {
    const mandate = await createActiveMandate();
    const approvedResponse = await getPaidQuote(buildAuthorization(mandate, { idempotencyKey: 'idem-paid-approved' }));
    expect(approvedResponse.status).toBe(200);

    const reuseResponse = await getPaidQuote(buildAuthorization(mandate, { idempotencyKey: 'idem-paid-reuse' }));
    const body = (await reuseResponse.json()) as ErrorBody;

    expect(reuseResponse.status).toBe(409);
    expect(body.error.code).toBe('mandate_already_spent');
  });

  test('GET /paid/quote blocks replay of the same authorization header', async () => {
    const mandate = await createActiveMandate();
    const authorization = buildAuthorization(mandate, { idempotencyKey: 'idem-paid-replay' });

    const firstResponse = await getPaidQuote(authorization);
    expect(firstResponse.status).toBe(200);

    // Security: replaying the same idempotencyKey must not re-serve the paid resource.
    const replayResponse = await getPaidQuote(authorization);
    const body = (await replayResponse.json()) as ErrorBody;

    expect(replayResponse.status).toBe(409);
    expect(body.error.code).toBe('mandate_already_spent');
    expect(replayResponse.headers.get('Mandate-Payment-Receipt')).toBeNull();
  });

  test('GET /paid/quote rejects an invalid capability token even though agent id is derived from the mandate', async () => {
    const mandate = await createActiveMandate();
    const response = await getPaidQuote(buildAuthorization(mandate, { capabilityToken: `${'ab'.repeat(32)}`, idempotencyKey: 'idem-bad-token' }));
    const body = (await response.json()) as ErrorBody;

    expect(response.status).toBe(402);
    expect(body.error.code).toBe('invalid_capability_token');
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
        merchantAllowlist: [paidMerchant.domain],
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
      offerId: paidOfferId,
      mandateId: mandate.mandateId,
      capabilityToken: mandate.capabilityToken,
      amountCents: 2500,
      merchant: paidMerchant,
      cartHash: `0x${'22'.repeat(32)}`,
      idempotencyKey: crypto.randomUUID(),
      ...overrides,
    };
  }

  async function getPaidQuote(authorization: PaymentAuthorization): Promise<Response> {
    return app.request('/paid/quote', { headers: { 'Mandate-Payment-Authorization': encodeAuthorization(authorization) } });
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
