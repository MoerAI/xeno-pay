#!/usr/bin/env bun

import { shopCommand } from './shop.ts'

const args = process.argv.slice(2)
const command = args[0]

function getArg(flag: string): string | undefined {
  const idx = args.indexOf(flag)
  return idx !== -1 ? args[idx + 1] : undefined
}

function hasFlag(flag: string): boolean {
  return args.includes(flag)
}

const API_URL = Bun.env.NEXT_PUBLIC_API_URL ?? Bun.env.API_URL ?? 'http://localhost:4242'
const AGENT_ID = Bun.env.AGENT_ID ?? 'agent-demo-1'

if (command === 'shop') {
  const item = getArg('--item')
  const mandateStr = getArg('--mandate')
  const token = getArg('--token')
  const dryRun = hasFlag('--dry-run')
  const autonomous = hasFlag('--autonomous')
  const maxAttemptsStr = getArg('--max-attempts')
  const maxAttempts = maxAttemptsStr ? parseInt(maxAttemptsStr) : 3

  if (!item) { console.error('Missing --item'); process.exit(1) }
  if (!mandateStr) { console.error('Missing --mandate'); process.exit(1) }
  if (!token) { console.error('Missing --token'); process.exit(1) }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) { console.error('Invalid --max-attempts'); process.exit(1) }

  await shopCommand({
    item,
    mandate: parseInt(mandateStr),
    token,
    dryRun,
    apiUrl: API_URL,
    agentId: AGENT_ID,
    autonomous,
    maxAttempts,
  })
} else {
  console.log('Usage: bun run agent -- shop --item <key> --mandate <id> --token <token> [--dry-run] [--autonomous] [--max-attempts <n>]')
  console.log('Items:', 'usb-c-hub ($42), mech-keyboard ($75), sticker ($3)')
  process.exit(1)
}
