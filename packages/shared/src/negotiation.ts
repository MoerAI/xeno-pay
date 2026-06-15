export type MandateOffer = {
  offerId: string;
  amountCents: number;
  currency: 'USD';
  merchant: { domain: string; name: string; category: string };
  description: string;
  resource: string;
};

export type PaymentChallenge = {
  version: 1;
  resource: string;
  accepts: MandateOffer[];
  reason: string;
};

export type PaymentAuthorization = {
  version: 1;
  offerId: string;
  mandateId: number;
  capabilityToken: string;
  amountCents: number;
  merchant: { domain: string; name: string; category: string };
  cartHash: `0x${string}`;
  idempotencyKey: string;
};

export type PaymentReceipt = {
  version: 1;
  status: 'settled';
  receiptHash: `0x${string}`;
  mantleTxHash: `0x${string}`;
  amountCents: number;
};

const encodeJson = (value: unknown): string => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

const decodeJson = (value: string): unknown | null => {
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const isInteger = (value: unknown): value is number => Number.isInteger(value);

const hashPattern = /^0x[0-9a-fA-F]{64}$/;

const isHash = (value: unknown): value is `0x${string}` => isString(value) && hashPattern.test(value);

const isMerchant = (value: unknown): value is MandateOffer['merchant'] =>
  isRecord(value) &&
  isString(value.domain) &&
  isString(value.name) &&
  isString(value.category);

const isMandateOffer = (value: unknown): value is MandateOffer =>
  isRecord(value) &&
  isString(value.offerId) &&
  isInteger(value.amountCents) &&
  value.currency === 'USD' &&
  isMerchant(value.merchant) &&
  isString(value.description) &&
  isString(value.resource);

const isPaymentChallenge = (value: unknown): value is PaymentChallenge =>
  isRecord(value) &&
  value.version === 1 &&
  isString(value.resource) &&
  Array.isArray(value.accepts) &&
  value.accepts.every(isMandateOffer) &&
  isString(value.reason);

const isPaymentAuthorization = (value: unknown): value is PaymentAuthorization =>
  isRecord(value) &&
  value.version === 1 &&
  isString(value.offerId) &&
  isInteger(value.mandateId) &&
  isString(value.capabilityToken) &&
  isInteger(value.amountCents) &&
  isMerchant(value.merchant) &&
  isHash(value.cartHash) &&
  isString(value.idempotencyKey);

const isPaymentReceipt = (value: unknown): value is PaymentReceipt =>
  isRecord(value) &&
  value.version === 1 &&
  value.status === 'settled' &&
  isHash(value.receiptHash) &&
  isHash(value.mantleTxHash) &&
  isInteger(value.amountCents);

export const encodeChallenge = (challenge: PaymentChallenge): string => encodeJson(challenge);

export const decodeChallenge = (value: string): PaymentChallenge | null => {
  const decoded = decodeJson(value);
  return isPaymentChallenge(decoded) ? decoded : null;
};

export const encodeAuthorization = (authorization: PaymentAuthorization): string => encodeJson(authorization);

export const decodeAuthorization = (value: string): PaymentAuthorization | null => {
  const decoded = decodeJson(value);
  return isPaymentAuthorization(decoded) ? decoded : null;
};

export const encodeReceipt = (receipt: PaymentReceipt): string => encodeJson(receipt);

export const decodeReceipt = (value: string): PaymentReceipt | null => {
  const decoded = decodeJson(value);
  return isPaymentReceipt(decoded) ? decoded : null;
};
