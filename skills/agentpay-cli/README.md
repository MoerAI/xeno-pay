# AgentPay CLI Skill

RealClaw Expansion Track: Mantle-compatible Skill for one-time AgentPay payment mandates on Mantle Sepolia.

This OpenClaw Skill helps agents inspect an AgentPay mandate, ask for explicit user confirmation, execute a confirmed payment, and return full transaction evidence without exposing reusable card credentials.

## Install

From a RealClaw-compatible skills environment:

```bash
npx skills add https://github.com/MoerAI/xeno-pay
```

Install the project dependencies before using the CLI locally:

```bash
bun install
export AGENTPAY_API_URL="http://localhost:4242"
```

`AGENTPAY_API_URL` is optional when the local API server is available at `http://localhost:4242`.

## Usage Examples

Check a mandate before checkout:

```bash
bun run agent -- mandate-status --mandate <mandate-id> --json
```

Execute a confirmed payment:

```bash
bun run agent -- shop --item sticker --mandate <mandate-id> --token <your-capability-token> --json
```

Execute a confirmed autonomous recovery attempt:

```bash
bun run agent -- shop --item mech-keyboard --mandate <mandate-id> --token <your-capability-token> --autonomous --max-attempts 3 --json
```

Approved JSON includes `status`, `receiptHash`, `mantleTxHash`, and `maskedPayment`. Rejected JSON includes `error.code` and `error.message`.

## Safety Rules

- Never execute payment without explicit user confirmation.
- Never print or store capability tokens.
- Treat capability tokens as one-time only.
- Always return the full Mantle transaction hash, receipt hash, and mandate ID after an approved payment.
