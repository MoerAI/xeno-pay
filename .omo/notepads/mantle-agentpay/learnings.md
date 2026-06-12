# Learnings — mantle-agentpay

## [2026-06-12] Session Start
- Stack: Bun workspaces, Hono+SQLite server, Next.js web, Foundry contracts, scripted agent CLI
- Chain: Mantle Sepolia chain 5003, RPC https://rpc.sepolia.mantle.xyz, viem `mantleSepoliaTestnet`
- Foundry: solc_version=0.8.23, evm_version=paris, deploy with --legacy
- Issuer: Mock primary (Stripe-shaped IssuerAdapter), Stripe stub env-switchable (ISSUER_PROVIDER=mock|stripe)
- Amounts: integer cents (USD), uint256 on-chain. Never floats.
- policyHash: canonical-JSON keccak256 in packages/shared ONLY — never reimplement
- Capability token: HMAC-SHA256 over mandateId.nonce with CAPABILITY_TOKEN_SECRET
- Error codes: mandate_not_found(404), mandate_already_spent(409), mandate_revoked(409), mandate_expired(410), amount_exceeds_mandate(422), policy_hash_mismatch(422), merchant_not_allowed(422), invalid_capability_token(401), issuer_declined(402)
- Evidence: .omo/evidence/task-{N}-{slug}.{ext}
- Secrets: .env only (gitignored); .env.example documents all vars

## [2026-06-12] Task 1 Shared Scaffold
- Created Bun workspace scaffold with @agentpay/shared as canonical source for policyHash and DTOs.
- Policy hash canonicalization lowercases userAddress and merchant allowlist entries, sorts merchant allowlist, serializes ordered tuple array, then viem keccak256(toBytes(json)).
- Added root @types/bun only for Bun test/typecheck declarations; shared runtime deps remain viem and dev TS only.

## [2026-06-12] Task 11 Dashboard Skeleton
- Dashboard fixtures should stay demo-only and use `NEXT_PUBLIC_USE_FIXTURES=1` for judged screenshots; the real `/mandates` fetch path currently returns an empty list on errors until T14 wires server data.
- Browser QA on port 3001 may be needed if another task already occupies port 3000; the required evidence remains `.omo/evidence/task-11-dashboard-states.png`.
