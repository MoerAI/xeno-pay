# AgentPay: One-Time Payment Mandates for AI Agents

> Mantle Turing Test Hackathon 2026, Agentic Economy Track

## What It Does

AgentPay lets users grant AI agents a **one-time, on-chain payment authorization** on Mantle Sepolia. The agent never sees card data. It only holds a capability token. After one successful payment, the mandate is permanently spent on-chain and reuse is cryptographically impossible.

**Demo scenarios:**

- **A, Normal pay**: Agent buys USB-C Hub ($42) against a $50 mandate → approved, receipt hash recorded (on-chain `MandateSpent` event when contract is deployed)
- **B, Over-limit**: Agent requests $75 against $50 mandate, `amount_exceeds_mandate`, mandate stays Active
- **C, Reuse blocked**: Agent tries to reuse the spent mandate, `mandate_already_spent` (409)
- **D, Autonomous recovery**: Agent requests mech-keyboard ($75) against $50 mandate → `amount_exceeds_mandate` → agent queries mandate limit → adapts to usb-c-hub ($42) → approved. No human intervention.

## Why This Matters

AI agent commerce usually means giving an agent reusable card credentials or a broad account session. If the agent is compromised through prompt injection, logs, or token leakage, the attacker can expose the full payment method and keep spending until the card is blocked.

AgentPay changes the failure mode. The user signs one on-chain mandate for one payment, with a merchant and amount policy. The agent only receives a capability token, so compromise is capped to that mandate limit and that single execution.

The first buyers are agent platforms that need delegated checkout, RealClaw-class commerce agents, subscription or procurement automation teams, and B2B agent treasury workflows that need auditable spend controls.

Revenue candidates are a mandate issuance fee, a small payment spread, or issuer interchange share where card program rules allow it. These are candidate models only, not projected revenue claims.

Mantle matters because low gas makes per-mandate receipts practical. Even small agent payments can afford an on-chain spend record without turning the chain write into the largest cost in the flow.

## Architecture

```text
User/Web (Next.js + wagmi)
    |  createMandate() tx
    v
Mantle Sepolia (AgentPaymentMandate.sol)
    |  policyHash stored on-chain
    v
Payment Orchestrator (Hono + SQLite)
    |  policy engine + capability token verify
    v
IssuerAdapter (Mock | Stripe stub)
    |  one-time virtual card, auto-canceled after 1 payment
    v
markSpent() tx -> Mantle Sepolia
    |
    v
Agent CLI (scripted, deterministic)
```

**Security model:**

| What the agent sees | What the agent never sees |
|---|---|
| Mandate ID | Card number / CVV / expiry |
| Capability token (one-time) | Issuer cardholder ID |
| Receipt hash | Raw payment method data |
| Mantle tx hash | Policy hash internals |

## Contract

- **Network**: Mantle Sepolia, chain 5003
- **Contract**: `AgentPaymentMandate.sol`, [0x9824872b93D56D43FdB9D90b184948476E3987a3](https://sepolia.mantlescan.xyz/address/0x9824872b93D56D43FdB9D90b184948476E3987a3)
- **Explorer**: <https://sepolia.mantlescan.xyz/>
- **Faucet**: <https://faucet.sepolia.mantle.xyz/>

## Stack

| Layer | Tech |
|---|---|
| Smart contract | Solidity 0.8.23, Foundry (13 tests) |
| Payment orchestrator | Hono + bun:sqlite (Bun runtime) |
| Web app | Next.js 14 App Router + wagmi + RainbowKit |
| Agent CLI | Bun TypeScript CLI |
| Shared types | `@agentpay/shared` (policyHash, DTOs) |

## Quickstart

### Prerequisites

- [Bun](https://bun.sh) >= 1.0
- [Foundry](https://getfoundry.sh) for contract tests
- A funded Mantle Sepolia wallet for deployment

### 1. Install dependencies

```bash
bun install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env:
# - DEPLOYER_PRIVATE_KEY: funded Mantle Sepolia wallet key
# - EXECUTOR_PRIVATE_KEY: same key for the demo
# - EXECUTOR_ADDRESS: corresponding address
# - CAPABILITY_TOKEN_SECRET: any random 32+ char string
```

### 3. Deploy contract, requires funded wallet

```bash
cd packages/contracts
forge script script/Deploy.s.sol:Deploy --rpc-url mantle_sepolia --broadcast --legacy
# Copy CONTRACT_ADDRESS from output, then update .env and NEXT_PUBLIC_CONTRACT_ADDRESS
```

### 4. Start the server

```bash
cd apps/server && bun run dev
# Server starts on http://localhost:4242
```

### 5. Start the web app

```bash
cd apps/web && bun run dev
# Web app starts on http://localhost:3000
```

### 6. Run the demo

```bash
bun run demo --fast
# Expected output:
# A (normal pay $42):     PASS
# B (over-limit $75):     PASS
# C (reuse blocked $3):   PASS
# D (autonomous recovery): PASS
```

### Reset for a fresh demo

```bash
bun run reset
# Deletes apps/server/agentpay.db; restart server to recreate it
```

## API Reference

| Endpoint | Description |
|---|---|
| `POST /mandates` | Create mandate draft, returns capabilityToken shown once |
| `POST /mandates/:id/confirm` | Confirm on-chain tx, activates mandate |
| `GET /mandates/:id` | Get mandate status from DB plus on-chain references |
| `GET /mandates` | List mandates, filter by `?user=<addr>` |
| `GET /mandates/:id/executions` | List the latest execution attempts for a mandate |
| `POST /mandates/:id/revoke` | Revoke an active mandate in local state |
| `POST /agent/pay` | Agent payment request, policy + issuer + on-chain receipt |

## Pay-Per-Request (402 Negotiation)

AgentPay supports HTTP-native payment gating through the **Mandate Payment Negotiation (MPN)** protocol. Any server resource can be gated so that agents must present a valid mandate authorization before receiving a response.

### Flow

1. **Agent requests a resource**, `GET /paid/quote` with no auth header
2. **Server responds `402 Payment Required`**, includes `Mandate-Payment-Required` header, a base64 JSON challenge with offer details
3. **Agent decodes the challenge**, builds a `Mandate-Payment-Authorization` header with mandate ID and capability token, then retries
4. **Server reserves the mandate, runs the handler, then captures after success**, policy to issuer to on-chain `markSpent`, then responds `200` with `Mandate-Payment-Receipt` header
5. **Reuse is blocked**, a second request with the same mandate returns `409 mandate_already_spent`

### Middleware Contract

The MPN middleware takes an exclusive pre-execution reservation on the mandate, runs the protected handler, and captures payment plus marks the mandate spent only after the handler has produced a successful (`<400`) response. If capture fails after the handler succeeds, the protected body is suppressed and the agent receives the payment failure instead.

This middleware is intended for read-only or idempotent resources such as `GET /paid/quote`. Side-effectful handlers should settle inside their own workflow or implement compensation, because HTTP can only guarantee that capture does not happen before a successful response is generated; it cannot guarantee that the client actually received that response. Agents should use idempotency keys and receipt retry paths for recovery.

### Headers

| Header | Direction | Description |
|---|---|---|
| `Mandate-Payment-Required` | Server to Agent | Base64 challenge: offer ID, amount, merchant, resource |
| `Mandate-Payment-Authorization` | Agent to Server | Base64 authorization: mandate ID, capability token, cart hash |
| `Mandate-Payment-Receipt` | Server to Agent | Base64 receipt: receipt hash, Mantle tx hash, amount |

### Demo Resource

```text
GET /paid/quote
```

Returns `{ quote: { item: "premium-data", priceCents: 2500 }, generatedAt: <timestamp> }` once authorized. Costs $25.00 against the active mandate.

### Agent CLI

```bash
bun run agent -- fetch-paid --resource /paid/quote --mandate <id> --token <tok> [--json]
```

The CLI handles the 402 round trip transparently: decodes the challenge, sends the authorization, and prints the settled receipt. Exit codes: `0` settled, `2` mandate terminal (spent/revoked/expired), `1` network error.

## RealClaw Integration (Expansion Track)

This project follows the "Mantle projects: Extend RealClaw with Mantle-compatible Skills" path from the official hackathon evaluation criteria.

RealClaw officially supports Mantle alongside Solana. AgentPay packages its CLI as a RealClaw-compatible Skill so an agent can inspect a mandate, attempt a purchase, and run the autonomous recovery path through the same local commands used in the demo.

```bash
npx skills add https://github.com/MoerAI/xeno-pay
```

RealClaw is currently in invite-only beta. The skill package is structured to be compatible with the OpenClaw/RealClaw skill format (`npx skills add`), and can be verified by examining `skills/agentpay-cli/SKILL.md` against the official reference format.

## Judging Criteria Mapping

| 기준 | 우리의 답 | 증빙(커맨드/링크/파일) |
|---|---|---|
| 공통평가 1. 기술성(15점) | Smart contract has 13 Foundry tests, the server has 23 tests, typecheck is wired, and the contract is deployed on Mantle Sepolia. | `cd packages/contracts && forge test -v`; `bun test apps/server`; `bun run typecheck`; [`AgentPaymentMandate.sol on MantleScan`](https://sepolia.mantlescan.xyz/address/0x9824872b93D56D43FdB9D90b184948476E3987a3) |
| 공통평가 2. 생태계 적합성(10점) | AgentPay uses Mantle Sepolia for the mandate registry and writes per-mandate spend receipts to a low-gas L2. | Network chain 5003 in `README.md`; contract `0x9824872b93D56D43FdB9D90b184948476E3987a3`; explorer <https://sepolia.mantlescan.xyz/> |
| 공통평가 3. 사업 가능성(10점) | The "Why This Matters" section frames the agent credential risk, target buyers, and three revenue candidates without projected revenue claims. | `grep -A 30 "Why This Matters" README.md` |
| 공통평가 4. 혁신성(10점) | One-time capability tokens pair with on-chain spend proof, so mandate reuse is cryptographically blocked after the first successful payment. | `cd packages/contracts && forge test -v`; `test_RevertWhen_MarkSpentTwice`; Demo C in `bun run demo --fast` |
| 공통평가 5. 사용자 경험(5점) | The repo supports a one-command demo, web dashboard, and reset command for repeatable judging. | `bun run demo --fast`; `cd apps/web && bun run dev`; `bun run reset` |
| 에이전트 이코노미 6. 컴포넌트 통합 깊이 | `skills/agentpay-cli/SKILL.md` defines a RealClaw-compatible Mantle Skill with JSON-safe commands for mandate inspection and shopping. | `skills/agentpay-cli/SKILL.md`; `bun run agent -- mandate-status --mandate <id> --json`; `bun run agent -- shop --item <item> --mandate <id> --token <tok> --json` |
| 에이전트 이코노미 7. 자율성(다단계 추론·적응·자율 복구) | Demo D rejects `mech-keyboard` with `amount_exceeds_mandate`, calls `selectAlternativeItem()`, retries with `usb-c-hub`, and gets approved without human input. | `bun run demo --fast`; `bun run agent -- shop --item mech-keyboard --mandate <id> --token <tok> --autonomous` |
| 에이전트 이코노미 8. 유스케이스 타당성 | An agent can pay for digital goods on behalf of a user without ever seeing card credentials. | Security model table in `README.md`; `POST /agent/pay`; `skills/agentpay-cli/SKILL.md` |
| 에이전트 이코노미 9. 검증 가능한 데모 | `bun run demo --fast` proves A/B/C/D, with MantleScan links through the deployed contract and gap-6 evidence when live transaction hashes are present. | `bun run demo --fast`; [`AgentPaymentMandate.sol on MantleScan`](https://sepolia.mantlescan.xyz/address/0x9824872b93D56D43FdB9D90b184948476E3987a3); see gap-6 evidence |

## Limitations (Honest)

- **Mock issuer primary**: Korea is not in Stripe Issuing availability. Test-mode cards cannot pay real merchants. The `IssuerAdapter` interface is Stripe-shaped for a real swap-in through `ISSUER_PROVIDER=stripe`.
- **Stripe adapter**: Test-mode only. Requires `STRIPE_SECRET_KEY` and Issuing top-up funding. Not used in the demo.
- **Force-post edge case**: Out of scope for the hackathon demo.
- **No mainnet**: Mantle Sepolia only.

## Contract Tests

```bash
cd packages/contracts && forge test -v
# 13 tests, including test_RevertWhen_MarkSpentTwice, the reuse-block proof
```
