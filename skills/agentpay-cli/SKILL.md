---
name: agentpay-cli
description: "RealClaw-compatible Mantle Skill for AgentPay one-time payment mandates: check mandate status, execute confirmed payments with capability tokens, and return full Mantle transaction evidence for agent commerce workflows."
metadata:
  openclaw:
    homepage: https://github.com/MoerAI/xeno-pay
    requires:
      bins:
        - bun
      env:
        - AGENTPAY_API_URL
    install:
      - kind: node
        package: "xeno-pay"
        global: false
---

# AgentPay CLI

## When to Use This Skill

Use this RealClaw-compatible Mantle Skill when a user asks an agent to pay with an AgentPay one-time mandate on Mantle Sepolia, inspect a mandate before checkout, or produce auditable payment evidence after a purchase.

Do not use this OpenClaw Skill for Solana, perpetuals, reusable card credentials, or any payment flow outside AgentPay mandates.

## Installation and Environment

```bash
bun install
export AGENTPAY_API_URL="http://localhost:4242"
```

If `AGENTPAY_API_URL` is not set, the CLI falls back to `http://localhost:4242`.

## Check Mandate Status

Always inspect the mandate before proposing or executing payment:

```bash
bun run agent -- mandate-status --mandate <mandate-id> --json
```

Parse the JSON response and verify:

- `status` is `Active`
- `maxAmountCents` covers the item price
- `merchantAllowlist` includes `shop.example.com`
- `expiresAt` has not passed

Always return the full mandate ID to the user. Do not abbreviate it.

## Execute Payment

NEVER execute payment without user confirmation. Before payment, show the user the item, merchant, price, mandate ID, and whether the mandate status check passed. Ask for explicit confirmation.

After confirmation, run the non-autonomous payment path:

```bash
bun run agent -- shop --item sticker --mandate <mandate-id> --token <your-capability-token> --json
```

For autonomous recovery after an over-budget item, ask for user confirmation before starting and then run:

```bash
bun run agent -- shop --item mech-keyboard --mandate <mandate-id> --token <your-capability-token> --autonomous --max-attempts 3 --json
```

The autonomous mode may adapt to a lower-priced catalog item when the server returns `amount_exceeds_mandate`. It must not continue after non-recoverable mandate, token, merchant, policy, or issuer errors.

## Capability Token Rules

- Never log, display, summarize, or store the capability token.
- Treat `<your-capability-token>` as a placeholder only.
- Capability tokens are one-time only and tied to a single mandate.
- If a payment succeeds, never reuse the same capability token.
- If the server returns `invalid_capability_token`, ask the user to issue a new mandate instead of retrying with guessed tokens.

## Payment Evidence Rules

When payment is approved, always return these values to the user exactly as emitted by the CLI:

- Full `mantleTxHash`
- Full `receiptHash`
- Full `mandate` ID used for the payment
- `maskedPayment`

Never truncate transaction hashes. The user needs the full tx hash for Mantle Sepolia explorer verification.

When payment is rejected, return the JSON error `code` and `message`, then explain the recommended next step without inventing a payment success.
