import type { AuthorizationResult, CaptureResult, CardResult, CardholderResult, IssuerAdapter } from './types';

// Stripe Issuing is not available for Korea-based accounts.
// This adapter is test-mode-only for local/demo issuing flows.
// Stripe Issuing requires top-up funding before authorizations can succeed.

const STRIPE_API_BASE = 'https://api.stripe.com';
const STRIPE_VERSION = '2026-03-25.dahlia';

interface StripeCardResponse {
  id: string;
  last4: string;
  brand?: string;
  status: 'active' | 'canceled';
  lifecycle_controls?: {
    cancel_after?: { payment_count?: number | null } | null;
  } | null;
}

interface StripeCardholderResponse {
  id: string;
  status: 'active';
}

interface StripeAuthorizationResponse {
  id: string;
  approved?: boolean;
  status?: string;
  request_history?: Array<{ approved?: boolean; reason?: string | null }>;
}

interface StripeCaptureResponse {
  id: string;
  status: 'closed';
}

export class StripeIssuerUnavailable extends Error {
  constructor() {
    super('StripeIssuerUnavailable: STRIPE_SECRET_KEY required. Set ISSUER_PROVIDER=mock for demo.');
    this.name = 'StripeIssuerUnavailable';
  }
}

export class StripeIssuer implements IssuerAdapter {
  constructor(private readonly secretKey: string | null | undefined) {
    if (!secretKey) {
      throw new StripeIssuerUnavailable();
    }
  }

  async createCardholder(params: { name: string; email: string }): Promise<CardholderResult> {
    const response = await this.request<StripeCardholderResponse>('/v1/issuing/cardholders', {
      method: 'POST',
      body: formBody({
        type: 'individual',
        status: 'active',
        name: params.name,
        email: params.email,
      }),
    });

    return { id: response.id, status: 'active' };
  }

  async createOneTimeCard(params: { cardholderId: string; currency: string; maxAmountCents: number }): Promise<CardResult> {
    const response = await this.request<StripeCardResponse>('/v1/issuing/cards', {
      method: 'POST',
      body: formBody({
        cardholder: params.cardholderId,
        currency: params.currency,
        type: 'virtual',
        status: 'active',
        'lifecycle_controls[cancel_after][payment_count]': '1',
      }),
    });

    return toCardResult(response);
  }

  async authorize(params: {
    cardId: string;
    amountCents: number;
    currency: string;
    merchant: { name: string; domain: string; category: string };
  }): Promise<AuthorizationResult> {
    const response = await this.request<StripeAuthorizationResponse>('/v1/test_helpers/issuing/authorizations', {
      method: 'POST',
      body: formBody({
        card: params.cardId,
        amount: String(params.amountCents),
        currency: params.currency,
        'merchant_data[name]': params.merchant.name,
        'merchant_data[url]': params.merchant.domain,
        'merchant_data[category]': params.merchant.category,
      }),
    });

    const latestRequest = response.request_history?.at(-1);
    const approved = response.approved ?? latestRequest?.approved ?? (response.status === 'closed');

    return {
      id: response.id,
      approved,
      ...(approved ? {} : { declineReason: toDeclineReason(latestRequest?.reason) }),
    };
  }

  async capture(params: { authorizationId: string }): Promise<CaptureResult> {
    const response = await this.request<StripeCaptureResponse>(`/v1/test_helpers/issuing/authorizations/${params.authorizationId}/capture`, {
      method: 'POST',
      body: formBody({}),
    });

    return { id: response.id, status: 'closed' };
  }

  async getCard(cardId: string): Promise<CardResult> {
    const response = await this.request<StripeCardResponse>(`/v1/issuing/cards/${cardId}`, { method: 'GET' });

    return toCardResult(response);
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const response = await fetch(`${STRIPE_API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Stripe-Version': STRIPE_VERSION,
      },
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Stripe issuer request failed: ${response.status} ${body}`);
    }

    return (await response.json()) as T;
  }
}

function formBody(params: Record<string, string>): URLSearchParams {
  const body = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    body.set(key, value);
  }

  return body;
}

function toCardResult(card: StripeCardResponse): CardResult {
  return {
    id: card.id,
    last4: card.last4,
    brand: card.brand ?? 'visa',
    status: card.status,
    lifecycle_controls: {
      cancel_after: { payment_count: card.lifecycle_controls?.cancel_after?.payment_count ?? 1 },
    },
  };
}

function toDeclineReason(reason: string | null | undefined): AuthorizationResult['declineReason'] {
  if (reason === 'card_canceled') {
    return 'card_canceled';
  }

  if (reason === 'insufficient_funds') {
    return 'insufficient_funds';
  }

  return 'card_not_found';
}
