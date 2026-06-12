# Mantle AgentPay — One-Time Payment Mandates for AI Agents (Hackathon MVP)

## TL;DR

> **Quick Summary**: Build "Mantle AgentPay" in the empty `xeno-pay` repo: a user creates a ONE-TIME payment mandate on Mantle Sepolia; an AI agent (which never sees card data) submits a payment request; a Payment Orchestrator validates against the on-chain mandate + deterministic policy engine, executes payment via a Stripe-shaped Mock Issuer (one-time virtual card, auto-canceled after 1 payment), and writes a spent/failed receipt back on-chain. Demo: normal payment / over-limit decline / reuse decline.
>
> **Deliverables**:
> - `AgentPaymentMandate.sol` deployed on Mantle Sepolia (chain 5003) with Foundry TDD test suite
> - Hono + SQLite Payment Orchestrator (policy engine, mandate API, /agent/pay, on-chain receipts)
> - Mock Issuer implementing Stripe Issuing API shapes behind an `IssuerAdapter` interface (Stripe adapter stub, env-switchable)
> - Next.js web app: wallet connect, mandate creation, receipt dashboard with explorer links
> - Scripted demo agent CLI + repeatable 3-scenario demo script (A: pay, B: over-limit, C: reuse-blocked)
>
> **Estimated Effort**: Large (hackathon-compressed, ~4 days to 2026-06-15 deadline)
> **Parallel Execution**: YES — 5 waves + final verification wave
> **Critical Path**: Task 1 → Task 5 → Task 8 → Task 12 → Task 13 → Task 15 → F1-F4

---

## Context

### Original Request
User is entering the Mantle Turing Test Hackathon 2026 (Agentic Economy track, Phase II ends 2026-06-15 — **~4 days from plan date**). Product: AI agents cannot be trusted with credit card data, so users grant a ONE-TIME payment authorization on Mantle; the card details stay hidden; after one use the payment instrument is dead. User reviewed three implementation models in a detailed PRD and selected **Model 1: One-time virtual card Issuing model**, asking to verify feasibility and produce the implementation plan.

### Interview Summary
**Key Discussions**:
- Model 1 selected: on-chain mandate + one-time virtual card execution; card data never touches agent/LLM/chain
- Timeline forces demo-first ruthless MVP; UI/UX matters (hackathon judging criterion)
- All decisions recorded in `.omo/drafts/mantle-agentpay.md` (research + defaults)

**Research Findings** (librarian agents, 2026-06-11):
- **Stripe Issuing verdict: PARTIAL.** Full one-time-card flow works in Stripe test mode (`lifecycle_controls[cancel_after][payment_count]=1`, test helpers `POST /v1/test_helpers/issuing/authorizations` + `/:id/capture`, real-time auth webhook `issuing_authorization.request` with 2s sync response, test top-up funding required). BUT: Korea is NOT in Issuing availability (US/UK/EEA only), and test-mode cards CANNOT pay real external merchants. → **Mock Issuer is the primary execution layer**, shaped exactly like Stripe's API so a real Stripe adapter can be swapped in via `ISSUER_PROVIDER=stripe` later.
- **Mantle Sepolia: no blockers.** Chain 5003, RPC `https://rpc.sepolia.mantle.xyz` (fallbacks: drpc/ankr), explorer `https://sepolia.mantlescan.xyz/`, faucet `https://faucet.sepolia.mantle.xyz/`, viem built-in `mantleSepoliaTestnet`, Foundry config `solc_version=0.8.23` + `evm_version=paris`, deploy with `--legacy` on latest Foundry.

### Metis Review
**Identified Gaps** (addressed):
- policyHash canonicalization → canonical-JSON keccak256 spec lives in `packages/shared`, used by server AND web; contract only stores/compares bytes32 (Task 1)
- Executor key management → `.env` `EXECUTOR_PRIVATE_KEY`, demo-only, never committed (Task 5)
- Faucet MNT needs human captcha → funded deployer wallet is a **PRECONDITION** (user-provided `.env`), never an acceptance criterion (Task 3)
- Amounts → integer cents (USD) everywhere, `uint256` on-chain
- Reuse-block enforced at BOTH contract (status machine) and backend (idempotent execution records)
- Mock issuer authorization is in-process (no real webhook); Stripe adapter stub documents the webhook route requirement
- Demo reset command for repeatable demos (Task 15)
- Agent capability token = HMAC-signed token issued at mandate creation (no OAuth complexity)

---

## Work Objectives

### Core Objective
Ship a demoable, Mantle-Sepolia-deployed agent payment system proving: **one-time on-chain mandate → card-data-free agent payment → on-chain spent receipt → reuse impossible.**

### Concrete Deliverables
- `packages/contracts/src/AgentPaymentMandate.sol` + tests + deployed address on Mantle Sepolia
- `apps/server` — Hono Payment Orchestrator: `POST /mandates`, `GET /mandates/:id`, `POST /agent/pay`, policy engine, IssuerAdapter (mock + stripe stub), viem executor writing `markSpent`/`markFailed`
- `apps/web` — Next.js: wallet connect (Mantle Sepolia), mandate creation form, receipt dashboard
- `apps/agent` — scripted TS CLI agent calling `/agent/pay`
- `packages/shared` — types, DTOs, canonical policyHash util
- `scripts/demo.sh` (or bun script) — seeded, repeatable Demo A/B/C + reset
- README with architecture diagram, demo instructions, deployed contract address

### Definition of Done
- [ ] `forge test` passes in `packages/contracts` (all mandate lifecycle + guard tests)
- [ ] Contract deployed to Mantle Sepolia; `cast call <addr> "nextMandateId()(uint256)" --rpc-url https://rpc.sepolia.mantle.xyz` returns successfully
- [ ] Demo A: agent pays $42 against $50 mandate → 200 approved + `MandateSpent` event on-chain
- [ ] Demo B: agent requests $75 against $50 mandate → 422 `amount_exceeds_mandate`, mandate stays Active
- [ ] Demo C: agent reuses spent mandate → 409 `mandate_already_spent`
- [ ] `grep -ri` for card numbers/CVV patterns across repo, DB, and server logs → zero hits

### Must Have
- One-time semantics enforced on-chain (`Spent` status blocks `markSpent` re-entry) AND in backend
- Agent payload NEVER contains card data or issuer/PSP references — capability token only
- policyHash recomputed server-side and compared to on-chain value before execution
- Deterministic policy engine (LLM/agent output is never an authorization basis)
- All on-chain writes surfaced in UI with explorer links (`https://sepolia.mantlescan.xyz/tx/<hash>`)
- Masked payment instrument display (`virtual_card_****1234`) only

### Must NOT Have (Guardrails)
- NO raw PAN/expiry/CVV anywhere: not in code, DB schema, logs, fixtures, mock issuer responses (mock generates opaque ids + last4 only), LLM/agent context, or on-chain
- NO storing CVV under any circumstance (PCI rule) — not even fake ones in fixtures
- NO real Stripe live-mode calls; Stripe adapter stub must no-op/fail-fast without keys
- NO universal browser shopping agent, NO refund/dispute flows, NO multi-use mandates, NO mainnet deployment
- NO NestJS/PostgreSQL/Redis (PRD's production stack) — hackathon stack is Hono/SQLite; do not add ORMs beyond what Task 5 specifies
- NO crypto escrow (PRD Model 3) — out of MVP scope
- NO speculative abstraction: exactly ONE issuer interface with two implementations (mock, stripe stub); no plugin registries

### Spec Framework Integration
*None — no SDD framework detected in repo.*

---

## Verification Strategy (MANDATORY)

> **ZERO HUMAN INTERVENTION** — all verification is agent-executed.
> Sole precondition exception: `.env` secrets (deployer/executor private key funded via faucet) are user-provided BEFORE Task 3 runs; tasks verify their presence, never ask a human to click.

### Test Decision
- **Infrastructure exists**: NO (empty repo)
- **Automated tests**: TDD for the smart contract (Foundry — reuse-block/expiry/maxAmount are the product's core guarantees); agent-executed QA scenarios for server/web/agent
- **Framework**: Foundry (`forge test`) for contracts; `bun test` available for shared-package policyHash unit tests
- **TDD loop (contract)**: RED (failing forge test) → GREEN (minimal impl) → REFACTOR

### QA Policy
Every task includes agent-executed QA scenarios. Evidence saved to `.omo/evidence/task-{N}-{scenario-slug}.{ext}`.
- **Web UI**: Playwright (playwright skill) — navigate, click, assert DOM, screenshot
- **Server/API**: Bash (curl) — request, assert status + JSON fields
- **Contract**: Bash (`forge test`, `cast call`/`cast send`)
- **Agent CLI**: Bash / tmux — run command, assert stdout + exit code

---

## Execution Strategy

### Parallel Execution Waves

```
Wave 1 (start immediately — foundation):
├── Task 1: Monorepo scaffold + shared package (types, policyHash util) [quick]
└── Task 2: AgentPaymentMandate.sol + Foundry TDD suite [unspecified-high]

Wave 2 (after Wave 1 — MAX PARALLEL):
├── Task 3: Deploy contract to Mantle Sepolia + ABI/address export (deps: 2) [quick]
├── Task 4: Mock Issuer module (Stripe-shaped, single-use auto-cancel) (deps: 1) [unspecified-high]
├── Task 5: Server scaffold: Hono + SQLite + viem clients + executor wallet (deps: 1) [unspecified-high]
├── Task 6: Web scaffold: Next.js + wagmi/RainbowKit + app shell (deps: 1) [visual-engineering]
└── Task 7: Demo agent CLI skeleton (deps: 1) [quick]

Wave 3 (after Wave 2):
├── Task 8: Policy engine + mandate APIs + capability tokens (deps: 3, 5) [unspecified-high]
├── Task 9: Mandate creation UI (form → API → wallet tx → confirmation) (deps: 3, 6) [visual-engineering]
├── Task 10: Stripe Issuing adapter stub, env-switchable (deps: 4) [quick]
└── Task 11: Receipt dashboard UI skeleton (mock data) (deps: 6) [visual-engineering]

Wave 4 (after Wave 3 — integration):
├── Task 12: /agent/pay orchestrator + on-chain receipts (deps: 4, 5, 8) [ultrabrain]
├── Task 13: Agent CLI wired live + Demo scenarios A/B/C (deps: 7, 12) [unspecified-high]
└── Task 14: Dashboard wired live + reuse-demo button + polish (deps: 9, 11, 12) [visual-engineering]

Wave 5 (after Wave 4):
└── Task 15: Demo script + reset command + README + final repo hygiene (deps: 13, 14) [writing]

Wave FINAL (after ALL — 4 parallel reviews, then user okay):
├── F1: Plan compliance audit (oracle)
├── F2: Code quality review (unspecified-high)
├── F3: Real manual QA — all scenarios from clean state (unspecified-high + playwright)
└── F4: Scope fidelity check (deep)
→ Present results → explicit user okay

Critical Path: 1 → 5 → 8 → 12 → 13 → 15 → F1-F4 → user okay
Max Concurrent: 5 (Wave 2)
```

### Dependency Matrix

| Task | Depends On | Blocks |
|---|---|---|
| 1 | — | 3*, 4, 5, 6, 7 |
| 2 | — | 3 |
| 3 | 1, 2 | 8, 9 |
| 4 | 1 | 10, 12 |
| 5 | 1 | 8, 12 |
| 6 | 1 | 9, 11 |
| 7 | 1 | 13 |
| 8 | 3, 5 | 12 |
| 9 | 3, 6 | 14 |
| 10 | 4 | — |
| 11 | 6 | 14 |
| 12 | 4, 5, 8 | 13, 14 |
| 13 | 7, 12 | 15 |
| 14 | 9, 11, 12 | 15 |
| 15 | 13, 14 | F1–F4 |

*Task 3 needs Task 1 only for the shared config location to write the address/ABI into; deployment itself needs only Task 2.

### Agent Dispatch Summary

| Wave | Parallel Count | Dispatch |
|---|---|---|
| 1 | 2 | T1 → `quick`, T2 → `unspecified-high` |
| 2 | 5 | T3 → `quick`, T4 → `unspecified-high`, T5 → `unspecified-high`, T6 → `visual-engineering`, T7 → `quick` |
| 3 | 4 | T8 → `unspecified-high`, T9 → `visual-engineering`, T10 → `quick`, T11 → `visual-engineering` |
| 4 | 3 | T12 → `ultrabrain`, T13 → `unspecified-high`, T14 → `visual-engineering` |
| 5 | 1 | T15 → `writing` |
| FINAL | 4 | F1 → `oracle`, F2 → `unspecified-high`, F3 → `unspecified-high`, F4 → `deep` |

### Shared Conventions (ALL tasks)

- **Runtime**: Bun (workspaces, scripts, `bun:sqlite`). Node-compat where unavoidable.
- **Amounts**: integer cents (USD), `uint256` on-chain. Never floats.
- **Chain**: Mantle Sepolia via viem `mantleSepoliaTestnet` (id 5003). RPC fallback order: `https://rpc.sepolia.mantle.xyz` → `https://mantle-sepolia.drpc.org` → `https://rpc.ankr.com/mantle_sepolia`.
- **Error codes** (HTTP + JSON `{ "error": { "code": ..., "message": ... } }`): `mandate_not_found` (404), `mandate_already_spent` (409), `mandate_revoked` (409), `mandate_expired` (410), `amount_exceeds_mandate` (422), `policy_hash_mismatch` (422), `merchant_not_allowed` (422), `invalid_capability_token` (401), `issuer_declined` (402).
- **Evidence**: `.omo/evidence/task-{N}-{slug}.{ext}`.
- **Secrets**: `.env` only (gitignored); `.env.example` documents every var.

---

## TODOs

- [ ] 1. Monorepo scaffold + shared package (types, canonical policyHash util)

  **What to do**:
  - Initialize bun workspaces monorepo at repo root: root `package.json` with `"workspaces": ["apps/*", "packages/*"]`, root `tsconfig.base.json` (strict, ES2022, bundler resolution), `.gitignore` (node_modules, .env, out/, cache/, broadcast/, .next, *.db, .omo/evidence), `.env.example` documenting ALL vars: `MANTLE_SEPOLIA_RPC_URL=https://rpc.sepolia.mantle.xyz`, `CONTRACT_ADDRESS=`, `DEPLOYER_PRIVATE_KEY=`, `EXECUTOR_PRIVATE_KEY=`, `EXECUTOR_ADDRESS=`, `CAPABILITY_TOKEN_SECRET=`, `ISSUER_PROVIDER=mock`, `STRIPE_SECRET_KEY=`, `SERVER_PORT=4242`, `NEXT_PUBLIC_API_URL=http://localhost:4242`, `NEXT_PUBLIC_CONTRACT_ADDRESS=`, `NEXT_PUBLIC_EXPLORER_URL=https://sepolia.mantlescan.xyz`
  - Create `packages/shared` (name `@agentpay/shared`) exporting:
    - `MandateStatus` enum mirror (`None|Active|Spent|Revoked|Expired|Failed` ↔ uint8 0–5)
    - DTO types: `CreateMandateRequest/Response`, `AgentPayRequest/Response`, `MandateView`, `ErrorBody` with the error-code union from Shared Conventions
    - `PolicyDocument` type: `{ version: 1, userAddress, agentId, maxAmountCents, currency: 'USD', merchantAllowlist: string[], expiresAt, nonce }`
    - `computePolicyHash(doc: PolicyDocument): 0x-hex` — canonical serialization: lowercase addresses, merchantAllowlist sorted lexicographically, keys in fixed order, `JSON.stringify` of ordered tuple array, then `keccak256(toBytes(json))` via viem. THIS IS THE SINGLE SOURCE OF TRUTH — server and web must import it.
    - `maskCard(last4: string): string` → `virtual_card_****{last4}`
  - Write `packages/shared/src/policy.test.ts` (bun test): same doc → same hash; key-order-shuffled input → same hash; any field changed → different hash; allowlist order-insensitive
  - Root scripts: `"typecheck": "bun run --filter '*' typecheck"`, placeholder `"demo"` script

  **Must NOT do**:
  - No app code (server/web/agent) beyond empty workspace dirs — those are Tasks 5/6/7
  - No card-data fields in any type (no pan/cvv/expiry fields — only `last4`, `brand`, opaque ids)
  - No extra deps in shared beyond `viem` (for keccak256) and dev TS

  **Recommended Agent Profile**:
  - **Category**: `quick` — Reason: scaffolding + one small pure utility with tests; no deep reasoning
  - **Skills**: none
  - **Skills Evaluated but Omitted**: `tdd` (only one tiny util; test cases fully specified here)

  **Parallelization**: Can Run In Parallel: YES — Wave 1 (with Task 2). Blocks: 3, 4, 5, 6, 7. Blocked By: None.

  **References**:
  - Draft research: viem keccak256/toBytes from `viem` package (already a dep of wagmi stack)
  - `.omo/drafts/mantle-agentpay.md` "Decisions Finalized" — stack decisions this scaffold encodes
  - Error code list: this plan's "Shared Conventions" section — the `ErrorBody` union must match exactly
  - WHY: policyHash determinism across web/server is the core integrity mechanism; canonicalization bugs = policy_hash_mismatch everywhere downstream

  **Acceptance Criteria**:
  - [ ] `bun install` succeeds at root
  - [ ] `bun test packages/shared` → all policy hash tests pass

  **QA Scenarios**:
  ```
  Scenario: Workspace + shared package healthy
    Tool: Bash
    Preconditions: clean checkout, bun installed
    Steps:
      1. bun install
      2. bun test packages/shared
      3. bun run --filter @agentpay/shared typecheck
    Expected Result: install exit 0; tests report ≥4 pass 0 fail; typecheck exit 0
    Failure Indicators: unresolved workspace protocol, hash tests failing
    Evidence: .omo/evidence/task-1-shared-tests.txt (full stdout)

  Scenario: Canonicalization is order-insensitive (negative: tampered doc differs)
    Tool: Bash (bun repl one-liner)
    Preconditions: shared built
    Steps:
      1. bun -e: import computePolicyHash; hash doc A; hash doc A with shuffled key order and shuffled allowlist → assert equal
      2. change maxAmountCents 5000→5001 → assert hash differs
    Expected Result: prints EQUAL then DIFFERENT; exit 0
    Evidence: .omo/evidence/task-1-policyhash-canonical.txt
  ```

  **Commit**: YES — `chore(repo): scaffold bun monorepo + shared package`

- [ ] 2. AgentPaymentMandate.sol + Foundry TDD test suite

  **What to do**:
  - `forge init packages/contracts` (no template bloat; remove default Counter files), `foundry.toml`: `solc_version = "0.8.23"`, `optimizer = true`, `optimizer_runs = 200`, `evm_version = "paris"`, `[rpc_endpoints] mantle_sepolia = "https://rpc.sepolia.mantle.xyz"`
  - TDD (RED first): write `test/AgentPaymentMandate.t.sol` covering, then implement `src/AgentPaymentMandate.sol` per PRD §8:
    - `MandateStatus` enum (None, Active, Spent, Revoked, Expired, Failed), `Mandate` struct (user, agent, executor, policyHash, paymentRefHash, maxAmount, expiresAt, createdAt, status)
    - `createMandate(agent, executor, policyHash, paymentRefHash, maxAmount, expiresAt) returns (uint256 mandateId)` — caller becomes `user`; require expiresAt > now, maxAmount > 0; increments `nextMandateId` starting at 1
    - `revokeMandate(id)` — only `user`, only when Active
    - `markSpent(id, receiptHash, actualAmount)` — only `executor`, only Active, `actualAmount <= maxAmount`, `block.timestamp <= expiresAt` → status Spent
    - `markFailed(id, failureHash)` — only `executor`, only Active → status Failed (terminal; one-time mandate is consumed by a failed execution attempt — matches "1회성" semantics)
    - `isExecutable(id, agent, amount, policyHash) view returns (bool)` — Active && agent match && amount <= maxAmount && not expired && policyHash match
    - Events exactly per PRD: `MandateCreated`, `MandateRevoked`, `MandateSpent`, `MandateFailed`
    - Custom errors (gas + clarity): `NotExecutor()`, `NotUser()`, `NotActive()`, `AmountExceedsMandate()`, `MandateExpired()`, `PolicyHashMismatch()`
  - Required tests (minimum): create→Active+event; revoke by user; revoke by stranger reverts; markSpent happy path emits event w/ receiptHash; **markSpent twice reverts NotActive (REUSE BLOCK — the core test)**; markSpent over maxAmount reverts; markSpent after expiry reverts; markSpent by non-executor reverts; markFailed→Failed then markSpent reverts; isExecutable truth table (wrong agent/amount/expired/wrong policyHash/spent → false)
  - No OpenZeppelin dependency needed (single-purpose registry; custom errors + msg.sender checks suffice — fewer deps, faster build)

  **Must NOT do**:
  - No card/PSP data fields on-chain — only bytes32 hashes
  - No upgradeability/proxy patterns, no AccessControl roles beyond user/executor checks, no escrow/payable functions (Model 3 excluded)
  - Do not deploy (Task 3)

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high` — Reason: security-relevant state machine; needs careful revert-path reasoning but spec is fully defined
  - **Skills**: `tdd` — contract is the TDD-mandated component; red-green-refactor with forge
  - **Skills Evaluated but Omitted**: `playwright` (no UI)

  **Parallelization**: Can Run In Parallel: YES — Wave 1 (with Task 1). Blocks: 3. Blocked By: None.

  **References**:
  - PRD §8 (Smart Contract Spec) in user request — struct/function/event signatures to match exactly
  - Research bg_d127e6a3: solc 0.8.23 + evm_version paris rationale (Mantle MCOPY/PUSH0 opcode caution)
  - Foundry book test conventions: `vm.expectRevert`, `vm.expectEmit`, `vm.warp` for expiry tests
  - WHY: the reuse-block revert IS the product claim ("앞으로 사용 못하는거지") — it must be proven by tests, not assumed

  **Acceptance Criteria**:
  - [ ] RED commit/state exists first (tests written before impl — verifiable in task log)
  - [ ] `forge test` → 100% pass, ≥12 tests
  - [ ] `forge build` with solc 0.8.23 emits no warnings of severity error

  **QA Scenarios**:
  ```
  Scenario: Full lifecycle guard suite passes
    Tool: Bash
    Preconditions: foundry (foundryup latest) installed
    Steps:
      1. cd packages/contracts && forge build
      2. forge test -vv
    Expected Result: ≥12 tests, 0 failed; output contains test names for reuse-block and expiry cases
    Failure Indicators: any revert-path test passing vacuously (check -vv traces)
    Evidence: .omo/evidence/task-2-forge-test.txt

  Scenario: Reuse attack blocked at EVM level (negative)
    Tool: Bash
    Preconditions: forge test suite present
    Steps:
      1. forge test --match-test test_RevertWhen_MarkSpentTwice -vvvv
      2. assert trace shows first markSpent SUCCESS then second reverts NotActive()
    Expected Result: matched test passes; trace contains "NotActive"
    Evidence: .omo/evidence/task-2-reuse-block-trace.txt
  ```

  **Commit**: YES — `feat(contracts): AgentPaymentMandate with one-time lifecycle`

- [ ] 3. Deploy AgentPaymentMandate to Mantle Sepolia + ABI/address export

  **What to do**:
  - PRECONDITION (verify, don't ask): `.env` contains `DEPLOYER_PRIVATE_KEY` and `EXECUTOR_ADDRESS`, and deployer has MNT: `cast balance $(cast wallet address $DEPLOYER_PRIVATE_KEY) --rpc-url https://rpc.sepolia.mantle.xyz` > 0. If 0, STOP and report "fund deployer at https://faucet.sepolia.mantle.xyz/" — do NOT fake a deployment.
  - Write `packages/contracts/script/Deploy.s.sol` (forge-std Script): deploys `AgentPaymentMandate`, logs address
  - Deploy: `forge script script/Deploy.s.sol:Deploy --rpc-url mantle_sepolia --broadcast --legacy` (latest foundry; if simulation fails, retry with `--skip-simulation` per Mantle docs)
  - Export artifacts into the monorepo: write `packages/shared/src/contract.ts` with `export const CONTRACT_ADDRESS`, `export const CHAIN_ID = 5003`, and `export const agentPaymentMandateAbi = [...] as const` (extracted from `out/AgentPaymentMandate.sol/AgentPaymentMandate.json`); also set `CONTRACT_ADDRESS` + `NEXT_PUBLIC_CONTRACT_ADDRESS` in `.env`
  - Smoke-verify on chain and record explorer URL in README stub

  **Must NOT do**:
  - No mainnet (chain 5000) anything; no committing private keys or `.env`; no source verification on explorer (nice-to-have, skip for time)

  **Recommended Agent Profile**:
  - **Category**: `quick` — Reason: mechanical deploy + artifact wiring; research already resolved all gotchas
  - **Skills**: none
  - **Skills Evaluated but Omitted**: `tdd` (no new logic)

  **Parallelization**: Can Run In Parallel: YES — Wave 2. Blocks: 8, 9. Blocked By: 1, 2.

  **References**:
  - Research bg_d127e6a3: exact deploy command, `--legacy` requirement, `--skip-simulation` fallback, foundry issue #8509 context, chain params (5003, RPC, explorer, faucet)
  - WHY: hackathon judging requires a deployed Mantle contract address; the ABI export is what unblocks server (T8) and web (T9) typed contract calls via viem

  **Acceptance Criteria**:
  - [ ] `cast code $CONTRACT_ADDRESS --rpc-url https://rpc.sepolia.mantle.xyz` returns non-empty bytecode
  - [ ] `packages/shared/src/contract.ts` exists, typechecks, address matches broadcast log

  **QA Scenarios**:
  ```
  Scenario: Contract live on Mantle Sepolia
    Tool: Bash
    Preconditions: deploy executed, .env populated
    Steps:
      1. source .env && cast code $CONTRACT_ADDRESS --rpc-url $MANTLE_SEPOLIA_RPC_URL | head -c 20
      2. cast call $CONTRACT_ADDRESS "nextMandateId()(uint256)" --rpc-url $MANTLE_SEPOLIA_RPC_URL
    Expected Result: bytecode starts 0x6080... (non-empty); nextMandateId returns 1
    Failure Indicators: 0x empty code, RPC revert
    Evidence: .omo/evidence/task-3-deploy-verify.txt (incl. tx hash + explorer URL)

  Scenario: Create+read mandate round-trip via cast (negative: revoke by stranger reverts)
    Tool: Bash
    Preconditions: deployer funded
    Steps:
      1. cast send $CONTRACT_ADDRESS "createMandate(address,address,bytes32,bytes32,uint256,uint64)" $EXECUTOR_ADDRESS $EXECUTOR_ADDRESS 0x11..11 0x22..22 5000 $(($(date +%s)+3600)) --private-key $DEPLOYER_PRIVATE_KEY --rpc-url $MANTLE_SEPOLIA_RPC_URL --legacy
      2. cast call $CONTRACT_ADDRESS "isExecutable(uint256,address,uint256,bytes32)(bool)" 1 $EXECUTOR_ADDRESS 4200 0x11..11 → expect true
      3. attempt revokeMandate(1) from a DIFFERENT throwaway key → expect revert NotUser
    Expected Result: step2 true; step3 tx reverts
    Evidence: .omo/evidence/task-3-mandate-roundtrip.txt
  ```

  **Commit**: YES — `feat(contracts): deploy to Mantle Sepolia + export address/abi`

- [ ] 4. Mock Issuer module — Stripe-shaped one-time virtual cards

  **What to do**:
  - In `apps/server/src/issuer/` create `types.ts` defining `IssuerAdapter` interface mirroring the REAL Stripe Issuing shapes verified by research:
    - `createCardholder({ name, email }) → { id: 'ich_mock_...', status: 'active' }`
    - `createOneTimeCard({ cardholderId, currency, maxAmountCents }) → { id: 'ic_mock_...', last4, brand: 'visa', status: 'active', lifecycle_controls: { cancel_after: { payment_count: 1 } } }` (last4 = random 4 digits; NO pan/cvv/expiry fields exist on the type AT ALL)
    - `authorize({ cardId, amountCents, currency, merchant: { name, domain, category } }) → { id: 'iauth_mock_...', approved, declineReason? }`
    - `capture({ authorizationId }) → { id, status: 'closed' }`
    - `getCard(cardId) → { id, status }`
  - Implement `mock.ts` (`MockIssuer implements IssuerAdapter`), state in the server SQLite db (table `issuer_cards`: id, cardholder_id, last4, status, max_amount_cents, payment_count) so reuse-decline survives restarts:
    - authorize approves iff card `active` AND `amountCents <= max_amount_cents`; on approve+capture increments payment_count; when payment_count ≥ 1 → card status `canceled` (mirrors `cancel_after.payment_count=1`)
    - authorize on canceled card → `{ approved: false, declineReason: 'card_canceled' }`; over amount → `'insufficient_funds'`
  - `index.ts` factory: `getIssuer(env.ISSUER_PROVIDER)` returning mock (default); throws clear error for `stripe` until Task 10 lands
  - Unit tests (`bun test`): one-time semantics (authorize+capture then authorize → declined card_canceled), over-amount decline, response shape has NO key matching /pan|cvv|number|exp/i

  **Must NOT do**:
  - No fake PANs (not even 4242...), no cvv/expiry fields anywhere; no network calls; no second abstraction layer beyond IssuerAdapter

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high` — Reason: fidelity to Stripe semantics (payment_count, decline reasons) matters for the swap-in story
  - **Skills**: `tdd` — one-time semantics specified as tests first
  - **Skills Evaluated but Omitted**: `playwright` (no UI)

  **Parallelization**: Can Run In Parallel: YES — Wave 2. Blocks: 10, 12. Blocked By: 1. (Coordinate with Task 5: this task owns ONLY `apps/server/src/issuer/**` + its migration file; Task 5 owns the rest of apps/server. The issuer_cards table DDL lives in `apps/server/src/issuer/schema.sql` applied by the db bootstrap.)

  **References**:
  - Research bg_5b3f3c8e: exact Stripe shapes — `lifecycle_controls[cancel_after][payment_count]=1`, payment_count counting rules (approved >$1 counts; ≤$1 only when captured — mock simplifies to: counts on capture OR approved auth >$1), decline behavior, test-helper flow this mock substitutes
  - PRD §17 Risk 2 (force-post edge) — explicitly out of scope, note in code comment-free README line instead
  - WHY: the demo pitch is "issuer adapter is pluggable — Stripe Issuing in production"; shape fidelity is the credibility of that claim

  **Acceptance Criteria**:
  - [ ] `bun test apps/server` issuer suite passes (≥4 tests incl. shape-leak regex test)

  **QA Scenarios**:
  ```
  Scenario: One-time card dies after exactly one captured payment
    Tool: Bash
    Preconditions: bun test runner available
    Steps:
      1. bun test apps/server/src/issuer
      2. assert test names include card-canceled-after-first-capture and second-auth-declined
    Expected Result: all pass; 0 fail
    Evidence: .omo/evidence/task-4-issuer-tests.txt

  Scenario: No card-data fields can leak (negative/static)
    Tool: Bash
    Preconditions: issuer code complete
    Steps:
      1. grep -rniE '(pan|cvv|cvc|card_number|cardNumber|exp_month|exp_year)' apps/server/src/issuer/
    Expected Result: zero matches (exit code 1 from grep)
    Failure Indicators: any match = guardrail violation
    Evidence: .omo/evidence/task-4-no-carddata-grep.txt
  ```

  **Commit**: YES — `feat(server): mock issuer with single-use virtual cards`

- [ ] 5. Server scaffold — Hono + SQLite + viem clients + executor wallet

  **What to do**:
  - `apps/server` (name `@agentpay/server`, depends on `@agentpay/shared`): Hono app on Bun, `bun run dev` serving `SERVER_PORT` (4242)
  - `src/db.ts`: `bun:sqlite` database `agentpay.db`; bootstrap applies DDL idempotently (`CREATE TABLE IF NOT EXISTS`) for: `users`(id, wallet_address UNIQUE, created_at), `payment_methods`(id, user_id, provider, provider_ref, brand, last4, status, created_at — provider_ref is an OPAQUE issuer cardholder ref, never card data), `mandates`(id, chain_id, contract_address, onchain_mandate_id, user_address, agent_id, policy_hash, payment_ref_hash, max_amount_cents, currency, merchant_allowlist_json, expires_at, status, capability_token_hash, created_tx_hash, spent_tx_hash, nonce UNIQUE, created_at, updated_at), `payment_executions`(id, mandate_id, provider, provider_auth_id, provider_card_id, amount_cents, currency, merchant_domain, cart_hash, receipt_hash, status, error_code, onchain_tx_hash, created_at) — plus applies `issuer/schema.sql` if present
  - `src/chain.ts`: viem `publicClient` (chain `mantleSepoliaTestnet`, `fallback([rpc, drpc, ankr])` transports) + `walletClient` from `EXECUTOR_PRIVATE_KEY`; typed contract handle from `@agentpay/shared` contract.ts (use address/abi if present; tolerate absence until T3 merges by lazy-loading)
  - `src/logger.ts`: tiny structured logger with a redaction filter that drops any key matching /pan|cvv|number|secret|private/i
  - Routes now: `GET /health` → `{ ok: true, chainId: 5003, contract: <addr|null>, issuer: 'mock' }`; global error handler emitting the `ErrorBody` shape; CORS for `http://localhost:3000`
  - `.env` loading + fail-fast validation of required vars with clear messages

  **Must NOT do**:
  - No business endpoints yet (T8/T12); no ORM (raw SQL via bun:sqlite); no Redis/queues; no Postgres

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high` — Reason: this is the foundation every server task builds on; schema + client wiring correctness matters
  - **Skills**: none
  - **Skills Evaluated but Omitted**: `tdd` (scaffold; QA via curl), `playwright` (no UI)

  **Parallelization**: Can Run In Parallel: YES — Wave 2. Blocks: 8, 12. Blocked By: 1. (Owns apps/server/** EXCEPT src/issuer/** which Task 4 owns.)

  **References**:
  - PRD §10 Data Model — table shapes adapted to SQLite (this plan's DDL above is authoritative)
  - Research bg_d127e6a3: viem fallback transport snippet, `mantleSepoliaTestnet` import
  - `packages/shared` DTOs from Task 1 — ErrorBody shape for the error handler
  - WHY: the redaction logger + opaque provider_ref columns are how "card data never in logs/DB" guardrail is structurally enforced, not just promised

  **Acceptance Criteria**:
  - [ ] `bun run dev` boots; `curl :4242/health` returns 200 with chainId 5003
  - [ ] sqlite db file contains all 4+ tables (`.tables` via sqlite3 or bun query)

  **QA Scenarios**:
  ```
  Scenario: Server boots and reports chain + issuer wiring
    Tool: Bash
    Preconditions: .env present, bun install done
    Steps:
      1. (cd apps/server && bun run dev &) ; sleep 2
      2. curl -s http://localhost:4242/health | jq .
      3. kill %1
    Expected Result: {"ok":true,"chainId":5003,"issuer":"mock",...}; HTTP 200
    Failure Indicators: env validation crash, port conflict unreported
    Evidence: .omo/evidence/task-5-health.json

  Scenario: Unknown route returns structured ErrorBody (negative)
    Tool: Bash
    Preconditions: server running
    Steps:
      1. curl -s -o body.json -w '%{http_code}' http://localhost:4242/nope
      2. jq -e '.error.code' body.json
    Expected Result: 404 + {"error":{"code":"not_found",...}}
    Evidence: .omo/evidence/task-5-error-shape.txt
  ```

  **Commit**: YES — `feat(server): hono scaffold, sqlite schema, viem clients`

- [ ] 6. Web scaffold — Next.js + wagmi/RainbowKit + Mantle Sepolia + app shell

  **What to do**:
  - `apps/web` (name `@agentpay/web`): Next.js App Router + TypeScript + Tailwind; depends on `@agentpay/shared`
  - wagmi config: `import { mantleSepoliaTestnet } from 'viem/chains'`, RainbowKit provider, transport `http('https://rpc.sepolia.mantle.xyz')`
  - App shell: header with product name "AgentPay", ConnectButton, wrong-network banner prompting switch to Mantle Sepolia (5003); pages routed: `/` (landing: one-line pitch + "Create Mandate" CTA + trust copy "Your card is stored by the issuer, not by AgentPay. Agents never see it."), `/mandates/new` (placeholder), `/dashboard` (placeholder)
  - Visual direction: clean fintech dark theme, strong typographic hierarchy, status-color system (Active=green, Spent=blue, Revoked/Failed=red, Expired=gray) defined as Tailwind tokens — judges score UI/UX
  - `data-testid` attributes on: connect button, network banner, CTA (`testid: connect-wallet, network-banner, create-mandate-cta`) for Playwright

  **Must NOT do**:
  - No mandate form logic (T9), no dashboard data (T11/T14); no extra pages; no web3 writes yet

  **Recommended Agent Profile**:
  - **Category**: `visual-engineering` — Reason: hackathon judging weighs UI/UX; this sets the design system
  - **Skills**: `vercel-react-best-practices` (Next.js App Router patterns), `playwright` (self-QA)
  - **Skills Evaluated but Omitted**: `web-design-guidelines` (defer full audit to F-wave; avoid double work)

  **Parallelization**: Can Run In Parallel: YES — Wave 2. Blocks: 9, 11. Blocked By: 1.

  **References**:
  - Research bg_d127e6a3: exact wagmi/viem config snippet (chains, transports)
  - PRD §12 Screen 1 — connect & setup requirements incl. the trust copy
  - WHY: wrong-network UX is a known demo killer; the banner + auto-switch prevents live-demo fumbles

  **Acceptance Criteria**:
  - [ ] `bun run dev` serves :3000; landing renders; build passes (`next build`)

  **QA Scenarios**:
  ```
  Scenario: Landing renders with wallet affordance
    Tool: Playwright
    Preconditions: web dev server on :3000
    Steps:
      1. goto http://localhost:3000
      2. expect [data-testid=connect-wallet] visible
      3. expect text "AgentPay" visible; expect trust copy "never see it" visible
      4. screenshot full page
    Expected Result: all assertions pass, no console errors
    Evidence: .omo/evidence/task-6-landing.png

  Scenario: Non-wallet environment degrades gracefully (negative)
    Tool: Playwright
    Preconditions: browser context WITHOUT injected wallet
    Steps:
      1. goto /mandates/new
      2. expect page renders (no crash); expect connect prompt instead of form actions
    Expected Result: no unhandled exception; connect-first UX shown
    Evidence: .omo/evidence/task-6-no-wallet.png
  ```

  **Commit**: YES — `feat(web): next.js scaffold + mantle wallet connect`

- [ ] 7. Demo agent CLI skeleton — scripted shopping agent

  **What to do**:
  - `apps/agent` (name `@agentpay/agent`): TS CLI run via `bun run agent -- <command>`
  - Commands: `shop --mandate <id> --token <capabilityToken> --item <key>` — picks item from a hardcoded catalog (`usb-c-hub` $42.00, `mech-keyboard` $75.00, `sticker` $3.00) at demo merchant `shop.example.com`, builds `AgentPayRequest` from `@agentpay/shared` (mandateId, agentId from env `AGENT_ID`, amountCents, currency, merchant{domain,name,category}, cartHash = keccak256 of canonical cart JSON, cartSummary, capabilityToken, idempotencyKey = random uuid), POSTs to `$API_URL/agent/pay`
  - Output: human-readable narration of agent reasoning steps (scripted strings: "Selecting item… Checking mandate budget… Requesting payment…") + final structured result block (status, receiptHash, mantleTxHash, maskedPayment, or error code) — this narration is demo theater, decisions are deterministic
  - Until T12 exists, `--dry-run` prints the exact request JSON without sending
  - Exit codes: 0 approved, 2 declined (4xx with ErrorBody), 1 unexpected

  **Must NOT do**:
  - No LLM calls (stretch goal AFTER plan completes, not in scope); no card data fields in any payload; no retry loops (idempotency demo clarity)

  **Recommended Agent Profile**:
  - **Category**: `quick` — Reason: small deterministic CLI against a typed DTO
  - **Skills**: none
  - **Skills Evaluated but Omitted**: `tdd` (I/O thin; QA via dry-run)

  **Parallelization**: Can Run In Parallel: YES — Wave 2. Blocks: 13. Blocked By: 1.

  **References**:
  - PRD §9 `POST /agent/pay` request shape — field names must match server expectations via shared DTO
  - PRD §11 "Agent는 다음 값을 받으면 안 된다" — forbidden fields list; CLI types must make them unrepresentable
  - WHY: exit codes 0/2 let the demo script (T13) assert decline scenarios mechanically

  **Acceptance Criteria**:
  - [ ] `bun run agent -- shop --dry-run --item usb-c-hub --mandate 1 --token x` prints valid AgentPayRequest JSON (parses with jq), exit 0

  **QA Scenarios**:
  ```
  Scenario: Dry-run emits well-formed request
    Tool: Bash
    Preconditions: workspace installed
    Steps:
      1. bun run agent -- shop --dry-run --item usb-c-hub --mandate 1 --token tok_test | tail -n +2 | jq -e '.amountCents == 4200 and .merchant.domain == "shop.example.com" and (.cartHash | startswith("0x"))'
    Expected Result: jq exits 0 (all fields present/correct)
    Evidence: .omo/evidence/task-7-dryrun.json

  Scenario: Payload can never contain card fields (negative/static)
    Tool: Bash
    Preconditions: agent code complete
    Steps:
      1. grep -rniE '(pan|cvv|card_number|cardNumber|paymentMethodId|issuerCardId)' apps/agent/src/
    Expected Result: zero matches (grep exit 1)
    Evidence: .omo/evidence/task-7-no-carddata-grep.txt
  ```

  **Commit**: YES — `feat(agent): scripted demo agent CLI skeleton`

- [ ] 8. Policy engine + mandate APIs + capability tokens (server)

  **What to do**:
  - `src/policy.ts` — deterministic engine `evaluate(mandateRow, onchainMandate, payReq) → { allow: true } | { allow: false, code: ErrorCode }` checking IN ORDER: mandate exists → capability token valid (HMAC-SHA256 over `mandateId.nonce` with `CAPABILITY_TOKEN_SECRET`, constant-time compare vs stored hash) → status Active (DB AND on-chain via `isExecutable`) → not expired → `amountCents <= maxAmountCents` → currency match → agentId match → `merchant.domain ∈ merchantAllowlist` → recomputed `computePolicyHash(policyDoc) === onchain.policyHash`. Unit-test each rejection branch with bun test (table-driven)
  - `POST /mandates` — body `CreateMandateRequest` (userAddress, agentId, maxAmountCents, currency, merchantAllowlist, expiresAt, paymentMethodRef optional): generates nonce, builds PolicyDocument, computes policyHash + paymentRefHash (keccak256 of opaque provider ref or zero-hash), issues capabilityToken (returned ONCE, only hash stored), inserts mandates row (status `draft`), returns `{ mandateDraftId, policyHash, paymentRefHash, capabilityToken, contractCall: { functionName: 'createMandate', args: [...] } }` per PRD §9
  - `POST /mandates/:id/confirm` — body `{ txHash, onchainMandateId }`: reads receipt via publicClient, verifies `MandateCreated` event (policyHash match), updates row → status `active`, stores created_tx_hash
  - `GET /mandates/:id` — merged view: DB row + live on-chain status (map uint8→MandateStatus), explorer URL
  - Wire issuer setup: on mandate create, ensure user has mock cardholder (`payment_methods` row with provider_ref) via `getIssuer()`

  **Must NOT do**:
  - No /agent/pay yet (T12); no policy decisions based on free-text/LLM fields (cartSummary is display-only); never return capabilityToken after creation response; never log it

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high` — Reason: security-ordering logic + on-chain read reconciliation; fully specified but correctness-critical
  - **Skills**: `tdd` — policy branch table is test-first by nature
  - **Skills Evaluated but Omitted**: `playwright` (API only)

  **Parallelization**: Can Run In Parallel: YES — Wave 3 (with 9, 10, 11). Blocks: 12. Blocked By: 3, 5.

  **References**:
  - PRD §9 (/mandates request/response shapes), §11 Policy Engine checklist — the rule order above is its implementation
  - `packages/shared/src/policy.ts` computePolicyHash (Task 1) — MUST import, never reimplement
  - `packages/shared/src/contract.ts` (Task 3) — typed isExecutable/getMandate reads
  - WHY: policy_hash recomputation against the on-chain commitment is the integrity core — a mismatch means someone altered terms after user signing

  **Acceptance Criteria**:
  - [ ] bun test policy suite: every rejection code reachable + happy path
  - [ ] Full create→confirm→get round-trip works against the REAL deployed contract (curl + cast send for the user tx)

  **QA Scenarios**:
  ```
  Scenario: Mandate lifecycle via API against live Mantle Sepolia
    Tool: Bash (curl + cast)
    Preconditions: server running, contract deployed, deployer key funded (acts as user wallet)
    Steps:
      1. curl -s -X POST :4242/mandates -d '{"userAddress":"<deployer>","agentId":"agent-demo-1","maxAmountCents":5000,"currency":"USD","merchantAllowlist":["shop.example.com"],"expiresAt":<now+3600>}' -H 'content-type: application/json' | tee m.json
      2. jq -e '.capabilityToken and .policyHash and .contractCall.functionName == "createMandate"' m.json
      3. cast send via contractCall args with deployer key → get txHash + mandateId from logs
      4. curl POST :4242/mandates/<id>/confirm with txHash
      5. curl GET :4242/mandates/<id> | jq -e '.status == "Active" and .onchain.status == "Active"'
    Expected Result: all steps 200, final merged status Active
    Evidence: .omo/evidence/task-8-mandate-lifecycle.txt

  Scenario: Tampered policy detected (negative)
    Tool: Bash
    Preconditions: mandate Active from prior scenario
    Steps:
      1. Directly UPDATE mandates SET max_amount_cents=999999 WHERE id=<id> (simulate tamper)
      2. invoke policy evaluate via a test endpoint guard OR bun test with tampered fixture
      3. assert result code == "policy_hash_mismatch"
    Expected Result: engine rejects with policy_hash_mismatch
    Evidence: .omo/evidence/task-8-tamper-reject.txt
  ```

  **Commit**: YES — `feat(server): policy engine, mandate api, capability tokens`

- [ ] 9. Mandate creation UI — form → API → wallet tx → confirmation

  **What to do**:
  - `/mandates/new` (PRD §12 Screen 2): form fields — Agent (select, seeded `agent-demo-1`), Max amount (USD, presets $10/$50/$100 + custom), Merchant allowlist (chips input, default `shop.example.com`), Expiry (10min/1h/24h presets), Purpose (display-only text)
  - Flow: submit → `POST /mandates` → render review card (policyHash, terms) → wagmi `writeContract` with returned `contractCall` args on AgentPaymentMandate → pending state with spinner → on receipt, `POST /mandates/:id/confirm` → success screen showing mandateId, capabilityToken (copy button + "shown once" warning + a 'Copy agent command' snippet: `bun run agent -- shop --mandate <id> --token <tok> --item usb-c-hub`), explorer tx link
  - Error states: wallet rejected, wrong network, API down — each with retry affordance
  - `data-testid`: `mandate-form, max-amount-input, submit-mandate, sign-tx, success-panel, capability-token, explorer-link`

  **Must NOT do**:
  - No card-entry UI (payment method is mock cardholder auto-provisioned server-side; show informational "Issuer: Mock (Stripe-shaped)" badge instead); no dashboard work (T11/T14)

  **Recommended Agent Profile**:
  - **Category**: `visual-engineering` — Reason: the judged core UX; multi-step async flow design
  - **Skills**: `vercel-react-best-practices`, `playwright`
  - **Skills Evaluated but Omitted**: `tdd` (UI flow QA'd via Playwright)

  **Parallelization**: Can Run In Parallel: YES — Wave 3. Blocks: 14. Blocked By: 3, 6. (Integrates with Task 8's API; develop against shared DTOs + deployed contract directly — if T8 not merged yet, the writeContract path still works and confirm call can be feature-flag stubbed, then unflagged.)

  **References**:
  - PRD §12 Screen 2 field list; PRD §9 /mandates response (contractCall args drive writeContract)
  - `@agentpay/shared` contract.ts abi + DTOs; wagmi useWriteContract + useWaitForTransactionReceipt patterns
  - WHY: capabilityToken shown-once UX mirrors real secret-handling and is the bridge to the agent demo (T13)

  **Acceptance Criteria**:
  - [ ] Playwright (with mock wallet or test key via local injected account): full create flow reaches success-panel with explorer link

  **QA Scenarios**:
  ```
  Scenario: Create mandate end-to-end in browser
    Tool: Playwright (headless, test wallet injected via @wagmi/test or private-key connector for demo mode)
    Preconditions: web + server running, contract deployed, test account funded
    Steps:
      1. goto /mandates/new; fill max-amount-input "50"; keep defaults; click submit-mandate
      2. await review card showing policyHash 0x…; click sign-tx
      3. await [data-testid=success-panel] (timeout 90s — L2 confirmation)
      4. expect capability-token text length > 20; expect explorer-link href contains "sepolia.mantlescan.xyz/tx/"
      5. screenshot
    Expected Result: success panel rendered with token + link
    Evidence: .omo/evidence/task-9-create-flow.png

  Scenario: API down shows recoverable error (negative)
    Tool: Playwright
    Preconditions: web running, server STOPPED
    Steps:
      1. goto /mandates/new; fill form; click submit-mandate
      2. expect visible error state with retry button; no white-screen crash
    Expected Result: graceful error, retry affordance present
    Evidence: .omo/evidence/task-9-api-down.png
  ```

  **Commit**: YES — `feat(web): mandate creation flow`

- [ ] 10. Stripe Issuing adapter stub (env-switchable)

  **What to do**:
  - `apps/server/src/issuer/stripe.ts` — `StripeIssuer implements IssuerAdapter` using the EXACT verified API surface (research bg_5b3f3c8e), via plain `fetch` to `https://api.stripe.com` with `Stripe-Version: 2026-03-25.dahlia` (skip SDK — fewer deps):
    - createCardholder → `POST /v1/issuing/cardholders` (type=individual, status=active)
    - createOneTimeCard → `POST /v1/issuing/cards` with `cardholder, currency, type=virtual, status=active, lifecycle_controls[cancel_after][payment_count]=1`
    - authorize → `POST /v1/test_helpers/issuing/authorizations` (card, amount, currency, merchant_data[...])
    - capture → `POST /v1/test_helpers/issuing/authorizations/:id/capture`
    - getCard → `GET /v1/issuing/cards/:id`
  - Fail-fast behavior: constructor throws `StripeIssuerUnavailable` with actionable message if `STRIPE_SECRET_KEY` missing; factory in `issuer/index.ts` surfaces this at boot when `ISSUER_PROVIDER=stripe`
  - Map card responses to the SAME shape as mock (id, last4, status, lifecycle_controls) — strip everything else; NEVER read/return `number`/`cvc` fields even though test API exposes them
  - README section (3 lines): Korea availability caveat, test-mode-only, top-up funding requirement (`POST /v1/topups destination_balance=issuing`)

  **Must NOT do**:
  - No live-mode support; no webhook endpoint (real-time auth out of MVP — document in the README lines); no retry/queue machinery; do not make mock depend on this file

  **Recommended Agent Profile**:
  - **Category**: `quick` — Reason: thin HTTP mapping over a fully-documented API; research provides exact params
  - **Skills**: none
  - **Skills Evaluated but Omitted**: `tdd` (no Stripe account assumed; QA is offline behavior)

  **Parallelization**: Can Run In Parallel: YES — Wave 3. Blocks: none. Blocked By: 4.

  **References**:
  - Research bg_5b3f3c8e: every endpoint, param name, header, funding step verified against docs.stripe.com (lifecycle_controls path, test_helpers endpoints)
  - `issuer/types.ts` interface from Task 4 — conformance is the whole point
  - WHY: this is the "production-ready story" for judges — credible only if param-accurate

  **Acceptance Criteria**:
  - [ ] `ISSUER_PROVIDER=stripe` without key → boot fails with StripeIssuerUnavailable message; `=mock` boots fine
  - [ ] Typecheck conformance: `StripeIssuer satisfies IssuerAdapter`

  **QA Scenarios**:
  ```
  Scenario: Env switch behaves (mock ok, stripe fail-fast)
    Tool: Bash
    Preconditions: server buildable
    Steps:
      1. ISSUER_PROVIDER=mock bun run dev & sleep 2; curl -s :4242/health | jq -e '.issuer == "mock"'; kill %1
      2. ISSUER_PROVIDER=stripe STRIPE_SECRET_KEY= bun run dev; capture exit/stderr
    Expected Result: step1 healthy; step2 process exits non-zero, stderr contains "StripeIssuerUnavailable" and "STRIPE_SECRET_KEY"
    Evidence: .omo/evidence/task-10-env-switch.txt

  Scenario: Response mapping never exposes card numbers (negative/static)
    Tool: Bash
    Preconditions: stripe.ts complete
    Steps:
      1. grep -nE '\.(number|cvc)\b' apps/server/src/issuer/stripe.ts
    Expected Result: zero matches (grep exit 1)
    Evidence: .omo/evidence/task-10-no-pan-mapping.txt
  ```

  **Commit**: YES — `feat(server): stripe issuing adapter stub`

- [ ] 11. Receipt dashboard UI skeleton (mock data)

  **What to do**:
  - `/dashboard` (PRD §12 Screen 4 + §6.7): mandate list as cards/table with columns — status badge (Active/Spent/Revoked/Expired/Failed with token colors from T6), allowed amount, actual amount, masked payment (`virtual_card_****1234`), merchant, agent ID, created/expires, Mantle tx links (create + spent)
  - Detail panel per mandate: receiptHash, policyHash, timeline (Created → Spent/Failed), "Try reuse" button (disabled w/ tooltip until T14 wires it), Revoke button (visible when Active; wires `revokeMandate` writeContract — this CAN be wired now since it's pure contract interaction)
  - Build against a typed `MandateView[]` fixture module (`fixtures.ts` clearly marked DEMO-ONLY) so layout work is unblocked from T12; data hook `useMandates()` reads fixture behind `NEXT_PUBLIC_USE_FIXTURES=1`, else calls `GET /mandates` (T14 will flip)
  - Empty state: "No mandates yet — create your first one" + CTA
  - `data-testid`: `mandate-list, mandate-card-<id>, status-badge, try-reuse, revoke-mandate, tx-link-create, tx-link-spent`

  **Must NOT do**:
  - No live /agent/pay integration (T14); fixtures must not contain realistic card numbers (last4 only)

  **Recommended Agent Profile**:
  - **Category**: `visual-engineering` — Reason: information-dense judged UI; status system design
  - **Skills**: `vercel-react-best-practices`, `playwright`
  - **Skills Evaluated but Omitted**: `tdd` (Playwright covers)

  **Parallelization**: Can Run In Parallel: YES — Wave 3. Blocks: 14. Blocked By: 6.

  **References**:
  - PRD §6.7 Demo Dashboard field list + §12 Screen 4 — exact columns
  - T6 status color tokens; `@agentpay/shared` MandateView type
  - WHY: the dashboard is where judges SEE the one-time guarantee (Spent badge + dead Try-reuse) — visual clarity is the pitch

  **Acceptance Criteria**:
  - [ ] Dashboard renders fixtures covering ALL five statuses; build passes

  **QA Scenarios**:
  ```
  Scenario: All mandate states render distinctly
    Tool: Playwright
    Preconditions: web dev server, NEXT_PUBLIC_USE_FIXTURES=1
    Steps:
      1. goto /dashboard
      2. expect mandate-list visible with ≥5 cards
      3. for each status in [Active,Spent,Revoked,Expired,Failed]: expect a status-badge with that text and distinct background color (computed style differs)
      4. expect a masked payment matching /virtual_card_\*{4}\d{4}/
      5. screenshot
    Expected Result: 5 distinct badges, masked card format correct
    Evidence: .omo/evidence/task-11-dashboard-states.png

  Scenario: Empty state (negative)
    Tool: Playwright
    Preconditions: fixtures flag off, server returning []
    Steps:
      1. goto /dashboard with empty data
      2. expect empty-state copy + create CTA; no crash, no skeleton-forever
    Expected Result: friendly empty state
    Evidence: .omo/evidence/task-11-empty-state.png
  ```

  **Commit**: YES — `feat(web): receipt dashboard skeleton`

- [ ] 12. /agent/pay orchestrator + on-chain receipts (CORE)

  **What to do**:
  - `POST /agent/pay` (PRD §7 steps 4–6) in `apps/server`:
    1. Parse `AgentPayRequest`; idempotency: if `payment_executions` has row with same (mandate_id, idempotency_key) return stored result; insert `pending` row inside a transaction guarding double-execution (UNIQUE constraint)
    2. Load mandate (DB) + on-chain mandate (publicClient.readContract) → run T8 policy engine → on reject: respond mapped HTTP code + ErrorBody; mark execution row `rejected` with error_code; NO on-chain write for pure policy rejects (mandate must stay Active for Demo B)
    3. On allow: `getIssuer()` → ensure cardholder → `createOneTimeCard({ maxAmountCents })` → `authorize(...)` → on decline: `markFailed(mandateId, failureHash)` on-chain (failure consumes the one-time mandate), respond 402 `issuer_declined`; on approve: `capture(...)`
    4. Compute `receiptHash = keccak256(canonical({ mandateId, amountCents, merchantDomain, cartHash, providerAuthId, timestamp }))`; `walletClient.writeContract markSpent(mandateId, receiptHash, amountCents)` with `--legacy`-style gas (viem default ok), `waitForTransactionReceipt`
    5. Update rows (executions `approved`, mandates `spent`, spent_tx_hash) and respond per PRD §9: `{ status: 'approved', receiptHash, mantleTxHash, maskedPayment: 'virtual_card_****<last4>' }`
  - Reuse double-guard: BEFORE issuer call re-check on-chain `isExecutable`; AFTER markSpent confirm status==Spent. If server crashed between issuer capture and markSpent, a startup reconciler marks orphaned `pending` rows `needs_review` (log only — no auto-retry)
  - Structured log line per decision (redacted logger) — judge-friendly trace: `policy.allow`, `issuer.approved`, `chain.spent tx=0x…`

  **Must NOT do**:
  - No card data in responses/logs (maskedPayment only); no LLM/free-text influence on the allow decision; no background queues; no auto-refund logic

  **Recommended Agent Profile**:
  - **Category**: `ultrabrain` — Reason: the crux — distributed-ish consistency across DB, issuer, and chain with failure-path ordering; highest defect cost
  - **Skills**: `tdd` — rejection matrix + idempotency are table-driven tests
  - **Skills Evaluated but Omitted**: `playwright` (API; UI covered by T14)

  **Parallelization**: Can Run In Parallel: YES — Wave 4 (with 13's early prep, 14's UI work). Blocks: 13, 14. Blocked By: 4, 5, 8.

  **References**:
  - PRD §7 Core Flow steps 4–6, §9 /agent/pay shapes, §11 policy checklist
  - T4 IssuerAdapter (`authorize/capture` semantics: card auto-cancels after capture)
  - T8 policy engine + capability token verification; T3 contract handle (markSpent/markFailed/isExecutable)
  - WHY ordering matters: policy-reject ≠ execution-failure. Demo B REQUIRES the mandate to stay Active after an over-amount attempt, while an issuer decline consumes it via markFailed — getting this wrong breaks the demo narrative
  
  **Acceptance Criteria**:
  - [ ] Demo A/B/C primitive flows pass via curl against live chain (below)
  - [ ] bun test: idempotency (same key → same response, single issuer card created), rejection matrix

  **QA Scenarios**:
  ```
  Scenario: Approved payment writes MandateSpent on Mantle Sepolia
    Tool: Bash (curl + cast)
    Preconditions: server+contract live; fresh Active mandate ($50, shop.example.com) with capabilityToken in hand
    Steps:
      1. curl -s -X POST :4242/agent/pay -H 'content-type: application/json' -d '<AgentPayRequest amountCents=4200 …>' | tee pay.json
      2. jq -e '.status=="approved" and (.mantleTxHash|startswith("0x")) and (.maskedPayment|test("virtual_card_\\*{4}\\d{4}"))' pay.json
      3. cast receipt $(jq -r .mantleTxHash pay.json) --rpc-url $MANTLE_SEPOLIA_RPC_URL | grep -i logs → assert MandateSpent topic present
      4. curl -s :4242/mandates/<id> | jq -e '.status=="Spent"'
    Expected Result: approved, tx mined, event emitted, status Spent
    Evidence: .omo/evidence/task-12-approved-onchain.txt

  Scenario: Over-amount rejected, mandate survives (Demo B negative)
    Tool: Bash
    Preconditions: fresh Active $50 mandate
    Steps:
      1. POST /agent/pay amountCents=7500 → expect HTTP 422, error.code=="amount_exceeds_mandate"
      2. GET /mandates/<id> → status still "Active"; cast call isExecutable(…4200…) still true
    Expected Result: 422 + Active preserved
    Evidence: .omo/evidence/task-12-overamount-active.txt

  Scenario: Reuse rejected at both layers (Demo C negative)
    Tool: Bash
    Preconditions: mandate from approved scenario (Spent)
    Steps:
      1. POST /agent/pay same mandate, new idempotencyKey, amountCents=300 → expect HTTP 409, code=="mandate_already_spent"
      2. cast call isExecutable(<id>, agent, 300, policyHash) → false
    Expected Result: 409; chain agrees false
    Evidence: .omo/evidence/task-12-reuse-blocked.txt
  ```

  **Commit**: YES — `feat(server): agent pay orchestrator + on-chain receipts`

- [ ] 13. Agent CLI live wiring + Demo scenarios A/B/C

  **What to do**:
  - Remove `--dry-run`-only limitation: agent posts to live `/agent/pay`; pretty-print approved result (receiptHash, explorer tx URL, maskedPayment) and declines (error code + human explanation)
  - `scripts/demo.ts` (root, `bun run demo`): orchestrates the full judge demo against running server+web stack:
    - Setup: creates a fresh $50 / `shop.example.com` / 10-min mandate via API + cast (user key from env), captures capabilityToken
    - **Demo A**: agent buys `usb-c-hub` ($42) → assert exit 0 + "approved" + tx hash printed
    - **Demo B**: NEW fresh mandate, agent buys `mech-keyboard` ($75) → assert exit 2 + `amount_exceeds_mandate`; then verify mandate still Active
    - **Demo C**: reuse Demo A's spent mandate for `sticker` ($3) → assert exit 2 + `mandate_already_spent`
    - Prints scoreboard: `A: PASS  B: PASS  C: PASS` with tx links; non-zero exit if any fail
  - Narration pacing flag `--fast` (no sleeps) for QA vs presentation mode (brief pauses)

  **Must NOT do**:
  - No mocking the server in demo script (must hit real stack + real chain); no swallowing assertion failures

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high` — Reason: cross-component integration glue with assertions
  - **Skills**: none
  - **Skills Evaluated but Omitted**: `playwright` (CLI-driven; UI demo is T14)

  **Parallelization**: Can Run In Parallel: YES — Wave 4 (with 14). Blocks: 15. Blocked By: 7, 12.

  **References**:
  - T7 CLI commands/exit codes; T12 endpoint semantics + error codes; PRD §13 Demo Script A/B/C — this implements it verbatim
  - WHY: a one-command repeatable demo de-risks the live hackathon presentation (the actual user goal)

  **Acceptance Criteria**:
  - [ ] `bun run demo --fast` → scoreboard all PASS, exit 0, two real Mantle Sepolia txs (A spent + setup creates)

  **QA Scenarios**:
  ```
  Scenario: Full demo suite passes from one command
    Tool: Bash
    Preconditions: server + contract live, funded user/executor keys in .env
    Steps:
      1. bun run demo --fast | tee demo-out.txt
      2. grep -E 'A: PASS' demo-out.txt && grep -E 'B: PASS' demo-out.txt && grep -E 'C: PASS' demo-out.txt
      3. echo $? + verify two distinct sepolia.mantlescan.xyz/tx/ URLs in output
    Expected Result: exit 0, 3×PASS, real tx links
    Evidence: .omo/evidence/task-13-demo-scoreboard.txt

  Scenario: Demo fails loudly when server down (negative)
    Tool: Bash
    Preconditions: server stopped
    Steps:
      1. bun run demo --fast; capture exit code
    Expected Result: non-zero exit, clear "server unreachable" message, no false PASS
    Evidence: .omo/evidence/task-13-demo-failfast.txt
  ```

  **Commit**: YES — `feat(agent): live wiring + demo scenarios a/b/c`

- [ ] 14. Dashboard live wiring + reuse-demo button + execution status UX

  **What to do**:
  - Flip `useMandates()` to live data: `GET /mandates` list endpoint (add to server if T8 exposed only `/:id` — a simple `GET /mandates?user=<addr>` reading DB+chain) — keep fixtures behind the env flag for offline dev
  - Wire "Try reuse" button: calls `/agent/pay` (server-proxied demo endpoint `POST /mandates/:id/demo-reuse` that crafts a $1 sticker request with the stored… NO — capabilityToken is not stored. Instead: button opens a modal showing the exact agent CLI command to run, and polls mandate status; OR accepts pasted capabilityToken input field for an interactive in-UI decline. Implement the paste-token variant: input + "Attempt payment" → renders the 409 `mandate_already_spent` ErrorBody prominently as the money shot)
  - Live status transitions: after T13 demo runs, dashboard reflects Spent within one poll cycle (poll every 5s or refetch button); spent_tx link clickable to mantlescan
  - Execution status panel (PRD §12 Screen 3 condensed): per-mandate latest execution showing the 4-step trace `Policy ✓ → One-time card ✓ → Paid ✓ → On-chain receipt ✓` (or where it stopped + error code)
  - Final visual polish pass over all pages: spacing, empty/loading states, consistent badge colors

  **Must NOT do**:
  - Never persist or prefill capabilityToken anywhere client-side (sessionStorage included); no new server business logic beyond the list endpoint

  **Recommended Agent Profile**:
  - **Category**: `visual-engineering` — Reason: judged demo surface; async status UX
  - **Skills**: `vercel-react-best-practices`, `playwright`
  - **Skills Evaluated but Omitted**: `web-design-guidelines` (full audit belongs to F-wave)

  **Parallelization**: Can Run In Parallel: YES — Wave 4 (with 13; both depend on 12). Blocks: 15. Blocked By: 9, 11, 12.

  **References**:
  - T11 dashboard skeleton + testids; T12 response/error shapes (the 409 body it must render); PRD §12 Screens 3–4
  - WHY: "Try reuse → 409 on a live UI" is Demo C's visual proof — the single most persuasive judge moment

  **Acceptance Criteria**:
  - [ ] Dashboard shows real mandates incl. one Spent with working spent-tx explorer link
  - [ ] Reuse attempt from UI renders mandate_already_spent error state

  **QA Scenarios**:
  ```
  Scenario: Live Spent mandate visible with on-chain link
    Tool: Playwright
    Preconditions: T13 demo executed at least once; web+server live
    Steps:
      1. goto /dashboard
      2. expect ≥1 status-badge "Spent"; click its mandate-card
      3. expect tx-link-spent href matches /sepolia\.mantlescan\.xyz\/tx\/0x/
      4. expect execution trace shows 4 checkmarks
      5. screenshot
    Expected Result: live data rendered, link valid
    Evidence: .omo/evidence/task-14-live-spent.png

  Scenario: In-UI reuse attempt declined (Demo C visual, negative)
    Tool: Playwright
    Preconditions: a Spent mandate + its capabilityToken (from demo script output)
    Steps:
      1. open Spent mandate detail; click try-reuse; paste token; click attempt
      2. await error panel; expect text contains "mandate_already_spent"; expect status badge still "Spent"
      3. screenshot
    Expected Result: prominent decline rendering, no state corruption
    Evidence: .omo/evidence/task-14-reuse-declined.png
  ```

  **Commit**: YES — `feat(web): live dashboard + reuse demo`

- [ ] 15. Demo runbook + reset command + README + repo hygiene

  **What to do**:
  - `bun run reset`: deletes `agentpay.db` (recreated on boot), prints reminder that on-chain mandates are immutable history (fine — dashboard scopes by fresh DB); leaves contract deployed
  - README.md (the hackathon submission artifact):
    - One-paragraph pitch (from PRD positioning: "one-time, on-chain payment mandates for AI agents — card data never leaves PCI-compliant infrastructure")
    - Architecture diagram (ASCII or mermaid): User/Web ↔ Mantle Sepolia ↔ Orchestrator ↔ IssuerAdapter(mock|stripe) ↔ Agent CLI
    - Deployed contract address + mantlescan link; chain params table (5003, RPC, faucet)
    - Quickstart: env setup (incl. faucet instructions), `bun install`, run server/web, `bun run demo`
    - Demo script A/B/C explanation with expected outputs
    - Security model section: what agent sees vs never sees (table from PRD §11); honest limitations (mock issuer, Stripe test-mode-only + Korea availability caveat, force-post edge out of scope)
  - Repo hygiene: confirm `.env` untracked, evidence dir gitignored, no TODO/FIXME left in src, `bun run typecheck` green across workspaces, kill dead code/unused fixtures flagged during waves

  **Must NOT do**:
  - No overclaiming (no "production-ready", no "PCI certified"); no new features; no CHANGELOG/extra docs files

  **Recommended Agent Profile**:
  - **Category**: `writing` — Reason: submission-quality docs; hygiene is mechanical
  - **Skills**: none
  - **Skills Evaluated but Omitted**: `playwright` (no UI change)

  **Parallelization**: Sequential — Wave 5 (sole task). Blocks: F1–F4. Blocked By: 13, 14.

  **References**:
  - PRD §14 hackathon success metrics + §17 risks (the honest-limitations source); Mantle hackathon judging emphasis (deployed contract, ecosystem fit, Web2 UX) from interview
  - All `.omo/evidence/` files — README's claims must be backed by them
  - WHY: judges read the README first; honesty about mock issuer + a real deployed contract beats vague claims

  **Acceptance Criteria**:
  - [ ] Fresh-clone simulation: following README quickstart verbatim (with provided .env) reaches a passing `bun run demo`
  - [ ] `git status` clean; no secrets in history (`git log -p | grep -ci 'PRIVATE_KEY=0x'` → 0)

  **QA Scenarios**:
  ```
  Scenario: README quickstart is executable truth
    Tool: Bash
    Preconditions: existing .env kept aside; repo state as committed
    Steps:
      1. bun run reset
      2. follow README commands in order (install, dev servers via tmux/background, demo)
      3. bun run demo --fast → expect 3×PASS
    Expected Result: a newcomer path works end-to-end without undocumented steps
    Evidence: .omo/evidence/task-15-quickstart-run.txt

  Scenario: No secret leakage in repo (negative)
    Tool: Bash
    Preconditions: all commits made
    Steps:
      1. git ls-files | grep -x '.env' → expect no match
      2. git log -p | grep -cE '(0x[a-fA-F0-9]{64})' → expect 0 (no raw private keys in history)
      3. grep -rn 'sk_live' . --exclude-dir=node_modules → expect none
    Expected Result: all three checks clean
    Evidence: .omo/evidence/task-15-secret-scan.txt
  ```

  **Commit**: YES — `docs(repo): readme, demo script, reset command`

---

## Final Verification Wave (MANDATORY — after ALL implementation tasks)

> 4 review agents run in PARALLEL. ALL must APPROVE. Present consolidated results to user and get explicit "okay" before completing. Never mark F1–F4 checked before user okay. Rejection → fix → re-run → present again.

- [ ] F1. **Plan Compliance Audit** — `oracle`
  Read this plan end-to-end. For each "Must Have": verify implementation exists (read contract source + forge test output, curl `/agent/pay`, cast call deployed contract). For each "Must NOT Have": search codebase for forbidden patterns (`grep -ri 'cvv\|cardNumber\|4242424242' --include='*' .` excluding node_modules; check for NestJS/Postgres/Redis deps in package.json files; check no live Stripe keys) — reject with file:line if found. Check evidence files exist in `.omo/evidence/` for every task. Compare deliverables list against repo state.
  Output: `Must Have [N/N] | Must NOT Have [N/N] | Tasks [15/15] | VERDICT: APPROVE/REJECT`

- [ ] F2. **Code Quality Review** — `unspecified-high`
  Run `bun run typecheck` (or `tsc --noEmit` per workspace) + `forge build` + `forge test` + `bun test packages/shared`. Review all source files for: `as any`/`@ts-ignore`, empty catches, `console.log` left in server hot paths (structured logger excepted), commented-out code, unused imports, generic names (data/result/temp). Check AI slop: over-abstraction beyond the single IssuerAdapter interface, excessive comments.
  Output: `Build [PASS/FAIL] | Contracts [N pass] | Typecheck [PASS/FAIL] | Files [N clean/N issues] | VERDICT`

- [ ] F3. **Real Manual QA** — `unspecified-high` (+ `playwright` skill)
  Start from clean state: run reset command from Task 15, restart server fresh. Execute EVERY QA scenario from EVERY task (1–15) following exact steps; capture evidence to `.omo/evidence/final-qa/`. Then cross-task integration: full Demo A/B/C through the REAL stack (web UI mandate creation → agent CLI → on-chain receipt visible in dashboard). Edge cases: expired mandate (create with 60s expiry, wait, pay → 410), malformed capability token → 401, server restarted mid-flow → mandate state still consistent from chain+DB.
  Output: `Scenarios [N/N pass] | Integration [3/3 demos] | Edge Cases [3 tested] | VERDICT`

- [ ] F4. **Scope Fidelity Check** — `deep`
  For each task 1–15: read "What to do", read actual diff (`git log --oneline`, `git show`). Verify 1:1 — everything specified was built, nothing beyond spec (no extra endpoints, no extra UI pages, no extra contract functions). Check "Must NOT do" compliance per task. Detect cross-task contamination (e.g., Task 9 touching server files). Flag unaccounted files.
  Output: `Tasks [15/15 compliant] | Contamination [CLEAN/N issues] | Unaccounted [CLEAN/N files] | VERDICT`

---

## Commit Strategy

> One commit per task, made by the executing agent after QA scenarios pass. Conventional commits.

| Task | Message | Pre-commit gate |
|---|---|---|
| 1 | `chore(repo): scaffold bun monorepo + shared package` | `bun test packages/shared` |
| 2 | `feat(contracts): AgentPaymentMandate with one-time lifecycle` | `forge test` |
| 3 | `feat(contracts): deploy to Mantle Sepolia + export address/abi` | `cast call` smoke |
| 4 | `feat(server): mock issuer with single-use virtual cards` | `bun test apps/server` (issuer tests) |
| 5 | `feat(server): hono scaffold, sqlite schema, viem clients` | `curl /health` |
| 6 | `feat(web): next.js scaffold + mantle wallet connect` | Playwright smoke |
| 7 | `feat(agent): scripted demo agent CLI skeleton` | CLI dry-run |
| 8 | `feat(server): policy engine, mandate api, capability tokens` | curl QA |
| 9 | `feat(web): mandate creation flow` | Playwright QA |
| 10 | `feat(server): stripe issuing adapter stub` | env-switch test |
| 11 | `feat(web): receipt dashboard skeleton` | Playwright QA |
| 12 | `feat(server): agent pay orchestrator + on-chain receipts` | curl QA + cast event check |
| 13 | `feat(agent): live wiring + demo scenarios a/b/c` | demo script run |
| 14 | `feat(web): live dashboard + reuse demo` | Playwright QA |
| 15 | `docs(repo): readme, demo script, reset command` | full demo run |

---

## Success Criteria

### Verification Commands
```bash
# Contract guarantees
cd packages/contracts && forge test          # Expected: all tests pass, incl. reuse-block/expiry/over-amount

# Deployed on Mantle Sepolia (hackathon requirement)
cast call $CONTRACT_ADDR "nextMandateId()(uint256)" --rpc-url https://rpc.sepolia.mantle.xyz   # Expected: uint256 ≥ 1

# Demo A/B/C end-to-end
bun run demo                                  # Expected: A approved, B amount_exceeds_mandate, C mandate_already_spent

# Card data leakage: zero hits
grep -rniE '(cvv|cvc|card_number|cardNumber|[0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{4})' \
  --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=lib --exclude-dir=out .  # Expected: no matches outside this plan/README prose
```

### Final Checklist
- [ ] All "Must Have" present
- [ ] All "Must NOT Have" absent
- [ ] Contract deployed + address in README (hackathon submission needs it)
- [ ] Demo A/B/C reproducible from clean state via one command
- [ ] F1–F4 all APPROVE + explicit user okay
