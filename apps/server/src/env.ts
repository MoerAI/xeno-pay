import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

const rootEnv = resolve(import.meta.dir, '../../../.env');

function unquoteEnvValue(value: string): string {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function loadRootEnv(path: string): void {
  if (!existsSync(path)) return;

  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;

    const key = trimmed.slice(0, separator).trim();
    if (!key || Bun.env[key]) continue;

    Bun.env[key] = unquoteEnvValue(trimmed.slice(separator + 1).trim());
  }
}

if (Bun.env.NODE_ENV !== 'test') {
  loadRootEnv(rootEnv);
}

const required = ['EXECUTOR_PRIVATE_KEY'] as const;
const isTest = Bun.env.NODE_ENV === 'test';

for (const key of isTest ? [] : required) {
  if (!Bun.env[key]) {
    console.error(`Missing required env var: ${key}`);
  }
}

export const env = {
  PORT: parseInt(Bun.env.SERVER_PORT ?? '4242'),
  MANTLE_RPC: Bun.env.MANTLE_SEPOLIA_RPC_URL ?? 'https://rpc.sepolia.mantle.xyz',
  CONTRACT_ADDRESS: (isTest ? null : (Bun.env.CONTRACT_ADDRESS ?? null)) as `0x${string}` | null,
  EXECUTOR_PRIVATE_KEY: (isTest ? null : (Bun.env.EXECUTOR_PRIVATE_KEY ?? null)) as `0x${string}` | null,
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
