export enum MandateStatus {
  None = 0,
  Active = 1,
  Spent = 2,
  Revoked = 3,
  Expired = 4,
  Failed = 5,
}

export type ErrorCode =
  | 'mandate_not_found'
  | 'mandate_already_spent'
  | 'mandate_revoked'
  | 'mandate_expired'
  | 'amount_exceeds_mandate'
  | 'policy_hash_mismatch'
  | 'merchant_not_allowed'
  | 'invalid_capability_token'
  | 'issuer_declined'
  | 'not_found';

export type ErrorBody = { error: { code: ErrorCode; message: string } };

export interface CreateMandateRequest {
  userAddress: string;
  agentId: string;
  maxAmountCents: number;
  currency: 'USD';
  merchantAllowlist: string[];
  expiresAt: number;
  paymentMethodRef?: string;
}

export interface CreateMandateResponse {
  mandateDraftId: number;
  policyHash: `0x${string}`;
  paymentRefHash: `0x${string}`;
  capabilityToken: string;
  contractCall: {
    functionName: 'createMandate';
    args: [string, string, `0x${string}`, `0x${string}`, bigint, bigint];
  };
}

export interface AgentPayRequest {
  mandateId: number;
  agentId: string;
  amountCents: number;
  currency: 'USD';
  merchant: { domain: string; name: string; category: string };
  cartHash: `0x${string}`;
  cartSummary: string;
  capabilityToken: string;
  idempotencyKey: string;
}

export interface AgentPayResponse {
  status: 'approved';
  receiptHash: `0x${string}`;
  mantleTxHash: `0x${string}`;
  maskedPayment: string;
}

export interface MandateView {
  id: number;
  status: MandateStatus;
  userAddress: string;
  agentId: string;
  maxAmountCents: number;
  actualAmountCents?: number;
  currency: 'USD';
  merchantAllowlist: string[];
  expiresAt: number;
  createdAt: number;
  maskedPayment?: string;
  receiptHash?: `0x${string}`;
  createdTxHash?: `0x${string}`;
  spentTxHash?: `0x${string}`;
  explorerUrl?: string;
}
