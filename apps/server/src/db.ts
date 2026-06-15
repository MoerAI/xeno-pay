import { Database } from 'bun:sqlite';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

export const db = new Database(resolve(import.meta.dir, '../agentpay.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet_address TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  brand TEXT,
  last4 TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS mandates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_id INTEGER NOT NULL DEFAULT 5003,
  contract_address TEXT,
  onchain_mandate_id INTEGER,
  user_address TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  policy_hash TEXT NOT NULL,
  payment_ref_hash TEXT NOT NULL,
  max_amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  merchant_allowlist_json TEXT NOT NULL DEFAULT '[]',
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  capability_token_hash TEXT,
  created_tx_hash TEXT,
  spent_tx_hash TEXT,
  nonce TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS payment_executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mandate_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  provider_auth_id TEXT,
  provider_card_id TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  merchant_domain TEXT,
  cart_hash TEXT,
  receipt_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error_code TEXT,
  onchain_tx_hash TEXT,
  idempotency_key TEXT UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (mandate_id) REFERENCES mandates(id)
);

UPDATE payment_executions
SET status = 'needs_review'
WHERE status IN ('pending', 'approved')
  AND id NOT IN (
    SELECT COALESCE(
      (SELECT id FROM payment_executions pe2
       WHERE pe2.mandate_id = payment_executions.mandate_id AND pe2.status = 'approved'
       ORDER BY pe2.id DESC LIMIT 1),
      (SELECT id FROM payment_executions pe3
       WHERE pe3.mandate_id = payment_executions.mandate_id AND pe3.status = 'pending'
       ORDER BY pe3.id DESC LIMIT 1)
    )
    FROM payment_executions
    WHERE status IN ('pending', 'approved')
    GROUP BY mandate_id
  );

CREATE UNIQUE INDEX IF NOT EXISTS payment_executions_one_active_per_mandate
ON payment_executions(mandate_id) WHERE status IN ('pending','approved');
`);

const issuerSchema = resolve(import.meta.dir, './issuer/schema.sql');
if (existsSync(issuerSchema)) {
  db.exec(readFileSync(issuerSchema, 'utf-8'));
}
