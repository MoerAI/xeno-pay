import { describe, expect, test } from 'bun:test';
import {
  decodeAuthorization,
  decodeChallenge,
  decodeReceipt,
  encodeAuthorization,
  encodeChallenge,
  encodeReceipt,
  type PaymentAuthorization,
  type PaymentChallenge,
  type PaymentReceipt,
} from './negotiation';

const merchant = { domain: 'agentpay-demo', name: 'AgentPay Demo Store', category: 'electronics' };

describe('payment negotiation codecs', () => {
  test('round-trips payment challenges', () => {
    const challenge: PaymentChallenge = {
      version: 1,
      resource: 'https://agentpay.example/checkout/123',
      accepts: [
        {
          offerId: 'offer_123',
          amountCents: 4200,
          currency: 'USD',
          merchant,
          description: 'USB-C Hub',
          resource: 'https://agentpay.example/checkout/123',
        },
      ],
      reason: 'Payment authorization required',
    };

    expect(decodeChallenge(encodeChallenge(challenge))).toEqual(challenge);
  });

  test('round-trips payment authorizations', () => {
    const authorization: PaymentAuthorization = {
      version: 1,
      offerId: 'offer_123',
      mandateId: 7,
      capabilityToken: 'capability-token-123',
      amountCents: 4200,
      merchant,
      cartHash: `0x${'ab'.repeat(32)}`,
      idempotencyKey: 'idem_123',
    };

    expect(decodeAuthorization(encodeAuthorization(authorization))).toEqual(authorization);
  });

  test('round-trips payment receipts', () => {
    const receipt: PaymentReceipt = {
      version: 1,
      status: 'settled',
      receiptHash: `0x${'cd'.repeat(32)}`,
      mantleTxHash: `0x${'ef'.repeat(32)}`,
      amountCents: 4200,
    };

    expect(decodeReceipt(encodeReceipt(receipt))).toEqual(receipt);
  });

  test('round-trips challenges with non-Latin-1 (Unicode) offer text', () => {
    const challenge: PaymentChallenge = {
      version: 1,
      resource: 'https://agentpay.example/checkout/k1',
      accepts: [
        {
          offerId: 'offer_k1',
          amountCents: 2500,
          currency: 'USD',
          merchant: { domain: 'agentpay-demo', name: '한국상점', category: '전자제품' },
          description: '프리미엄 데이터 ☕ café',
          resource: 'https://agentpay.example/checkout/k1',
        },
      ],
      reason: '결제 승인이 필요합니다',
    };

    expect(() => encodeChallenge(challenge)).not.toThrow();
    expect(decodeChallenge(encodeChallenge(challenge))).toEqual(challenge);
  });

  test('round-trips authorizations with non-Latin-1 (Unicode) merchant name', () => {
    const authorization: PaymentAuthorization = {
      version: 1,
      offerId: 'offer_k1',
      mandateId: 7,
      capabilityToken: 'capability-token-123',
      amountCents: 2500,
      merchant: { domain: 'agentpay-demo', name: '한국상점 ☕', category: '전자제품' },
      cartHash: `0x${'ab'.repeat(32)}`,
      idempotencyKey: 'idem_123',
    };

    expect(() => encodeAuthorization(authorization)).not.toThrow();
    expect(decodeAuthorization(encodeAuthorization(authorization))).toEqual(authorization);
  });

  test('returns null for authorization with a non-32-byte cartHash', () => {
    const encoded = encodeAuthorization({
      version: 1,
      offerId: 'offer_123',
      mandateId: 7,
      capabilityToken: 'capability-token-123',
      amountCents: 4200,
      merchant,
      cartHash: '0x',
      idempotencyKey: 'idem_123',
    });

    expect(decodeAuthorization(encoded)).toBeNull();
  });

  test('returns null for receipt with a non-32-byte hash', () => {
    const encoded = encodeReceipt({
      version: 1,
      status: 'settled',
      receiptHash: '0xabc',
      mantleTxHash: `0x${'ef'.repeat(32)}`,
      amountCents: 4200,
    });

    expect(decodeReceipt(encoded)).toBeNull();
  });

  test('returns null for malformed challenge input', () => {
    expect(() => decodeChallenge('not-base64-@@@')).not.toThrow();
    expect(decodeChallenge('not-base64-@@@')).toBeNull();
  });

  test('returns null for wrong challenge shape', () => {
    const wrongShape = btoa(JSON.stringify({}));

    expect(() => decodeChallenge(wrongShape)).not.toThrow();
    expect(decodeChallenge(wrongShape)).toBeNull();
  });
});
