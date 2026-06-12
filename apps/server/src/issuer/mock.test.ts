import { beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';

import { getIssuer } from './index';
import { MockIssuer } from './mock';

describe('MockIssuer', () => {
  let db: Database;
  let issuer: MockIssuer;

  beforeEach(() => {
    db = new Database(':memory:');
    const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf-8');
    for (const statement of schema.split(';').map((value) => value.trim()).filter(Boolean)) {
      db.query(statement).run();
    }
    issuer = new MockIssuer(db);
  });

  it('creates a one-time card with correct shape', async () => {
    const cardholder = await issuer.createCardholder({ name: 'Test', email: 'test@example.com' });
    const card = await issuer.createOneTimeCard({ cardholderId: cardholder.id, currency: 'usd', maxAmountCents: 5000 });

    expect(card.id).toStartWith('ic_mock_');
    expect(card.status).toBe('active');
    expect(card.last4).toMatch(/^\d{4}$/);
    expect(card.lifecycle_controls.cancel_after.payment_count).toBe(1);
    expect((card as any).number).toBeUndefined();
    expect((card as any).pan).toBeUndefined();
    expect((card as any).cvv).toBeUndefined();
  });

  it('card is canceled after exactly one captured payment', async () => {
    const cardholder = await issuer.createCardholder({ name: 'Test', email: 'test@example.com' });
    const card = await issuer.createOneTimeCard({ cardholderId: cardholder.id, currency: 'usd', maxAmountCents: 5000 });
    const authorization = await issuer.authorize({
      cardId: card.id,
      amountCents: 4200,
      currency: 'usd',
      merchant: { name: 'Shop', domain: 'shop.example.com', category: 'retail' },
    });

    expect(authorization.approved).toBe(true);
    await issuer.capture({ authorizationId: authorization.id });

    const updated = await issuer.getCard(card.id);
    expect(updated.status).toBe('canceled');
  });

  it('second authorization on canceled card is declined', async () => {
    const cardholder = await issuer.createCardholder({ name: 'Test', email: 'test@example.com' });
    const card = await issuer.createOneTimeCard({ cardholderId: cardholder.id, currency: 'usd', maxAmountCents: 5000 });
    const firstAuthorization = await issuer.authorize({
      cardId: card.id,
      amountCents: 4200,
      currency: 'usd',
      merchant: { name: 'Shop', domain: 'shop.example.com', category: 'retail' },
    });
    await issuer.capture({ authorizationId: firstAuthorization.id });

    const secondAuthorization = await issuer.authorize({
      cardId: card.id,
      amountCents: 100,
      currency: 'usd',
      merchant: { name: 'Shop', domain: 'shop.example.com', category: 'retail' },
    });

    expect(secondAuthorization.approved).toBe(false);
    expect(secondAuthorization.declineReason).toBe('card_canceled');
  });

  it('over-amount authorization is declined', async () => {
    const cardholder = await issuer.createCardholder({ name: 'Test', email: 'test@example.com' });
    const card = await issuer.createOneTimeCard({ cardholderId: cardholder.id, currency: 'usd', maxAmountCents: 5000 });

    const authorization = await issuer.authorize({
      cardId: card.id,
      amountCents: 9999,
      currency: 'usd',
      merchant: { name: 'Shop', domain: 'shop.example.com', category: 'retail' },
    });

    expect(authorization.approved).toBe(false);
    expect(authorization.declineReason).toBe('insufficient_funds');
  });

  it('missing card authorization is declined', async () => {
    const authorization = await issuer.authorize({
      cardId: 'ic_mock_missing',
      amountCents: 100,
      currency: 'usd',
      merchant: { name: 'Shop', domain: 'shop.example.com', category: 'retail' },
    });

    expect(authorization.approved).toBe(false);
    expect(authorization.declineReason).toBe('card_not_found');
  });

  it('factory creates mock issuer and rejects unavailable providers', () => {
    expect(getIssuer('mock', db)).toBeInstanceOf(MockIssuer);
    expect(getIssuer('', db)).toBeInstanceOf(MockIssuer);
    expect(() => getIssuer('stripe', db)).toThrow('StripeIssuerUnavailable');
    expect(() => getIssuer('unknown', db)).toThrow('Unknown issuer provider: unknown');
  });
});
