# AgentPay: One-Time Payment Mandates for AI Agents

> Mantle Turing Test Hackathon 2026, Agentic Economy Track

## What It Does

AgentPay lets users grant AI agents a **one-time, on-chain payment authorization** on Mantle Sepolia. The agent never sees card data. It only holds a capability token. After one successful payment, the mandate is permanently spent on-chain and reuse is cryptographically impossible.

**Demo scenarios:**

- **A, Normal pay**: Agent buys USB-C Hub ($42) against a $50 mandate → approved, receipt hash recorded (on-chain `MandateSpent` event when contract is deployed)
- **B, Over-limit**: Agent requests $75 against $50 mandate, `amount_exceeds_mandate`, mandate stays Active
- **C, Reuse blocked**: Agent tries to reuse the spent mandate, `mandate_already_spent` (409)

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
