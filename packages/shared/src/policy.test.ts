import { describe, expect, test } from 'bun:test';
import { computePolicyHash, maskCard, type PolicyDocument } from './policy';

const policy: PolicyDocument = {
  version: 1,
  userAddress: '0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD',
  agentId: 'shopping-agent',
  maxAmountCents: 5000,
  currency: 'USD',
  merchantAllowlist: ['store.example', 'merchant.example'],
  expiresAt: 1_735_689_600,
  nonce: 'nonce-1',
};

describe('policy helpers', () => {
  test('same PolicyDocument produces the same hash', () => {
    expect(computePolicyHash(policy)).toBe(computePolicyHash(policy));
  });

  test('key-order-shuffled input produces the same hash', () => {
    const shuffled: PolicyDocument = {
      nonce: policy.nonce,
      expiresAt: policy.expiresAt,
      merchantAllowlist: policy.merchantAllowlist,
      currency: policy.currency,
      maxAmountCents: policy.maxAmountCents,
      agentId: policy.agentId,
      userAddress: policy.userAddress,
      version: policy.version,
    };

    expect(computePolicyHash(shuffled)).toBe(computePolicyHash(policy));
  });

  test('merchantAllowlist order does not affect hash', () => {
    const reordered: PolicyDocument = {
      ...policy,
      merchantAllowlist: [...policy.merchantAllowlist].reverse(),
    };

    expect(computePolicyHash(reordered)).toBe(computePolicyHash(policy));
  });

  test('changing any field changes the hash', () => {
    const changed: PolicyDocument = { ...policy, maxAmountCents: 5001 };

    expect(computePolicyHash(changed)).not.toBe(computePolicyHash(policy));
  });

  test('maskCard returns virtual card display string', () => {
    expect(maskCard('1234')).toBe('virtual_card_****1234');
  });
});
