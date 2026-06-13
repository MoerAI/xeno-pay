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
- FORBIDDEN name: legacy Byreal skill label → always "RealClaw-compatible Mantle Skill"
- Catalog: usb-c-hub $42 / mech-keyboard $75 / sticker $3

## [2026-06-13] Gap 2 autonomous recovery loop
- Agent autonomous mode lives behind `--autonomous`; default/non-autonomous shop output and exit code behavior stays on the legacy branch.
- Pure recovery helpers exported from `apps/agent/src/shop.ts`: `selectStrategy`, `selectAlternativeItem`, `hasAttemptsRemaining`, plus reusable `attemptPayment` for POST `/agent/pay`.
- Recovery rules implemented deterministically: `amount_exceeds_mandate` adapts to the highest-price catalog item within mandate budget using a new idempotency key; fetch/network throws retry the same idempotency key; all other shared `ErrorCode` values stop with recommended action.
- Preflight uses `GET /mandates/:id`, requires `MandateStatus.Active`, and rejects locally expired mandates before any payment attempt.
- Verification: `bun test apps/agent` and `bun run typecheck` pass; after starting the local server, `bun run demo --fast` passes Demo A/B/C.

## [2026-06-13] Gap 3 business viability README section
- Added README Why This Matters section after What It Does for 사업 가능성 judging.
- Covered problem, differentiator, target buyers, candidate revenue models, and Mantle fit without market size claims.
- Kept Limitations (Honest) unchanged and avoided production-ready claims.

## [2026-06-13] Mantle Sepolia deployment
- AgentPaymentMandate deployed to 0x9824872b93D56D43FdB9D90b184948476E3987a3 on Mantle Sepolia chain 5003.
- Deployment tx 0xa69506e2edfeb75f8e59e58837d59ef7c2f6635b9c7df88a93c7e4c63dd3ea44, block 39894465; verified with eth_getCode returning non-empty bytecode.
- Foundry v1.7.1 active after foundryup; deployment used forge script with --legacy.

## [2026-06-13] Gap 4 RealClaw skill and JSON CLI
- Agent CLI now supports `mandate-status --mandate <id> --json` using `GET /mandates/:id`; JSON stdout includes id, status, statusCode, maxAmountCents, merchantAllowlist, and expiresAt.
- `shop --json` keeps narration on stderr and writes approved/rejected result envelopes to stdout for both normal and autonomous modes.
- Added `skills/agentpay-cli` as a RealClaw-compatible Mantle Skill with capability-token rules, user-confirmation guardrails, full tx hash evidence requirements, and local Bun CLI examples.

## [2026-06-13] Gap 5 Demo D autonomous recovery
- Demo D now creates its own $50 mandate, confirms it with the demo mock tx hash, rejects mech-keyboard at $75 with amount_exceeds_mandate, then adapts to usb-c-hub at $42 and verifies the mandate is Spent.
- The demo scoreboard now tracks A/B/C/D independently so Demo D failures do not hide A/B/C results.

## [2026-06-13] Gap 7 criteria mapping README
- README now has a RealClaw Integration (Expansion Track) section before Limitations, with the official Mantle-compatible Skills path, `npx skills add https://github.com/MoerAI/xeno-pay`, and an honest invite-only beta note.
- README Judging Criteria Mapping covers all 9 hackathon criteria with 기준, 우리의 답, and 증빙(커맨드/링크/파일).
- `.omo/evidence/gap-6-live-tx-hashes.json` was not present during the update, so criteria row 9 points to gap-6 evidence as the placeholder.
- Demo D is documented as the autonomous recovery story: $75 request rejected, mandate limit queried, $42 alternative selected, approved without human intervention.

## [2026-06-13] Gap 6 live Mantle tx verification
- Server live mode now loads the repo-root .env before reading Bun.env, so /health reports contract 0x9824872b93D56D43FdB9D90b184948476E3987a3 even when started with bun run --cwd apps/server dev.
- In live mode, scripts/demo.ts creates real on-chain mandates before confirming local drafts; Demo A and Demo D assert non-zero markSpent mantleTxHash values.
- Verified Demo A tx 0x519902b1d4883f4096add51d72cd47536f4d662f0ab8655eb9ba40230c17fe7d in block 39895272 and Demo D tx 0xaff44270da9b6723034cb53f104bef611809fb8df01cb2c532b96ba337b572f6 in block 39895279 via eth_getTransactionReceipt status 0x1 to the deployed contract.

## [2026-06-13] Gap 8 skill invocation + submission checklist
- Result summary: SKILL.md transcript completed from mandate-status to approved shop receipt to Spent status, and final submission checklist passed typecheck, server tests (23), agent tests (13), contract tests (13), DB reset/restart, demo A/B/C/D, key leak check, forbidden-name grep, MantleScan HTTP 200, and contract address match.
- Defects found/fixed: CLI now honors `AGENTPAY_API_URL`; skill/catalog merchant mismatch fixed to `agentpay-demo`; setup API accepts the mandated create/confirm curl shape; demo-hash-confirmed local mandates skip live on-chain writes; stale forbidden-name references removed from docs/evidence text.
- SKILL.md strengthened: yes, merchant allowlist guidance now matches the CLI demo merchant. No remaining status -> shop -> receipt flow gaps found after fixes.
