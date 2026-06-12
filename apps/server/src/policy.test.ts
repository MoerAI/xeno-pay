import { describe, expect, test } from 'bun:test';
import { computePolicyHash, type AgentPayRequest, type PolicyDocument } from '@agentpay/shared';
import { evaluate, generateCapabilityToken, hashCapabilityToken, type MandateRow } from './policy.ts';

const secret = Bun.env.CAPABILITY_TOKEN_SECRET ?? 'dev-secret-change-me';
const future = Math.floor(Date.now() / 1000) + 3600;

function buildPolicyDoc(overrides: Partial<PolicyDocument> = {}): PolicyDocument {
  return {
    version: 1,
    userAddress: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    agentId: 'agent-demo-1',
    maxAmountCents: 5000,
    currency: 'USD',
    merchantAllowlist: ['shop.example.com'],
    expiresAt: future,
    nonce: 'nonce-1',
    ...overrides,
  };
}

function buildCase(overrides: { row?: Partial<MandateRow>; payReq?: Partial<AgentPayRequest>; policyDoc?: Partial<PolicyDocument> } = {}) {
  const policyDoc = buildPolicyDoc(overrides.policyDoc);
  const token = generateCapabilityToken(42, policyDoc.nonce, secret);
  const row: MandateRow = {
    id: 42,
    user_address: policyDoc.userAddress,
    agent_id: policyDoc.agentId,
    policy_hash: computePolicyHash(policyDoc),
    max_amount_cents: policyDoc.maxAmountCents,
    currency: policyDoc.currency,
    merchant_allowlist_json: JSON.stringify(policyDoc.merchantAllowlist),
    expires_at: policyDoc.expiresAt,
    status: 'active',
    capability_token_hash: hashCapabilityToken(token),
    nonce: policyDoc.nonce,
    ...overrides.row,
  };
  const payReq: AgentPayRequest = {
    mandateId: row.id,
    agentId: 'agent-demo-1',
    amountCents: 4200,
    currency: 'USD',
    merchant: { domain: 'shop.example.com', name: 'Shop', category: 'retail' },
    cartHash: `0x${'11'.repeat(32)}`,
    cartSummary: 'USB-C Hub x 1',
    capabilityToken: token,
    idempotencyKey: 'idem-1',
    ...overrides.payReq,
  };

  return { row, payReq };
}

describe('policy evaluate', () => {
  test('valid token and active mandate allow a valid amount', () => {
    const { row, payReq } = buildCase();

    expect(evaluate(row, null, payReq)).toEqual({ allow: true });
  });

  test.each([
    {
      name: 'invalid capability token',
      overrides: { payReq: { capabilityToken: 'tampered-token' } },
      code: 'invalid_capability_token',
    },
    {
      name: 'status not active',
      overrides: { row: { status: 'spent' } },
      code: 'mandate_already_spent',
    },
    {
      name: 'expired mandate',
      overrides: { row: { expires_at: Math.floor(Date.now() / 1000) - 1 } },
      code: 'mandate_expired',
    },
    {
      name: 'amount exceeds max',
      overrides: { payReq: { amountCents: 5001 } },
      code: 'amount_exceeds_mandate',
    },
    {
      name: 'wrong currency',
      overrides: { payReq: { currency: 'EUR' as 'USD' } },
      code: 'policy_hash_mismatch',
    },
    {
      name: 'wrong agent id',
      overrides: { payReq: { agentId: 'other-agent' } },
      code: 'merchant_not_allowed',
    },
    {
      name: 'merchant not in allowlist',
      overrides: { payReq: { merchant: { domain: 'other.example.com', name: 'Other', category: 'retail' } } },
      code: 'merchant_not_allowed',
    },
    {
      name: 'policy hash mismatch',
      overrides: { row: { policy_hash: `0x${'00'.repeat(32)}` } },
      code: 'policy_hash_mismatch',
    },
  ] as const)('$name rejects with $code', ({ overrides, code }) => {
    const { row, payReq } = buildCase(overrides);

    expect(evaluate(row, null, payReq)).toEqual({ allow: false, code });
  });
});
