import type { Database } from 'bun:sqlite';

import type { AuthorizationResult, CaptureResult, CardResult, CardholderResult, IssuerAdapter } from './types';

interface IssuerCardRow {
  id: string;
  cardholder_id: string;
  last4: string;
  status: 'active' | 'canceled';
  max_amount_cents: number;
  payment_count: number;
}

interface IssuerAuthorizationRow {
  id: string;
  card_id: string;
  amount_cents: number;
  currency: string;
  merchant_domain: string;
  approved: number;
  decline_reason: string | null;
  captured: number;
}

export class MockIssuer implements IssuerAdapter {
  constructor(private readonly db: Database) {}

  async createCardholder(_params: { name: string; email: string }): Promise<CardholderResult> {
    return { id: `ich_mock_${randomId()}`, status: 'active' };
  }

  async createOneTimeCard(params: { cardholderId: string; currency: string; maxAmountCents: number }): Promise<CardResult> {
    const id = `ic_mock_${randomId()}`;
    const last4 = randomLast4();

    this.db
      .query('INSERT INTO issuer_cards (id, cardholder_id, last4, status, max_amount_cents) VALUES ($id, $cardholderId, $last4, $status, $maxAmountCents)')
      .run({
        $id: id,
        $cardholderId: params.cardholderId,
        $last4: last4,
        $status: 'active',
        $maxAmountCents: params.maxAmountCents,
      });

    return toCardResult({
      id,
      cardholder_id: params.cardholderId,
      last4,
      status: 'active',
      max_amount_cents: params.maxAmountCents,
      payment_count: 0,
    });
  }

  async authorize(params: {
    cardId: string;
    amountCents: number;
    currency: string;
    merchant: { name: string; domain: string; category: string };
  }): Promise<AuthorizationResult> {
    const id = `iauth_mock_${randomId()}`;
    const card = this.db.query<IssuerCardRow, [string]>('SELECT * FROM issuer_cards WHERE id = ?').get(params.cardId);

    if (!card) {
      return { id, approved: false, declineReason: 'card_not_found' };
    }

    if (card.status === 'canceled') {
      return { id, approved: false, declineReason: 'card_canceled' };
    }

    if (params.amountCents > card.max_amount_cents) {
      return { id, approved: false, declineReason: 'insufficient_funds' };
    }

    this.db
      .query(
        'INSERT INTO issuer_authorizations (id, card_id, amount_cents, currency, merchant_domain, approved) VALUES ($id, $cardId, $amountCents, $currency, $merchantDomain, $approved)',
      )
      .run({
        $id: id,
        $cardId: params.cardId,
        $amountCents: params.amountCents,
        $currency: params.currency,
        $merchantDomain: params.merchant.domain,
        $approved: 1,
      });

    return { id, approved: true };
  }

  async capture(params: { authorizationId: string }): Promise<CaptureResult> {
    const authorization = this.db
      .query<IssuerAuthorizationRow, [string]>('SELECT * FROM issuer_authorizations WHERE id = ?')
      .get(params.authorizationId);

    if (!authorization) {
      throw new Error(`Authorization not found: ${params.authorizationId}`);
    }

    this.db.query('UPDATE issuer_cards SET payment_count = payment_count + 1 WHERE id = ?').run(authorization.card_id);
    const card = this.db.query<IssuerCardRow, [string]>('SELECT * FROM issuer_cards WHERE id = ?').get(authorization.card_id);

    if (card && card.payment_count >= 1) {
      this.db.query("UPDATE issuer_cards SET status = 'canceled' WHERE id = ?").run(authorization.card_id);
    }

    this.db.query('UPDATE issuer_authorizations SET captured = 1 WHERE id = ?').run(params.authorizationId);

    return { id: params.authorizationId, status: 'closed' };
  }

  async getCard(cardId: string): Promise<CardResult> {
    const card = this.db.query<IssuerCardRow, [string]>('SELECT * FROM issuer_cards WHERE id = ?').get(cardId);

    if (!card) {
      throw new Error(`Card not found: ${cardId}`);
    }

    return toCardResult(card);
  }
}

function toCardResult(card: IssuerCardRow): CardResult {
  return {
    id: card.id,
    last4: card.last4,
    brand: 'visa',
    status: card.status,
    lifecycle_controls: {
      cancel_after: { payment_count: 1 },
    },
  };
}

function randomId(): string {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 24);
}

function randomLast4(): string {
  return String(Math.floor(Math.random() * 10000)).padStart(4, '0');
}
