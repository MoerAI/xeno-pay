import { keccak256, toBytes } from 'viem';

export type PolicyDocument = {
  version: 1;
  userAddress: string;
  agentId: string;
  maxAmountCents: number;
  currency: 'USD';
  merchantAllowlist: string[];
  expiresAt: number;
  nonce: string;
};

export function computePolicyHash(doc: PolicyDocument): `0x${string}` {
  const canonicalTuple = [
    doc.version,
    doc.userAddress.toLowerCase(),
    doc.agentId,
    doc.maxAmountCents,
    doc.currency,
    [...doc.merchantAllowlist].map((merchant) => merchant.toLowerCase()).sort(),
    doc.expiresAt,
    doc.nonce,
  ];

  return keccak256(toBytes(JSON.stringify(canonicalTuple)));
}

export function maskCard(last4: string): string {
  return `virtual_card_****${last4}`;
}
