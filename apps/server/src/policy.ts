import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { computePolicyHash, type AgentPayRequest, type ErrorCode, type PolicyDocument } from '@agentpay/shared';
import { env } from './env.ts';

export interface MandateRow {
  id: number;
  user_address: string;
  agent_id: string;
  policy_hash: string;
  max_amount_cents: number;
  currency: string;
  merchant_allowlist_json: string;
  expires_at: number;
  status: string;
  contract_address?: string | null;
  onchain_mandate_id?: number | null;
  capability_token_hash: string | null;
  nonce: string;
}

export type OnchainMandate = { isExecutable?: boolean } | null | undefined;

export type PolicyDecision = { allow: true } | { allow: false; code: ErrorCode };

export function generateCapabilityToken(mandateId: number, nonce: string, secret: string): string {
  return createHmac('sha256', secret).update(`${mandateId}.${nonce}`).digest('hex');
}

export function hashCapabilityToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function evaluate(mandateRow: MandateRow, onchainMandate: OnchainMandate, payReq: AgentPayRequest): PolicyDecision {
  if (!isCapabilityTokenValid(mandateRow, payReq.capabilityToken)) {
    return { allow: false, code: 'invalid_capability_token' };
  }

  if (mandateRow.status !== 'active') {
    return { allow: false, code: statusToErrorCode(mandateRow.status) };
  }

  if (Math.floor(Date.now() / 1000) >= mandateRow.expires_at) {
    return { allow: false, code: 'mandate_expired' };
  }

  if (payReq.amountCents > mandateRow.max_amount_cents) {
    return { allow: false, code: 'amount_exceeds_mandate' };
  }

  if (payReq.currency !== mandateRow.currency) {
    return { allow: false, code: 'policy_hash_mismatch' };
  }

  if (payReq.agentId !== mandateRow.agent_id) {
    return { allow: false, code: 'merchant_not_allowed' };
  }

  const merchantAllowlist = parseMerchantAllowlist(mandateRow.merchant_allowlist_json);
  if (!merchantAllowlist.includes(payReq.merchant.domain)) {
    return { allow: false, code: 'merchant_not_allowed' };
  }

  const policyDoc: PolicyDocument = {
    version: 1,
    userAddress: mandateRow.user_address,
    agentId: mandateRow.agent_id,
    maxAmountCents: mandateRow.max_amount_cents,
    currency: mandateRow.currency as 'USD',
    merchantAllowlist,
    expiresAt: mandateRow.expires_at,
    nonce: mandateRow.nonce,
  };

  if (computePolicyHash(policyDoc) !== mandateRow.policy_hash) {
    return { allow: false, code: 'policy_hash_mismatch' };
  }

  if (onchainMandate && onchainMandate.isExecutable === false) {
    return { allow: false, code: 'policy_hash_mismatch' };
  }

  return { allow: true };
}

function isCapabilityTokenValid(mandateRow: MandateRow, token: string): boolean {
  if (!mandateRow.capability_token_hash) {
    return false;
  }

  const expectedToken = generateCapabilityToken(mandateRow.id, mandateRow.nonce, env.CAPABILITY_TOKEN_SECRET);
  const expectedTokenBytes = Buffer.from(expectedToken, 'hex');
  const tokenBytes = Buffer.from(token, 'hex');
  if (expectedTokenBytes.length !== tokenBytes.length || !timingSafeEqual(expectedTokenBytes, tokenBytes)) {
    return false;
  }

  return timingSafeHexEqual(hashCapabilityToken(token), mandateRow.capability_token_hash);
}

function timingSafeHexEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'hex');
  const rightBytes = Buffer.from(right, 'hex');
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function parseMerchantAllowlist(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((merchant): merchant is string => typeof merchant === 'string') : [];
  } catch {
    return [];
  }
}

function statusToErrorCode(status: string): ErrorCode {
  if (status === 'revoked') return 'mandate_revoked';
  if (status === 'expired') return 'mandate_expired';
  return 'mandate_already_spent';
}
