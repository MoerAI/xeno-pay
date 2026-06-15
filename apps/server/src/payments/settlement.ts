import type { Database } from 'bun:sqlite';
import { keccak256, toBytes } from 'viem';
import { maskCard, type AgentPayRequest, type AgentPayResponse, type ErrorBody, type ErrorCode } from '@agentpay/shared';
import { publicClient, walletClient } from '../chain.ts';
import { env } from '../env.ts';
import type { IssuerAdapter } from '../issuer/types.ts';
import { evaluate, type MandateRow } from '../policy.ts';

const zeroHash = `0x${'00'.repeat(32)}` as `0x${string}`;

const agentPaymentMandateAbi = [
  {
    type: 'function',
    name: 'markSpent',
    inputs: [
      { name: 'id', type: 'uint256' },
      { name: 'receiptHash', type: 'bytes32' },
      { name: 'actualAmount', type: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'markFailed',
    inputs: [
      { name: 'id', type: 'uint256' },
      { name: 'failureHash', type: 'bytes32' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const;

export interface PaymentExecutionRow {
  id: number;
  mandate_id: number;
  provider: string;
  provider_auth_id: string | null;
  provider_card_id: string | null;
  amount_cents: number;
  currency: string;
  merchant_domain: string | null;
  cart_hash: string | null;
  receipt_hash: `0x${string}` | null;
  status: string;
  error_code: ErrorCode | null;
  onchain_tx_hash: `0x${string}` | null;
  idempotency_key: string;
}

interface PaymentMethodRow {
  provider_ref: string;
}

type SettleHttpStatus = 200 | 401 | 402 | 404 | 409 | 410 | 422;
type ApprovedSettleResult = { outcome: 'approved'; httpStatus: 200; body: AgentPayResponse; replayed: boolean };
type DeclinedSettleResult = { outcome: 'declined'; httpStatus: 402; body: ErrorBody };
type ErrorSettleResult = { outcome: 'error'; httpStatus: Exclude<SettleHttpStatus, 200 | 402>; body: ErrorBody };

export type SettleResult = ApprovedSettleResult | DeclinedSettleResult | ErrorSettleResult;

export type ReserveResult =
  | { outcome: 'reserved'; executionId: number }
  | { outcome: 'approved'; httpStatus: 200; body: AgentPayResponse; replayed: true }
  | { outcome: 'declined'; httpStatus: 402; body: ErrorBody }
  | { outcome: 'error'; httpStatus: 401 | 404 | 409 | 410 | 422; body: ErrorBody };

export class ConcurrentExecutionError extends Error {
  constructor() {
    super('Payment execution already in progress');
  }
}

export class ApprovedExecutionRaceError extends Error {
  constructor(readonly execution: PaymentExecutionRow) {
    super('Payment execution already approved');
  }
}

export async function reservePayment(database: Database, issuer: IssuerAdapter, body: AgentPayRequest): Promise<ReserveResult> {
  const existing = getExecution(database, body.mandateId, body.idempotencyKey);
  if (existing) {
    if (existing.status === 'approved') {
      return { outcome: 'approved', httpStatus: 200, body: await approvedResponseFromExecution(issuer, existing), replayed: true };
    }
    if (existing.status === 'pending') {
      return errorSettleResult('mandate_already_spent', 'Payment execution already in progress', 409);
    }
  }

  const mandate = getMandate(database, body.mandateId);
  if (!mandate) {
    return errorSettleResult('mandate_not_found', 'Mandate not found', 404);
  }

  // Insert the pending row BEFORE evaluating policy so that policy failures
  // produce a rejected execution record visible in /mandates/:id/executions.
  let executionId: number;
  try {
    executionId = insertPendingExecution(database, body);
  } catch (error) {
    if (error instanceof ApprovedExecutionRaceError) {
      return { outcome: 'approved', httpStatus: 200, body: await approvedResponseFromExecution(issuer, error.execution), replayed: true };
    }
    if (error instanceof ConcurrentExecutionError) {
      return errorSettleResult('mandate_already_spent', 'Payment execution already in progress', 409);
    }
    throw error;
  }

  const decision = evaluate(mandate, null, body);
  if (!decision.allow) {
    rejectExecution(database, executionId, decision.code);
    return errorSettleResult(decision.code, messageForError(decision.code), statusForError(decision.code));
  }

  const paymentMethod = getPaymentMethod(database, mandate.user_address);
  if (!paymentMethod) {
    rejectExecution(database, executionId, 'issuer_declined');
    return declinedSettleResult('issuer_declined', 'Issuer declined payment');
  }

  return { outcome: 'reserved', executionId };
}

export async function captureReservedPayment(database: Database, issuer: IssuerAdapter, body: AgentPayRequest, executionId: number): Promise<SettleResult> {
  try {
    const mandate = getMandate(database, body.mandateId);
    if (!mandate) {
      rejectExecution(database, executionId, 'mandate_not_found');
      return errorSettleResult('mandate_not_found', 'Mandate not found', 404);
    }

    const postHandlerDecision = evaluate(mandate, null, body);
    if (!postHandlerDecision.allow) {
      rejectExecution(database, executionId, postHandlerDecision.code);
      return errorSettleResult(postHandlerDecision.code, messageForError(postHandlerDecision.code), statusForError(postHandlerDecision.code));
    }

    const paymentMethod = getPaymentMethod(database, mandate.user_address);
    if (!paymentMethod) {
      rejectExecution(database, executionId, 'issuer_declined');
      return declinedSettleResult('issuer_declined', 'Issuer declined payment');
    }

    const onchainMandateId = mandate.onchain_mandate_id ?? body.mandateId;
    const card = await issuer.createOneTimeCard({ cardholderId: paymentMethod.provider_ref, currency: body.currency, maxAmountCents: mandate.max_amount_cents });
    updateExecutionCard(database, executionId, card.id);

    const authorization = await issuer.authorize({ cardId: card.id, amountCents: body.amountCents, currency: body.currency, merchant: body.merchant });
    updateExecutionAuthorization(database, executionId, authorization.id);

    if (!authorization.approved) {
      const failureHash = computeReceiptHash({ mandateId: body.mandateId, amountCents: body.amountCents, merchantDomain: body.merchant.domain, cartHash: body.cartHash, providerAuthId: authorization.id, timestamp: Date.now() });
      const mantleTxHash = await markFailedOnchain(onchainMandateId, failureHash, Boolean(mandate.contract_address));
      database.query("UPDATE mandates SET status = 'failed', spent_tx_hash = ?, updated_at = unixepoch() WHERE id = ?").run(mantleTxHash, body.mandateId);
      database.query("UPDATE payment_executions SET status = 'failed', error_code = 'issuer_declined', receipt_hash = ?, onchain_tx_hash = ? WHERE id = ?").run(failureHash, mantleTxHash, executionId);
      return declinedSettleResult('issuer_declined', 'Issuer declined payment');
    }

    await issuer.capture({ authorizationId: authorization.id });

    const receiptHash = computeReceiptHash({ mandateId: body.mandateId, amountCents: body.amountCents, merchantDomain: body.merchant.domain, cartHash: body.cartHash, providerAuthId: authorization.id, timestamp: Date.now() });
    const mantleTxHash = await markSpentOnchain(onchainMandateId, receiptHash, body.amountCents, Boolean(mandate.contract_address));

    database.query("UPDATE mandates SET status = 'spent', spent_tx_hash = ?, updated_at = unixepoch() WHERE id = ?").run(mantleTxHash, body.mandateId);
    database
      .query("UPDATE payment_executions SET status = 'approved', provider_auth_id = ?, provider_card_id = ?, receipt_hash = ?, onchain_tx_hash = ? WHERE id = ?")
      .run(authorization.id, card.id, receiptHash, mantleTxHash, executionId);

    return approvedSettleResult({
      status: 'approved',
      receiptHash,
      mantleTxHash,
      maskedPayment: maskCard(card.last4),
    });
  } catch (error) {
    database.query("UPDATE payment_executions SET status = 'needs_review' WHERE id = ? AND status = 'pending'").run(executionId);
    throw error;
  }
}

export function releasePaymentReservation(database: Database, executionId: number): void {
  database.query("DELETE FROM payment_executions WHERE id = ? AND status = 'pending'").run(executionId);
}

export async function settlePayment(database: Database, issuer: IssuerAdapter, body: AgentPayRequest): Promise<SettleResult> {
  const reservation = await reservePayment(database, issuer, body);
  if (reservation.outcome !== 'reserved') {
    return reservation;
  }

  return captureReservedPayment(database, issuer, body, reservation.executionId);
}

export function insertPendingExecution(database: Database, payRequest: AgentPayRequest): number {
  try {
    const result = database
      .query(
        `INSERT INTO payment_executions (
          mandate_id, provider, amount_cents, currency, merchant_domain, cart_hash, status, idempotency_key
        ) VALUES ($mandateId, $provider, $amountCents, $currency, $merchantDomain, $cartHash, 'pending', $idempotencyKey)`,
      )
      .run({
        $mandateId: payRequest.mandateId,
        $provider: env.ISSUER_PROVIDER || 'mock',
        $amountCents: payRequest.amountCents,
        $currency: payRequest.currency,
        $merchantDomain: payRequest.merchant.domain,
        $cartHash: payRequest.cartHash,
        $idempotencyKey: payRequest.idempotencyKey,
      });
    return Number(result.lastInsertRowid);
  } catch (error) {
    const existing = getExecution(database, payRequest.mandateId, payRequest.idempotencyKey);
    if (existing?.status === 'approved') {
      throw new ApprovedExecutionRaceError(existing);
    }
    if (error instanceof Error && error.message.includes('UNIQUE')) {
      throw new ConcurrentExecutionError();
    }
    throw error;
  }
}

export function getExecution(database: Database, mandateId: number, idempotencyKey: string): PaymentExecutionRow | null {
  return database.query<PaymentExecutionRow, [number, string]>('SELECT * FROM payment_executions WHERE mandate_id = ? AND idempotency_key = ?').get(mandateId, idempotencyKey) ?? null;
}

function getMandate(database: Database, id: number): MandateRow | null {
  return database.query<MandateRow, [number]>('SELECT * FROM mandates WHERE id = ?').get(id) ?? null;
}

export function getMandateAgentId(database: Database, mandateId: number): string | null {
  return database.query<{ agent_id: string }, [number]>('SELECT agent_id FROM mandates WHERE id = ?').get(mandateId)?.agent_id ?? null;
}

export type PaymentPolicyPreflight = { allow: true } | { allow: false; httpStatus: 401 | 404 | 409 | 410 | 422; body: ErrorBody };

export function preflightPaymentPolicy(database: Database, body: AgentPayRequest): PaymentPolicyPreflight {
  const mandate = getMandate(database, body.mandateId);
  if (!mandate) {
    return { allow: false, httpStatus: 404, body: errorBody('mandate_not_found', 'Mandate not found') };
  }

  const decision = evaluate(mandate, null, body);
  if (!decision.allow) {
    return { allow: false, httpStatus: statusForError(decision.code), body: errorBody(decision.code, messageForError(decision.code)) };
  }

  return { allow: true };
}

function getPaymentMethod(database: Database, userAddress: string): PaymentMethodRow | null {
  return (
    database
      .query<PaymentMethodRow, [string, string, string]>('SELECT pm.provider_ref FROM payment_methods pm JOIN users u ON u.id = pm.user_id WHERE u.wallet_address = ? AND pm.provider = ? AND pm.status = ? ORDER BY pm.created_at DESC LIMIT 1')
      .get(userAddress, env.ISSUER_PROVIDER || 'mock', 'active') ?? null
  );
}

function rejectExecution(database: Database, executionId: number, code: ErrorCode): void {
  database.query("UPDATE payment_executions SET status = 'rejected', error_code = ? WHERE id = ?").run(code, executionId);
}

function updateExecutionCard(database: Database, executionId: number, cardId: string): void {
  database.query('UPDATE payment_executions SET provider_card_id = ? WHERE id = ?').run(cardId, executionId);
}

function updateExecutionAuthorization(database: Database, executionId: number, authorizationId: string): void {
  database.query('UPDATE payment_executions SET provider_auth_id = ? WHERE id = ?').run(authorizationId, executionId);
}

async function approvedResponseFromExecution(issuer: IssuerAdapter, execution: PaymentExecutionRow): Promise<AgentPayResponse> {
  if (!execution.provider_card_id || !execution.receipt_hash || !execution.onchain_tx_hash) {
    throw new Error(`Approved execution missing receipt data: ${execution.id}`);
  }

  const card = await issuer.getCard(execution.provider_card_id);
  return {
    status: 'approved',
    receiptHash: execution.receipt_hash,
    mantleTxHash: execution.onchain_tx_hash,
    maskedPayment: maskCard(card.last4),
  };
}

function computeReceiptHash(receipt: { mandateId: number; amountCents: number; merchantDomain: string; cartHash: `0x${string}`; providerAuthId: string; timestamp: number }): `0x${string}` {
  return keccak256(toBytes(JSON.stringify(receipt)));
}

export async function markSpentOnchain(mandateId: number, receiptHash: `0x${string}`, amountCents: number, shouldWriteOnchain = true): Promise<`0x${string}`> {
  if (!shouldWriteOnchain || !env.CONTRACT_ADDRESS || !walletClient) {
    return zeroHash;
  }

  const hash = await walletClient.writeContract({
    address: env.CONTRACT_ADDRESS,
    abi: agentPaymentMandateAbi,
    functionName: 'markSpent',
    args: [BigInt(mandateId), receiptHash, BigInt(amountCents)],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return receipt.transactionHash;
}

export async function markFailedOnchain(mandateId: number, failureHash: `0x${string}`, shouldWriteOnchain = true): Promise<`0x${string}`> {
  if (!shouldWriteOnchain || !env.CONTRACT_ADDRESS || !walletClient) {
    return zeroHash;
  }

  const hash = await walletClient.writeContract({
    address: env.CONTRACT_ADDRESS,
    abi: agentPaymentMandateAbi,
    functionName: 'markFailed',
    args: [BigInt(mandateId), failureHash],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return receipt.transactionHash;
}

function approvedSettleResult(body: AgentPayResponse, replayed = false): ApprovedSettleResult {
  return { outcome: 'approved', httpStatus: 200, body, replayed };
}

function declinedSettleResult(code: 'issuer_declined', message: string): DeclinedSettleResult {
  return { outcome: 'declined', httpStatus: 402, body: errorBody(code, message) };
}

function errorSettleResult(code: ErrorCode, message: string, httpStatus: Exclude<SettleHttpStatus, 200 | 402>): ErrorSettleResult {
  return { outcome: 'error', httpStatus, body: errorBody(code, message) };
}

function statusForError(code: ErrorCode): 401 | 404 | 409 | 410 | 422 {
  if (code === 'invalid_capability_token') return 401;
  if (code === 'mandate_not_found') return 404;
  if (code === 'mandate_already_spent' || code === 'mandate_revoked') return 409;
  if (code === 'mandate_expired') return 410;
  return 422;
}

function messageForError(code: ErrorCode): string {
  if (code === 'invalid_capability_token') return 'Invalid capability token';
  if (code === 'mandate_already_spent') return 'Mandate already spent';
  if (code === 'mandate_revoked') return 'Mandate revoked';
  if (code === 'mandate_expired') return 'Mandate expired';
  if (code === 'amount_exceeds_mandate') return 'Amount exceeds mandate';
  if (code === 'policy_hash_mismatch') return 'Policy hash mismatch';
  if (code === 'merchant_not_allowed') return 'Merchant not allowed';
  if (code === 'mandate_not_found') return 'Mandate not found';
  if (code === 'issuer_declined') return 'Issuer declined payment';
  return 'Agent pay failed';
}

function errorBody(code: ErrorCode, message: string): ErrorBody {
  return { error: { code, message } };
}
