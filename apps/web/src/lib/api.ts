import type { MandateView } from '@agentpay/shared'

export const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4242'

export interface ExecutionRow {
  id: number
  mandate_id: number
  amount_cents: number
  currency: string
  merchant_domain: string | null
  status: string
  error_code: string | null
  provider_card_id: string | null
  receipt_hash: `0x${string}` | null
  onchain_tx_hash: `0x${string}` | null
  created_at: number
}

type MandatesResponse = { mandates: MandateView[] } | MandateView[]

export async function fetchMandates(userAddress: string): Promise<MandateView[]> {
  const response = await fetch(`${apiBaseUrl}/mandates?user=${userAddress}`)
  if (!response.ok) throw new Error('Failed to load mandates')

  const body = (await response.json()) as MandatesResponse
  return Array.isArray(body) ? body : body.mandates
}

export async function fetchExecutions(mandateId: number): Promise<ExecutionRow[]> {
  const response = await fetch(`${apiBaseUrl}/mandates/${mandateId}/executions`)
  if (!response.ok) throw new Error('Failed to load executions')

  const body = (await response.json()) as { executions: ExecutionRow[] }
  return body.executions
}

export async function revokeMandateRequest(mandateId: number): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/mandates/${mandateId}/revoke`, { method: 'POST' })
  if (!response.ok) throw new Error('Failed to revoke mandate')
}
