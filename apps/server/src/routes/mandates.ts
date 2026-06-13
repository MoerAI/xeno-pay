import type { Database } from 'bun:sqlite';
import { Hono } from 'hono';
import { keccak256, toBytes } from 'viem';
import { computePolicyHash, MandateStatus, maskCard, type CreateMandateRequest, type ErrorBody, type ErrorCode, type MandateView, type PolicyDocument } from '@agentpay/shared';
import { publicClient, executorAddress } from '../chain.ts';
import { db } from '../db.ts';
import { env } from '../env.ts';
import { generateCapabilityToken, hashCapabilityToken } from '../policy.ts';

const zeroAddress = `0x${'00'.repeat(20)}`;
const zeroHash = `0x${'00'.repeat(32)}` as `0x${string}`;

interface MandateDbRow {
  id: number;
  chain_id: number;
  contract_address: string | null;
  onchain_mandate_id: number | null;
  user_address: string;
  agent_id: string;
  policy_hash: `0x${string}`;
  payment_ref_hash: `0x${string}`;
  max_amount_cents: number;
  currency: 'USD';
  merchant_allowlist_json: string;
  expires_at: number;
  status: string;
  capability_token_hash: string | null;
  created_tx_hash: `0x${string}` | null;
  spent_tx_hash: `0x${string}` | null;
  nonce: string;
  created_at: number;
  updated_at: number;
}

interface UserRow {
  id: number;
  wallet_address: string;
}

interface PaymentMethodRow {
  id: number;
  last4: string | null;
}

interface LatestApprovedExecutionRow {
  amount_cents: number;
  receipt_hash: `0x${string}` | null;
}

interface ExecutionRow {
  id: number;
  mandate_id: number;
  amount_cents: number;
  currency: string;
  merchant_domain: string | null;
  status: string;
  error_code: string | null;
  provider_card_id: string | null;
  receipt_hash: `0x${string}` | null;
  onchain_tx_hash: `0x${string}` | null;
  created_at: number;
}

export const mandatesRouter = createMandatesRouter(db);

export function createMandatesRouter(database: Database): Hono {
  const router = new Hono();

  router.post('/', async (c) => {
    const rawBody = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const body = normalizeCreateMandateRequest(rawBody);
    if (!body) {
      return c.json(errorBody('policy_hash_mismatch', 'Invalid mandate request'), 422);
    }

    const nonce = crypto.randomUUID();
    const userAddress = body.userAddress.toLowerCase();
    const merchantAllowlist = body.merchantAllowlist.map((merchant) => merchant.toLowerCase());
    const policyDoc: PolicyDocument = {
      version: 1,
      userAddress,
      agentId: body.agentId,
      maxAmountCents: body.maxAmountCents,
      currency: body.currency,
      merchantAllowlist,
      expiresAt: body.expiresAt,
      nonce,
    };
    const policyHash = computePolicyHash(policyDoc);
    const paymentRefHash = body.paymentMethodRef ? keccak256(toBytes(body.paymentMethodRef)) : zeroHash;

    generateCapabilityToken(0, nonce, env.CAPABILITY_TOKEN_SECRET);
    const result = database
      .query(
        `INSERT INTO mandates (
          user_address, agent_id, policy_hash, payment_ref_hash, max_amount_cents,
          currency, merchant_allowlist_json, expires_at, status, nonce
        ) VALUES ($userAddress, $agentId, $policyHash, $paymentRefHash, $maxAmountCents, $currency, $merchantAllowlistJson, $expiresAt, 'draft', $nonce)`,
      )
      .run({
        $userAddress: userAddress,
        $agentId: body.agentId,
        $policyHash: policyHash,
        $paymentRefHash: paymentRefHash,
        $maxAmountCents: body.maxAmountCents,
        $currency: body.currency,
        $merchantAllowlistJson: JSON.stringify(merchantAllowlist),
        $expiresAt: body.expiresAt,
        $nonce: nonce,
      });

    const mandateDraftId = Number(result.lastInsertRowid);
    const capabilityToken = generateCapabilityToken(mandateDraftId, nonce, env.CAPABILITY_TOKEN_SECRET);
    database
      .query('UPDATE mandates SET capability_token_hash = $capabilityTokenHash, updated_at = unixepoch() WHERE id = $id')
      .run({ $capabilityTokenHash: hashCapabilityToken(capabilityToken), $id: mandateDraftId });

    ensureMockPaymentMethod(database, userAddress);

    return c.json({
      mandateDraftId,
      policyHash,
      paymentRefHash,
      capabilityToken,
      contractCall: {
        functionName: 'createMandate',
        args: [body.agentId, executorAddress ?? zeroAddress, policyHash, paymentRefHash, String(body.maxAmountCents), String(body.expiresAt)],
      },
    });
  });

  router.post('/:id/confirm', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json(errorBody('mandate_not_found', 'Mandate not found'), 404);
    }

    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const confirmation = normalizeConfirmationRequest(body, id);
    if (!confirmation) {
      return c.json(errorBody('policy_hash_mismatch', 'Invalid confirmation request'), 422);
    }

    const { txHash, onchainMandateId, verifyReceipt } = confirmation;

    const mandate = getMandate(database, id);
    if (!mandate) {
      return c.json(errorBody('mandate_not_found', 'Mandate not found'), 404);
    }
    if (mandate.status !== 'draft') {
      return c.json(errorBody('mandate_already_spent', 'Mandate is not draft'), 409);
    }

    if (env.CONTRACT_ADDRESS && verifyReceipt) {
      const receipt = await publicClient.getTransactionReceipt({ hash: txHash as `0x${string}` });
      if (receipt.status !== 'success') {
        return c.json(errorBody('policy_hash_mismatch', 'Mandate transaction did not succeed'), 422);
      }
    }

    const contractAddress = verifyReceipt ? env.CONTRACT_ADDRESS : null;
    database
      .query('UPDATE mandates SET status = ?, onchain_mandate_id = ?, created_tx_hash = ?, contract_address = ?, updated_at = unixepoch() WHERE id = ?')
      .run('active', onchainMandateId, txHash, contractAddress, id);

    return c.json({ ok: true, mandateId: id, status: 'active' });
  });

  router.get('/:id/executions', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json(errorBody('mandate_not_found', 'Mandate not found'), 404);
    }

    const executions = database
      .query<ExecutionRow, [number]>(
        `SELECT id, mandate_id, amount_cents, currency, merchant_domain, status, error_code,
          provider_card_id, receipt_hash, onchain_tx_hash, created_at
        FROM payment_executions WHERE mandate_id = ? ORDER BY created_at DESC, id DESC LIMIT 10`,
      )
      .all(id);

    return c.json({ executions });
  });

  router.post('/:id/revoke', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json(errorBody('mandate_not_found', 'Mandate not found'), 404);
    }

    const mandate = getMandate(database, id);
    if (!mandate) {
      return c.json(errorBody('mandate_not_found', 'Mandate not found'), 404);
    }
    if (mandate.status !== 'active') {
      return c.json(errorBody('mandate_revoked', 'Mandate is not active'), 409);
    }

    database.query("UPDATE mandates SET status = 'revoked', updated_at = unixepoch() WHERE id = ?").run(id);

    return c.json({ ok: true });
  });

  router.get('/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json(errorBody('mandate_not_found', 'Mandate not found'), 404);
    }

    const mandate = getMandate(database, id);
    if (!mandate) {
      return c.json(errorBody('mandate_not_found', 'Mandate not found'), 404);
    }

    return c.json(toMandateView(database, mandate));
  });

  router.get('/', (c) => {
    const user = c.req.query('user')?.toLowerCase();
    const mandates = user
      ? database.query<MandateDbRow, [string]>('SELECT * FROM mandates WHERE user_address = ? ORDER BY created_at DESC').all(user)
      : database.query<MandateDbRow, []>('SELECT * FROM mandates ORDER BY created_at DESC LIMIT 50').all();

    return c.json({ mandates: mandates.map((mandate) => toMandateView(database, mandate)) });
  });

  return router;
}

function normalizeCreateMandateRequest(body: Record<string, unknown> | null): CreateMandateRequest | null {
  if (!body) return null;

  const userAddress = body.userAddress;
  const agentId = body.agentId ?? 'agent-demo-1';
  const maxAmountCents = body.maxAmountCents;
  const currency = body.currency ?? 'USD';
  const merchantAllowlist = body.merchantAllowlist;
  const expiresAt = normalizeExpiresAt(body.expiresAt);
  const paymentMethodRef = body.paymentMethodRef;

  if (
    typeof userAddress !== 'string' ||
    userAddress.length === 0 ||
    typeof agentId !== 'string' ||
    agentId.length === 0 ||
    typeof maxAmountCents !== 'number' ||
    !Number.isInteger(maxAmountCents) ||
    maxAmountCents <= 0 ||
    currency !== 'USD' ||
    !Array.isArray(merchantAllowlist) ||
    !merchantAllowlist.every((merchant) => typeof merchant === 'string' && merchant.length > 0) ||
    !Number.isInteger(expiresAt) ||
    (paymentMethodRef !== undefined && typeof paymentMethodRef !== 'string')
  ) {
    return null;
  }

  return {
    userAddress,
    agentId,
    maxAmountCents,
    currency,
    merchantAllowlist,
    expiresAt,
    ...(paymentMethodRef ? { paymentMethodRef } : {}),
  };
}

function normalizeExpiresAt(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value !== 'string') return NaN;

  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? NaN : Math.floor(parsed / 1000);
}

function normalizeConfirmationRequest(body: Record<string, unknown> | null, fallbackOnchainMandateId: number): { txHash: string; onchainMandateId: number; verifyReceipt: boolean } | null {
  if (!body) return null;

  if (typeof body.txHash === 'string' && Number.isInteger(body.onchainMandateId)) {
    return { txHash: body.txHash, onchainMandateId: body.onchainMandateId as number, verifyReceipt: true };
  }

  if (!env.CONTRACT_ADDRESS && typeof body.mantleTxHash === 'string') {
    return { txHash: body.mantleTxHash, onchainMandateId: fallbackOnchainMandateId, verifyReceipt: false };
  }

  return null;
}

function ensureMockPaymentMethod(database: Database, userAddress: string): void {
  database.query('INSERT OR IGNORE INTO users (wallet_address) VALUES (?)').run(userAddress);
  const user = database.query<UserRow, [string]>('SELECT * FROM users WHERE wallet_address = ?').get(userAddress);
  if (!user) {
    throw new Error(`User upsert failed: ${userAddress}`);
  }

  const providerRef = `mock_ch_${userAddress.slice(2, 10)}`;
  const existing = database.query<PaymentMethodRow, [number, string, string]>('SELECT id, last4 FROM payment_methods WHERE user_id = ? AND provider = ? AND provider_ref = ?').get(user.id, 'mock', providerRef);
  if (!existing) {
    database
      .query('INSERT INTO payment_methods (user_id, provider, provider_ref, brand, last4, status) VALUES ($userId, $provider, $providerRef, $brand, $last4, $status)')
      .run({ $userId: user.id, $provider: 'mock', $providerRef: providerRef, $brand: 'visa', $last4: '4242', $status: 'active' });
  }
}

function getMandate(database: Database, id: number): MandateDbRow | null {
  return database.query<MandateDbRow, [number]>('SELECT * FROM mandates WHERE id = ?').get(id) ?? null;
}

function toMandateView(database: Database, mandate: MandateDbRow): MandateView {
  const paymentMethod = database
    .query<PaymentMethodRow, [string, string]>('SELECT pm.id, pm.last4 FROM payment_methods pm JOIN users u ON u.id = pm.user_id WHERE u.wallet_address = ? AND pm.provider = ? ORDER BY pm.created_at DESC LIMIT 1')
    .get(mandate.user_address, 'mock');
  const latestApprovedExecution = database
    .query<LatestApprovedExecutionRow, [number]>("SELECT amount_cents, receipt_hash FROM payment_executions WHERE mandate_id = ? AND status = 'approved' ORDER BY created_at DESC, id DESC LIMIT 1")
    .get(mandate.id);
  const createdTxHash = mandate.created_tx_hash ?? undefined;

  return {
    id: mandate.id,
    status: mapMandateStatus(mandate.status),
    userAddress: mandate.user_address,
    agentId: mandate.agent_id,
    maxAmountCents: mandate.max_amount_cents,
    actualAmountCents: latestApprovedExecution?.amount_cents,
    currency: mandate.currency,
    merchantAllowlist: parseMerchantAllowlist(mandate.merchant_allowlist_json),
    expiresAt: mandate.expires_at,
    createdAt: mandate.created_at,
    maskedPayment: paymentMethod?.last4 ? maskCard(paymentMethod.last4) : undefined,
    receiptHash: latestApprovedExecution?.receipt_hash ?? undefined,
    createdTxHash,
    spentTxHash: mandate.spent_tx_hash ?? undefined,
    explorerUrl: createdTxHash ? `https://sepolia.mantlescan.xyz/tx/${createdTxHash}` : undefined,
  };
}

function mapMandateStatus(status: string): MandateStatus {
  if (status === 'active') return MandateStatus.Active;
  if (status === 'spent') return MandateStatus.Spent;
  if (status === 'revoked') return MandateStatus.Revoked;
  if (status === 'expired') return MandateStatus.Expired;
  if (status === 'failed') return MandateStatus.Failed;
  return MandateStatus.None;
}

function parseMerchantAllowlist(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((merchant): merchant is string => typeof merchant === 'string') : [];
  } catch {
    return [];
  }
}

function errorBody(code: ErrorCode, message: string): ErrorBody {
  return { error: { code, message } };
}
