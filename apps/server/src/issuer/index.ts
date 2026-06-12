import { MockIssuer } from './mock';
import { StripeIssuer } from './stripe';
import type { IssuerAdapter } from './types';

export function getIssuer(provider: string, db?: ConstructorParameters<typeof MockIssuer>[0], stripeSecretKey: string | null | undefined = Bun.env.STRIPE_SECRET_KEY): IssuerAdapter {
  if (provider === 'mock' || !provider) {
    if (!db) {
      throw new Error('MockIssuerUnavailable: Database required');
    }

    return new MockIssuer(db);
  }

  if (provider === 'stripe') {
    return new StripeIssuer(stripeSecretKey);
  }

  throw new Error(`Unknown issuer provider: ${provider}`);
}
