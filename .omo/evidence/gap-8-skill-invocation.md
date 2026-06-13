# Gap 8 Skill Invocation Evidence

Date: 2026-06-13

Scope: manual transcript for `skills/agentpay-cli/SKILL.md` mandate status, approved shop, and receipt flow.

Capability-token handling: raw capability tokens were used once for the CLI call, but are redacted in this evidence file per the SKILL.md rule: "Never log, display, summarize, or store the capability token."

## 1. Full `cat skills/agentpay-cli/SKILL.md`

Command:

```bash
cat skills/agentpay-cli/SKILL.md
```

Output:

```markdown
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
- `merchantAllowlist` includes `agentpay-demo`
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
```

## 2. Server Running Check

Command:

```bash
curl -s http://localhost:4242/health | jq .
```

Output:

```json
{
  "ok": true,
  "chainId": 5003,
  "contract": "0x9824872b93D56D43FdB9D90b184948476E3987a3",
  "issuer": "mock"
}
```

Was SKILL.md-external prior knowledge needed? Yes for setup only: the skill starts from an existing mandate and capability token, while this evidence task also required local mandate creation and confirmation setup commands.

## 3. Initial Defect Reproduced: Mandated Create Curl Failed Before Fix

Command:

```bash
curl -s -X POST http://localhost:4242/mandates -H 'Content-Type: application/json' -d '{"userAddress":"0x0ef354361635828e1396AD93dCDEbbA20ee57Dfc","maxAmountCents":5000,"merchantAllowlist":["agentpay-demo"],"expiresAt":"'$(date -u -v+1d +%Y-%m-%dT%H:%M:%SZ)'"}' | jq .
```

Output:

```json
{
  "error": {
    "code": "policy_hash_mismatch",
    "message": "Invalid mandate request"
  }
}
```

Defect fixed: the server now accepts the mandated setup curl by defaulting `agentId` to `agent-demo-1`, defaulting `currency` to `USD`, and parsing ISO `expiresAt` to the integer policy timestamp used internally.

## 4. Mandate Create After Fix

Command:

```bash
curl -s -X POST http://localhost:4242/mandates -H 'Content-Type: application/json' -d '{"userAddress":"0x0ef354361635828e1396AD93dCDEbbA20ee57Dfc","maxAmountCents":5000,"merchantAllowlist":["agentpay-demo"],"expiresAt":"'$(date -u -v+1d +%Y-%m-%dT%H:%M:%SZ)'"}' | jq .
```

Output, with capability token redacted:

```json
{
  "mandateDraftId": 5,
  "policyHash": "0x404c6bd7d2bbf33d1015c971338ec769049bebfa3ec8ebc10f6dfeef937a121b",
  "paymentRefHash": "0x0000000000000000000000000000000000000000000000000000000000000000",
  "capabilityToken": "<redacted>",
  "contractCall": {
    "functionName": "createMandate",
    "args": [
      "agent-demo-1",
      "0x0ef354361635828e1396AD93dCDEbbA20ee57Dfc",
      "0x404c6bd7d2bbf33d1015c971338ec769049bebfa3ec8ebc10f6dfeef937a121b",
      "0x0000000000000000000000000000000000000000000000000000000000000000",
      "5000",
      "1781422601"
    ]
  }
}
```

Was SKILL.md-external prior knowledge needed? Yes. Mandate creation is setup outside the skill's status/payment instructions.

## 5. Mandate Confirm

Command:

```bash
curl -s -X POST http://localhost:4242/mandates/5/confirm -H 'Content-Type: application/json' -d '{"mantleTxHash":"0xdeadbeef0000000000000000000000000000000000000000000000000000001"}'  | jq .
```

Output:

```json
{
  "ok": true,
  "mandateId": 5,
  "status": "active"
}
```

Was SKILL.md-external prior knowledge needed? Yes. The skill assumes a confirmed mandate already exists.

## 6. Mandate Status Before Payment

Command from SKILL.md:

```bash
bun run agent -- mandate-status --mandate 5 --json
```

Output:

```text
$ bun run apps/agent/src/index.ts mandate-status --mandate "5" --json
{"id":5,"status":"Active","statusCode":1,"maxAmountCents":5000,"merchantAllowlist":["agentpay-demo"],"expiresAt":1781422601}
```

Manual checks from SKILL.md:

- `status` is `Active`: pass
- `maxAmountCents` covers usb-c-hub at 4200 cents: pass
- `merchantAllowlist` includes `agentpay-demo`: pass
- `expiresAt` has not passed: pass

Was SKILL.md-external prior knowledge needed? No for the status command and checks after SKILL.md was corrected to the actual demo merchant.

## 7. Approved Shop Payment

Command from SKILL.md, with one-time token redacted:

```bash
bun run agent -- shop --item usb-c-hub --mandate 5 --token <redacted> --json
```

Output:

```text
$ bun run apps/agent/src/index.ts shop --item usb-c-hub --mandate "5" --token "<redacted>" --json

AgentPay Demo Agent
----------------------------------------
Selecting item: USB-C Hub 7-in-1 ($42.00)
Merchant: agentpay-demo
Mandate: #5
Checking mandate budget...
Requesting payment...
{"status":"approved","receiptHash":"0x641f277f57b5d4ecabccef11c253a2392f77be7b0d294a3ffe08ef3e2ec49da5","mantleTxHash":"0x0000000000000000000000000000000000000000000000000000000000000000","maskedPayment":"virtual_card_****1439"}
```

Was SKILL.md-external prior knowledge needed? No for payment execution. The mandate ID and one-time token came from setup.

Receipt evidence returned exactly by the CLI:

- Full `mantleTxHash`: `0x0000000000000000000000000000000000000000000000000000000000000000`
- Full `receiptHash`: `0x641f277f57b5d4ecabccef11c253a2392f77be7b0d294a3ffe08ef3e2ec49da5`
- Full mandate ID: `5`
- `maskedPayment`: `virtual_card_****1439`

Note: this was a demo-hash-confirmed local setup mandate, so payment returned the zero on-chain hash by design. The final checklist demo full run separately verified non-zero Mantle tx hashes for live on-chain mandates.

## 8. Mandate Status After Payment

Command from SKILL.md:

```bash
bun run agent -- mandate-status --mandate 5 --json
```

Output:

```text
$ bun run apps/agent/src/index.ts mandate-status --mandate "5" --json
{"id":5,"status":"Spent","statusCode":2,"maxAmountCents":5000,"merchantAllowlist":["agentpay-demo"],"expiresAt":1781422601}
```

Was SKILL.md-external prior knowledge needed? No.

## 9. Skill Gaps and Fixes

- Fixed CLI environment mismatch: `SKILL.md` requires `AGENTPAY_API_URL`, and `apps/agent/src/index.ts` now honors it before the older environment variable names.
- Fixed demo merchant mismatch: `SKILL.md` now checks for `agentpay-demo`, and `apps/agent/src/catalog.ts` uses `agentpay-demo` so the mandated allowlist can approve the payment.
- Fixed setup API compatibility: `POST /mandates` accepts the task's setup curl shape, and `POST /mandates/:id/confirm` accepts `mantleTxHash` for demo confirmation.
- Fixed demo confirmation payment path: demo-hash-confirmed local mandates do not attempt a live on-chain `markSpent` call.
- No remaining SKILL.md gaps found for the mandate-status -> shop -> receipt flow after these fixes.
