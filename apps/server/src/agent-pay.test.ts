import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { Hono } from 'hono';
import type { AgentPayRequest, AgentPayResponse, ErrorBody } from '@agentpay/shared';
import { createAgentPayRouter } from './routes/agent-pay.ts';
import { createMandatesRouter } from './routes/mandates.ts';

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
const agentId = 'agent-demo-1';
const merchant = { domain: 'shop.example.com', name: 'Shop', category: 'retail' };
const zeroHash = `0x${'00'.repeat(32)}` as `0x${string}`;

interface CreatedMandate {
  mandateId: number;
  capabilityToken: string;
}

interface MandateStatusRow {
  status: string;
}

interface CountRow {
  count: number;
}

describe('POST /agent/pay', () => {
  let database: Database;
  let app: Hono;

  beforeEach(() => {
    database = new Database(':memory:');
    executeSchema(appSchema);
    executeSchema(readFileSync(new URL('./issuer/schema.sql', import.meta.url), 'utf-8'));

    app = new Hono();
    app.route('/mandates', createMandatesRouter(database));
    app.route('/agent', createAgentPayRouter(database));
  });

  afterEach(() => {
    database.close();
  });

  it('approves a valid mandate and returns a masked virtual card receipt', async () => {
    const mandate = await createActiveMandate();

    const response = await postPay(buildPayRequest(mandate));
    const body = (await response.json()) as AgentPayResponse;

    expect(response.status).toBe(200);
    expect(body.status).toBe('approved');
    expect(body.receiptHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(body.mantleTxHash).toBe(zeroHash);
    expect(body.maskedPayment).toMatch(/^virtual_card_\*\*\*\*\d{4}$/);
    expect(getMandateStatus(mandate.mandateId)).toBe('spent');
    expect(countRows('issuer_cards')).toBe(1);
  });

  it('returns the stored approved result for a repeated idempotency key', async () => {
    const mandate = await createActiveMandate();
    const payRequest = buildPayRequest(mandate, { idempotencyKey: 'idem-repeat' });

    const firstResponse = await postPay(payRequest);
    const secondResponse = await postPay(payRequest);
    const firstBody = (await firstResponse.json()) as AgentPayResponse;
    const secondBody = (await secondResponse.json()) as AgentPayResponse;

    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
    expect(secondBody).toEqual(firstBody);
    expect(countRows('issuer_cards')).toBe(1);
    expect(countRows('payment_executions')).toBe(1);
  });

  it('blocks a repeated idempotency key while the first execution is pending', async () => {
    const mandate = await createActiveMandate();
    database
      .query("INSERT INTO payment_executions (mandate_id, provider, amount_cents, currency, merchant_domain, cart_hash, status, idempotency_key) VALUES (?, 'mock', ?, 'USD', ?, ?, 'pending', ?)")
      .run(mandate.mandateId, 4200, merchant.domain, `0x${'11'.repeat(32)}`, 'idem-pending');

    const response = await postPay(buildPayRequest(mandate, { idempotencyKey: 'idem-pending' }));
    const body = (await response.json()) as ErrorBody;

    expect(response.status).toBe(409);
    expect(body.error.code).toBe('mandate_already_spent');
    expect(countRows('issuer_cards')).toBe(0);
  });

  it('rejects over-amount payments without spending the mandate', async () => {
    const mandate = await createActiveMandate({ maxAmountCents: 5000 });

    const response = await postPay(buildPayRequest(mandate, { amountCents: 7500 }));
    const body = (await response.json()) as ErrorBody;

    expect(response.status).toBe(422);
    expect(body.error.code).toBe('amount_exceeds_mandate');
    expect(getMandateStatus(mandate.mandateId)).toBe('active');
    expect(countRows('issuer_cards')).toBe(0);
  });

  it('records a rejected execution row for a policy failure so the trace shows it', async () => {
    const mandate = await createActiveMandate({ maxAmountCents: 5000 });

    const response = await postPay(buildPayRequest(mandate, { amountCents: 7500, idempotencyKey: 'idem-overlimit' }));
    expect(response.status).toBe(422);

    const row = database
      .query<{ status: string; error_code: string | null }, [number]>('SELECT status, error_code FROM payment_executions WHERE mandate_id = ?')
      .get(mandate.mandateId);

    expect(row?.status).toBe('rejected');
    expect(row?.error_code).toBe('amount_exceeds_mandate');
  });

  it('blocks reuse of a spent mandate with a new idempotency key', async () => {
    const mandate = await createActiveMandate();
    const approvedResponse = await postPay(buildPayRequest(mandate, { idempotencyKey: 'idem-approved' }));
    expect(approvedResponse.status).toBe(200);

    const reuseResponse = await postPay(buildPayRequest(mandate, { idempotencyKey: 'idem-reuse' }));
    const body = (await reuseResponse.json()) as ErrorBody;

    expect(reuseResponse.status).toBe(409);
    expect(body.error.code).toBe('mandate_already_spent');
    expect(countRows('issuer_cards')).toBe(1);
  });

  it('lists latest executions for a mandate', async () => {
    const mandate = await createActiveMandate();
    const approvedResponse = await postPay(buildPayRequest(mandate, { idempotencyKey: 'idem-executions' }));
    expect(approvedResponse.status).toBe(200);

    const response = await app.request(`/mandates/${mandate.mandateId}/executions`);
    const body = (await response.json()) as { executions: Array<{ status: string; provider_card_id: string | null; receipt_hash: string | null; onchain_tx_hash: string | null }> };

    expect(response.status).toBe(200);
    expect(body.executions).toHaveLength(1);
    expect(body.executions[0]?.status).toBe('approved');
    expect(body.executions[0]?.provider_card_id).toBeTruthy();
    expect(body.executions[0]?.receipt_hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(body.executions[0]?.onchain_tx_hash).toBe(zeroHash);
  });

  it('revokes an active mandate and blocks future payment', async () => {
    const mandate = await createActiveMandate();

    const revokeResponse = await app.request(`/mandates/${mandate.mandateId}/revoke`, { method: 'POST' });
    const revokeBody = (await revokeResponse.json()) as { ok: boolean };
    const payResponse = await postPay(buildPayRequest(mandate));
    const payBody = (await payResponse.json()) as ErrorBody;

    expect(revokeResponse.status).toBe(200);
    expect(revokeBody.ok).toBe(true);
    expect(getMandateStatus(mandate.mandateId)).toBe('revoked');
    expect(payResponse.status).toBe(409);
    expect(payBody.error.code).toBe('mandate_revoked');
  });

  it('rejects an invalid capability token before issuer execution', async () => {
    const mandate = await createActiveMandate();

    const response = await postPay(buildPayRequest(mandate, { capabilityToken: 'bad-token' }));
    const body = (await response.json()) as ErrorBody;

    expect(response.status).toBe(401);
    expect(body.error.code).toBe('invalid_capability_token');
    expect(getMandateStatus(mandate.mandateId)).toBe('active');
    expect(countRows('issuer_cards')).toBe(0);
  });

  async function createActiveMandate(overrides: Partial<{ maxAmountCents: number }> = {}): Promise<CreatedMandate> {
    const createResponse = await app.request('/mandates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userAddress,
        agentId,
        maxAmountCents: overrides.maxAmountCents ?? 5000,
        currency: 'USD',
        merchantAllowlist: [merchant.domain],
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

  function buildPayRequest(mandate: CreatedMandate, overrides: Partial<AgentPayRequest> = {}): AgentPayRequest {
    return {
      mandateId: mandate.mandateId,
      agentId,
      amountCents: 4200,
      currency: 'USD',
      merchant,
      cartHash: `0x${'11'.repeat(32)}`,
      cartSummary: 'USB-C Hub x 1',
      capabilityToken: mandate.capabilityToken,
      idempotencyKey: crypto.randomUUID(),
      ...overrides,
    };
  }

  async function postPay(payRequest: AgentPayRequest): Promise<Response> {
    return app.request('/agent/pay', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payRequest),
    });
  }

  function getMandateStatus(mandateId: number): string {
    const row = database.query<MandateStatusRow, [number]>('SELECT status FROM mandates WHERE id = ?').get(mandateId);
    return row?.status ?? 'missing';
  }

  function countRows(tableName: 'issuer_cards' | 'payment_executions'): number {
    const row = database.query<CountRow, []>(`SELECT COUNT(*) AS count FROM ${tableName}`).get();
    return row?.count ?? 0;
  }

  it('deduplicates active executions before creating the mandate-level unique index', () => {
    const legacyDb = new Database(':memory:');
    const schemaWithoutIndex = appSchema.replace(/CREATE UNIQUE INDEX[\s\S]*?;/, '');
    for (const stmt of schemaWithoutIndex.split(';').map((s) => s.trim()).filter(Boolean)) {
      legacyDb.query(stmt).run();
    }
    legacyDb.query("INSERT INTO mandates (user_address, agent_id, policy_hash, payment_ref_hash, max_amount_cents, expires_at, status, nonce) VALUES ('0xabc', 'agent1', 'ph', 'prh', 5000, 9999999999, 'active', 'nonce-dup-test')").run();
    const mandateId = (legacyDb.query<{ id: number }, []>('SELECT id FROM mandates').get())!.id;
    legacyDb.query("INSERT INTO payment_executions (mandate_id, provider, amount_cents, currency, status, idempotency_key) VALUES (?, 'mock', 100, 'USD', 'pending', 'idem-old-1')").run(mandateId);
    legacyDb.query("INSERT INTO payment_executions (mandate_id, provider, amount_cents, currency, status, idempotency_key) VALUES (?, 'mock', 100, 'USD', 'pending', 'idem-old-2')").run(mandateId);

    expect(() => {
      legacyDb.exec(`
        UPDATE payment_executions
        SET status = 'needs_review'
        WHERE status IN ('pending', 'approved')
          AND id NOT IN (
            SELECT COALESCE(
              (SELECT id FROM payment_executions pe2
               WHERE pe2.mandate_id = payment_executions.mandate_id AND pe2.status = 'approved'
               ORDER BY pe2.id DESC LIMIT 1),
              (SELECT id FROM payment_executions pe3
               WHERE pe3.mandate_id = payment_executions.mandate_id AND pe3.status = 'pending'
               ORDER BY pe3.id DESC LIMIT 1)
            )
            FROM payment_executions
            WHERE status IN ('pending', 'approved')
            GROUP BY mandate_id
          );
        CREATE UNIQUE INDEX IF NOT EXISTS payment_executions_one_active_per_mandate
        ON payment_executions(mandate_id) WHERE status IN ('pending','approved');
      `);
    }).not.toThrow();

    const activeCount = legacyDb.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM payment_executions WHERE status IN ('pending','approved')").get()!.count;
    expect(activeCount).toBe(1);
    legacyDb.close();
  });

  it('preserves an approved execution when deduplicating legacy active rows', () => {
    const legacyDb = new Database(':memory:');
    const schemaWithoutIndex = appSchema.replace(/CREATE UNIQUE INDEX[\s\S]*?;/, '');
    for (const stmt of schemaWithoutIndex.split(';').map((s) => s.trim()).filter(Boolean)) {
      legacyDb.query(stmt).run();
    }
    legacyDb.query("INSERT INTO mandates (user_address, agent_id, policy_hash, payment_ref_hash, max_amount_cents, expires_at, status, nonce) VALUES ('0xabc', 'agent1', 'ph', 'prh', 5000, 9999999999, 'active', 'nonce-approved-test')").run();
    const mandateId = (legacyDb.query<{ id: number }, []>('SELECT id FROM mandates').get())!.id;
    legacyDb.query("INSERT INTO payment_executions (mandate_id, provider, amount_cents, currency, status, idempotency_key) VALUES (?, 'mock', 100, 'USD', 'approved', 'idem-approved')").run(mandateId);
    legacyDb.query("INSERT INTO payment_executions (mandate_id, provider, amount_cents, currency, status, idempotency_key) VALUES (?, 'mock', 100, 'USD', 'pending', 'idem-newer-pending')").run(mandateId);

    legacyDb.exec(`
      UPDATE payment_executions
      SET status = 'needs_review'
      WHERE status IN ('pending', 'approved')
        AND id NOT IN (
          SELECT COALESCE(
            (SELECT id FROM payment_executions pe2
             WHERE pe2.mandate_id = payment_executions.mandate_id AND pe2.status = 'approved'
             ORDER BY pe2.id DESC LIMIT 1),
            (SELECT id FROM payment_executions pe3
             WHERE pe3.mandate_id = payment_executions.mandate_id AND pe3.status = 'pending'
             ORDER BY pe3.id DESC LIMIT 1)
          )
          FROM payment_executions
          WHERE status IN ('pending', 'approved')
          GROUP BY mandate_id
        );
      CREATE UNIQUE INDEX IF NOT EXISTS payment_executions_one_active_per_mandate
      ON payment_executions(mandate_id) WHERE status IN ('pending','approved');
    `);

    const surviving = legacyDb.query<{ status: string }, []>("SELECT status FROM payment_executions WHERE status IN ('pending','approved')").get();
    expect(surviving?.status).toBe('approved');
    legacyDb.close();
  });

  function executeSchema(schema: string): void {
    for (const statement of schema.split(';').map((value) => value.trim()).filter(Boolean)) {
      database.query(statement).run();
    }
  }
});
