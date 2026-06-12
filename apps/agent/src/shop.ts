import { keccak256, toBytes } from 'viem'
import type { AgentPayRequest, AgentPayResponse, ErrorBody } from '@agentpay/shared'
import { CATALOG, DEMO_MERCHANT } from './catalog.ts'

interface ShopOptions {
  item: string
  mandate: number
  token: string
  dryRun: boolean
  apiUrl: string
  agentId: string
}

function generateIdempotencyKey(): string {
  return crypto.randomUUID()
}

function computeCartHash(item: string, amountCents: number): `0x${string}` {
  const canonical = JSON.stringify({ item, amountCents, merchant: DEMO_MERCHANT.domain })
  return keccak256(toBytes(canonical))
}

export async function shopCommand(opts: ShopOptions): Promise<void> {
  const catalogItem = CATALOG[opts.item]
  if (!catalogItem) {
    console.error(`Unknown item: ${opts.item}. Available: ${Object.keys(CATALOG).join(', ')}`)
    process.exit(1)
  }

  console.error(`\nAgentPay Demo Agent`)
  console.error(`----------------------------------------`)
  console.error(`Selecting item: ${catalogItem.name} ($${(catalogItem.amountCents / 100).toFixed(2)})`)
  console.error(`Merchant: ${DEMO_MERCHANT.domain}`)
  console.error(`Mandate: #${opts.mandate}`)
  console.error(`Checking mandate budget...`)

  const request: AgentPayRequest = {
    mandateId: opts.mandate,
    agentId: opts.agentId,
    amountCents: catalogItem.amountCents,
    currency: 'USD',
    merchant: DEMO_MERCHANT,
    cartHash: computeCartHash(opts.item, catalogItem.amountCents),
    cartSummary: `${catalogItem.name} x 1`,
    capabilityToken: opts.token,
    idempotencyKey: generateIdempotencyKey(),
  }

  if (opts.dryRun) {
    console.error(`\nDRY RUN - Request payload:`)
    console.log(JSON.stringify(request, null, 2))
    console.error(`\nDry run complete. Use without --dry-run to send.`)
    process.exit(0)
  }

  console.error(`Requesting payment...`)

  try {
    const response = await fetch(`${opts.apiUrl}/agent/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })

    const data = (await response.json()) as AgentPayResponse | ErrorBody

    if (response.ok && 'status' in data && data.status === 'approved') {
      console.log(`\nPAYMENT APPROVED`)
      console.log(`----------------------------------------`)
      console.log(`Payment: ${data.maskedPayment}`)
      console.log(`Receipt: ${data.receiptHash}`)
      console.log(`Mantle TX: ${data.mantleTxHash}`)
      console.log(`Explorer: https://sepolia.mantlescan.xyz/tx/${data.mantleTxHash}`)
      process.exit(0)
    } else {
      const err = data as ErrorBody
      console.log(`\nPAYMENT DECLINED`)
      console.log(`----------------------------------------`)
      console.log(`Code: ${err.error?.code ?? 'unknown'}`)
      console.log(`Reason: ${err.error?.message ?? 'Unknown error'}`)
      process.exit(2)
    }
  } catch (err) {
    console.error(`\nUnexpected error:`, err instanceof Error ? err.message : err)
    process.exit(1)
  }
}
