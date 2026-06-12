import { resolve } from 'path';

const rootEnv = resolve(import.meta.dir, '../../../.env');
void rootEnv;

const required = ['EXECUTOR_PRIVATE_KEY'] as const;

for (const key of required) {
  if (!Bun.env[key]) {
    console.error(`Missing required env var: ${key}`);
  }
}

export const env = {
  PORT: parseInt(Bun.env.SERVER_PORT ?? '4242'),
  MANTLE_RPC: Bun.env.MANTLE_SEPOLIA_RPC_URL ?? 'https://rpc.sepolia.mantle.xyz',
  CONTRACT_ADDRESS: (Bun.env.CONTRACT_ADDRESS ?? null) as `0x${string}` | null,
  EXECUTOR_PRIVATE_KEY: (Bun.env.EXECUTOR_PRIVATE_KEY ?? null) as `0x${string}` | null,
  EXECUTOR_ADDRESS: (Bun.env.EXECUTOR_ADDRESS ?? null) as `0x${string}` | null,
  CAPABILITY_TOKEN_SECRET: (() => {
    const secret = Bun.env.CAPABILITY_TOKEN_SECRET;
    if (!secret) {
      console.warn('[SECURITY] CAPABILITY_TOKEN_SECRET not set — using insecure dev default. Set this in production.');
      return 'dev-secret-change-me';
    }
    return secret;
  })(),
  ISSUER_PROVIDER: Bun.env.ISSUER_PROVIDER ?? 'mock',
  STRIPE_SECRET_KEY: Bun.env.STRIPE_SECRET_KEY ?? null,
};
