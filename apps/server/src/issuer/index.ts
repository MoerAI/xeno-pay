import { MockIssuer } from './mock';
import type { IssuerAdapter } from './types';

export function getIssuer(provider: string, db?: ConstructorParameters<typeof MockIssuer>[0]): IssuerAdapter {
  if (provider === 'mock' || !provider) {
    if (!db) {
      throw new Error('MockIssuerUnavailable: Database required');
    }

    return new MockIssuer(db);
  }

  if (provider === 'stripe') {
    throw new Error('StripeIssuerUnavailable: STRIPE_SECRET_KEY required. Set ISSUER_PROVIDER=mock for demo.');
  }

  throw new Error(`Unknown issuer provider: ${provider}`);
}
