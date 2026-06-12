export interface CardholderResult {
  id: string;
  status: 'active';
}

export interface CardResult {
  id: string;
  last4: string;
  brand: string;
  status: 'active' | 'canceled';
  lifecycle_controls: {
    cancel_after: { payment_count: number };
  };
}

export interface AuthorizationResult {
  id: string;
  approved: boolean;
  declineReason?: 'card_canceled' | 'insufficient_funds' | 'card_not_found';
}

export interface CaptureResult {
  id: string;
  status: 'closed';
}

export interface IssuerAdapter {
  createCardholder(params: { name: string; email: string }): Promise<CardholderResult>;
  createOneTimeCard(params: { cardholderId: string; currency: string; maxAmountCents: number }): Promise<CardResult>;
  authorize(params: {
    cardId: string;
    amountCents: number;
    currency: string;
    merchant: { name: string; domain: string; category: string };
  }): Promise<AuthorizationResult>;
  capture(params: { authorizationId: string }): Promise<CaptureResult>;
  getCard(cardId: string): Promise<CardResult>;
}
