CREATE TABLE IF NOT EXISTS issuer_cards (
  id TEXT PRIMARY KEY,
  cardholder_id TEXT NOT NULL,
  last4 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  max_amount_cents INTEGER NOT NULL,
  payment_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS issuer_authorizations (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  merchant_domain TEXT NOT NULL,
  approved INTEGER NOT NULL,
  decline_reason TEXT,
  captured INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (card_id) REFERENCES issuer_cards(id)
);
