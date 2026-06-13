# Learnings — hackathon-gap-closure

## [2026-06-13] Inherited from mantle-agentpay
- Stack: Bun workspaces, Hono+SQLite server, Next.js web, Foundry contracts, scripted agent CLI
- Chain: Mantle Sepolia chain 5003, RPC https://rpc.sepolia.mantle.xyz
- Foundry: solc 0.8.23, evm_version=paris, deploy with --legacy flag
- Amounts: integer cents (USD), uint256 on-chain. Never floats.
- policyHash: canonical-JSON keccak256 in packages/shared ONLY
- Capability token: HMAC-SHA256 over mandateId.nonce with CAPABILITY_TOKEN_SECRET
- capabilityToken shown ONCE at mandate creation — never stored, never logged
- Error codes (9 total): mandate_not_found(404), mandate_already_spent(409), mandate_revoked(409), mandate_expired(410), amount_exceeds_mandate(422), policy_hash_mismatch(422), merchant_not_allowed(422), invalid_capability_token(401), issuer_declined(402)
- Wallet: burner 0x0ef354361635828e1396AD93dCDEbbA20ee57Dfc — 50 MNT on Mantle Sepolia
- .env created, gitignored confirmed, key↔address verified
- Agent current state: shop.ts:59-85 single fetch, no retry/adapt
- Recoverable errors: amount_exceeds_mandate(422) → adapt item + new idempotencyKey
- Non-recoverable: mandate_already_spent/revoked/expired, invalid_capability_token, mandate_not_found, policy_hash_mismatch, merchant_not_allowed, issuer_declined
- RealClaw skill format: YAML frontmatter name/description/metadata.openclaw.requires.bins/install
- FORBIDDEN name: "Byreal Agent Skill" → always "RealClaw-compatible Mantle Skill"
- Catalog: usb-c-hub $42 / mech-keyboard $75 / sticker $3

## [2026-06-13] Gap 3 business viability README section
- Added README Why This Matters section after What It Does for 사업 가능성 judging.
- Covered problem, differentiator, target buyers, candidate revenue models, and Mantle fit without market size claims.
- Kept Limitations (Honest) unchanged and avoided production-ready claims.
