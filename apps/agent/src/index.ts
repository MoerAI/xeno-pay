#!/usr/bin/env bun

import { MandateStatus, type ErrorBody, type MandateView } from '@agentpay/shared'
import { fetchPaid, shopCommand } from './shop.ts'

const args = process.argv.slice(2)
const command = args[0]

function getArg(flag: string): string | undefined {
  const idx = args.indexOf(flag)
  return idx !== -1 ? args[idx + 1] : undefined
}

function hasFlag(flag: string): boolean {
  return args.includes(flag)
}

function parsePositiveInt(value: string | undefined): number {
  if (!value) return NaN
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : NaN
}

const API_URL = Bun.env.AGENTPAY_API_URL ?? Bun.env.NEXT_PUBLIC_API_URL ?? Bun.env.API_URL ?? 'http://localhost:4242'
const AGENT_ID = Bun.env.AGENT_ID ?? 'agent-demo-1'
const json = hasFlag('--json')

interface MandateStatusOutput {
  id: number
  status: string
  statusCode: MandateStatus
  maxAmountCents: number
  merchantAllowlist: string[]
  expiresAt: number
}

function usage(): string {
  return [
    'Usage:',
    '  bun run agent -- shop --item <key> --mandate <id> --token <token> [--dry-run] [--autonomous] [--max-attempts <n>] [--json]',
    '  bun run agent -- mandate-status --mandate <id> [--json]',
    '  bun run agent -- fetch-paid --resource <path> --mandate <id> --token <token> [--json]',
    'Items: usb-c-hub ($42), mech-keyboard ($75), sticker ($3)',
  ].join('\n')
}

function fail(message: string, exitCode = 1): never {
  console.error(message)
  console.error(usage())
  if (json) console.log(JSON.stringify({ error: { code: 'cli_usage_error', message } }))
  process.exit(exitCode)
}

function mandateStatusName(status: MandateStatus): string {
  return MandateStatus[status] ?? `unknown(${status})`
}

function formatMandateStatus(mandate: MandateView): MandateStatusOutput {
  return {
    id: mandate.id,
    status: mandateStatusName(mandate.status),
    statusCode: mandate.status,
    maxAmountCents: mandate.maxAmountCents,
    merchantAllowlist: mandate.merchantAllowlist,
    expiresAt: mandate.expiresAt,
  }
}

async function mandateStatusCommand(mandateId: number): Promise<void> {
  try {
    const response = await fetch(`${API_URL}/mandates/${mandateId}`)
    const data = (await response.json()) as MandateView | ErrorBody

    if (!response.ok) {
      const err = data as ErrorBody
      const code = err.error?.code ?? 'mandate_status_failed'
      const message = err.error?.message ?? `HTTP ${response.status}`
      console.error(`Mandate status failed: ${message}`)
      if (json) console.log(JSON.stringify({ error: { code, message } }))
      process.exit(2)
    }

    const status = formatMandateStatus(data as MandateView)

    if (json) {
      console.log(JSON.stringify(status))
    } else {
      console.log(`Mandate #${status.id}`)
      console.log(`Status: ${status.status}`)
      console.log(`Max amount: $${(status.maxAmountCents / 100).toFixed(2)}`)
      console.log(`Merchant allowlist: ${status.merchantAllowlist.join(', ')}`)
      console.log(`Expires at: ${status.expiresAt}`)
    }

    process.exit(0)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`Mandate status failed: ${message}`)
    if (json) console.log(JSON.stringify({ error: { code: 'network_error', message } }))
    process.exit(1)
  }
}

if (command === 'shop') {
  const item = getArg('--item')
  const mandateStr = getArg('--mandate')
  const mandate = parsePositiveInt(mandateStr)
  const token = getArg('--token')
  const dryRun = hasFlag('--dry-run')
  const autonomous = hasFlag('--autonomous')
  const maxAttemptsStr = getArg('--max-attempts')
  const maxAttempts = maxAttemptsStr ? Number(maxAttemptsStr) : 3

  if (!item) fail('Missing --item')
  if (!mandateStr) fail('Missing --mandate')
  if (!Number.isInteger(mandate)) fail('Invalid --mandate')
  if (!token) fail('Missing --token')
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) fail('Invalid --max-attempts')

  await shopCommand({
    item,
    mandate,
    token,
    dryRun,
    apiUrl: API_URL,
    agentId: AGENT_ID,
    autonomous,
    maxAttempts,
    json,
  })
} else if (command === 'mandate-status') {
  const mandateStr = getArg('--mandate')
  const mandate = parsePositiveInt(mandateStr)

  if (!mandateStr) fail('Missing --mandate')
  if (!Number.isInteger(mandate) || mandate < 1) fail('Invalid --mandate')

  await mandateStatusCommand(mandate)
} else if (command === 'fetch-paid') {
  const resource = getArg('--resource') ?? '/paid/quote'
  const mandateIdStr = getArg('--mandate')
  const capabilityToken = getArg('--token')
  const isJson = hasFlag('--json')

  if (!mandateIdStr || !capabilityToken) {
    console.error('Usage: fetch-paid --resource <path> --mandate <id> --token <tok> [--json]')
    process.exit(1)
  }

  const mandateId = parsePositiveInt(mandateIdStr)
  if (!Number.isInteger(mandateId)) {
    console.error('--mandate must be a positive integer')
    process.exit(1)
  }

  await fetchPaid({ apiUrl: API_URL, resource, mandateId, capabilityToken, json: isJson })
} else {
  fail(command ? `Unknown command: ${command}` : 'Missing command')
}
