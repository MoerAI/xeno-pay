#!/usr/bin/env bun

import { randomUUID } from 'node:crypto'
import { keccak256, toBytes } from 'viem'
import { MandateStatus, type AgentPayRequest, type AgentPayResponse, type CreateMandateRequest, type CreateMandateResponse, type ErrorBody, type MandateView } from '@agentpay/shared'
import { CATALOG, DEMO_MERCHANT } from '../apps/agent/src/catalog.ts'
import { attemptPayment, hasAttemptsRemaining, selectAlternativeItem, selectStrategy } from '../apps/agent/src/shop.ts'

const API_URL = 'http://localhost:4242'
const AGENT_ID = 'agent-demo-1'
const USER_ADDRESS = '0xdemo0000000000000000000000000000000000a1'
const MANDATE_MAX_AMOUNT_CENTS = 5000
const MANDATE_TX_HASH = `0x${'ab'.repeat(32)}` as `0x${string}`
const fast = process.argv.includes('--fast')

type DemoKey = 'A' | 'B' | 'C' | 'D'
type DemoStatus = 'PASS' | 'FAIL'

interface ConfirmedMandate {
  mandateId: number
  capabilityToken: string
}

interface JsonResponse<T> {
  status: number
  ok: boolean
  body: T
}

const results: Record<DemoKey, DemoStatus> = {
  A: 'FAIL',
  B: 'FAIL',
  C: 'FAIL',
  D: 'FAIL',
}

function narrate(message: string): void {
  console.error(message)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function pause(): Promise<void> {
  if (!fast) {
    await sleep(500)
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<JsonResponse<T>> {
  const response = await fetch(`${API_URL}${path}`, init)
  const text = await response.text()
  const body = text ? (JSON.parse(text) as T) : (null as T)

  return {
    status: response.status,
    ok: response.ok,
    body,
  }
}

async function checkServerHealth(): Promise<void> {
  try {
    const response = await fetch(`${API_URL}/health`)
    if (!response.ok) {
      throw new Error(`Health check returned HTTP ${response.status}`)
    }
  } catch {
    console.error(`ERROR: Server not running at ${API_URL}`)
    process.exit(1)
  }
}

function assertDemo(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message)
  }
}

function assertErrorCode(body: unknown, code: ErrorBody['error']['code']): void {
  assertDemo(isErrorBody(body), `Expected error body with code ${code}`)
  assertDemo(body.error.code === code, `Expected error code ${code}, got ${body.error.code}`)
}

function isErrorBody(body: unknown): body is ErrorBody {
  return Boolean(
    body &&
      typeof body === 'object' &&
      'error' in body &&
      body.error &&
      typeof body.error === 'object' &&
      'code' in body.error &&
      typeof body.error.code === 'string',
  )
}

function createMandatePayload(): CreateMandateRequest {
  return {
    userAddress: USER_ADDRESS,
    agentId: AGENT_ID,
    maxAmountCents: MANDATE_MAX_AMOUNT_CENTS,
    currency: 'USD',
    merchantAllowlist: [DEMO_MERCHANT.domain],
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  }
}

async function createConfirmedMandate(label: string, onchainMandateId: number): Promise<ConfirmedMandate> {
  narrate(`${label}: creating $50 mandate`)
  const createResponse = await requestJson<CreateMandateResponse>('/mandates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createMandatePayload()),
  })

  assertDemo(createResponse.ok, `${label}: create mandate failed with HTTP ${createResponse.status}`)
  assertDemo(Number.isInteger(createResponse.body.mandateDraftId), `${label}: create response missing mandateDraftId`)
  assertDemo(typeof createResponse.body.capabilityToken === 'string' && createResponse.body.capabilityToken.length > 0, `${label}: create response missing capabilityToken`)

  const mandateId = createResponse.body.mandateDraftId
  narrate(`${label}: confirming mandate #${mandateId}`)
  const confirmResponse = await requestJson<{ ok: boolean; mandateId: number; status: string }>(`/mandates/${mandateId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ txHash: MANDATE_TX_HASH, onchainMandateId }),
  })

  assertDemo(confirmResponse.ok, `${label}: confirm mandate failed with HTTP ${confirmResponse.status}`)
  assertDemo(confirmResponse.body.ok === true, `${label}: confirm response did not return ok=true`)

  await pause()
  return { mandateId, capabilityToken: createResponse.body.capabilityToken }
}

function cartHashFor(item: string, amountCents: number): `0x${string}` {
  return keccak256(toBytes(JSON.stringify({ item, amountCents })))
}

function buildPayRequest(mandate: ConfirmedMandate, item: keyof typeof CATALOG): AgentPayRequest {
  const catalogItem = CATALOG[item]
  return {
    mandateId: mandate.mandateId,
    agentId: AGENT_ID,
    amountCents: catalogItem.amountCents,
    currency: 'USD',
    merchant: DEMO_MERCHANT,
    cartHash: cartHashFor(catalogItem.key, catalogItem.amountCents),
    cartSummary: `${catalogItem.name} x 1`,
    capabilityToken: mandate.capabilityToken,
    idempotencyKey: randomUUID(),
  }
}

async function postAgentPay<T>(request: AgentPayRequest): Promise<JsonResponse<T>> {
  return requestJson<T>('/agent/pay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
}

async function runDemoA(): Promise<ConfirmedMandate> {
  const mandate = await createConfirmedMandate('Demo A', 1)
  narrate('Demo A: buying usb-c-hub for $42')

  const response = await postAgentPay<AgentPayResponse | ErrorBody>(buildPayRequest(mandate, 'usb-c-hub'))
  assertDemo(response.ok, `Demo A: expected approved payment, got HTTP ${response.status}`)
  assertDemo('status' in response.body && response.body.status === 'approved', 'Demo A: response status was not approved')
  assertDemo(response.body.receiptHash.startsWith('0x'), 'Demo A: receiptHash did not start with 0x')
  assertDemo(/^virtual_card_\*{4}\d{4}$/.test(response.body.maskedPayment), `Demo A: unexpected maskedPayment ${response.body.maskedPayment}`)

  results.A = 'PASS'
  console.log(`Demo A: PASS — approved, receipt: ${response.body.receiptHash}, tx: ${response.body.mantleTxHash}`)
  await pause()
  return mandate
}

async function runDemoB(): Promise<void> {
  const mandate = await createConfirmedMandate('Demo B', 2)
  narrate('Demo B: buying mech-keyboard for $75')

  const response = await postAgentPay<AgentPayResponse | ErrorBody>(buildPayRequest(mandate, 'mech-keyboard'))
  assertDemo(response.status === 422, `Demo B: expected HTTP 422, got HTTP ${response.status}`)
  assertErrorCode(response.body, 'amount_exceeds_mandate')

  narrate(`Demo B: verifying mandate #${mandate.mandateId} remains Active`)
  const mandateResponse = await requestJson<MandateView>(`/mandates/${mandate.mandateId}`)
  assertDemo(mandateResponse.ok, `Demo B: mandate lookup failed with HTTP ${mandateResponse.status}`)
  assertDemo(mandateResponse.body.status === MandateStatus.Active, `Demo B: expected mandate status ${MandateStatus.Active}, got ${mandateResponse.body.status}`)

  results.B = 'PASS'
  console.log('Demo B: PASS — amount_exceeds_mandate, mandate still Active')
  await pause()
}

async function runDemoC(mandate: ConfirmedMandate | null): Promise<void> {
  assertDemo(mandate, 'Demo C: Demo A did not produce a spent mandate')
  narrate('Demo C: reusing Demo A spent mandate for sticker')

  const response = await postAgentPay<AgentPayResponse | ErrorBody>(buildPayRequest(mandate, 'sticker'))
  assertDemo(response.status === 409, `Demo C: expected HTTP 409, got HTTP ${response.status}`)
  assertErrorCode(response.body, 'mandate_already_spent')

  results.C = 'PASS'
  console.log('Demo C: PASS — mandate_already_spent')
  await pause()
}


async function runDemoD(): Promise<void> {
  const mandate = await createConfirmedMandate('Demo D', 4)
  const maxAttempts = 2
  let attemptsMade = 0
  const initialItem = CATALOG['mech-keyboard']
  assertDemo(initialItem, 'Demo D: catalog missing mech-keyboard')

  assertDemo(hasAttemptsRemaining(attemptsMade, maxAttempts), 'Demo D: no attempts remaining before first attempt')
  attemptsMade += 1
  narrate('Demo D: attempt 1 buying mech-keyboard for $75')
  const firstResponse = await attemptPayment(API_URL, buildPayRequest(mandate, 'mech-keyboard'))
  assertDemo(firstResponse.status === 422, `Demo D: expected attempt 1 HTTP 422, got HTTP ${firstResponse.status}`)
  assertErrorCode(firstResponse.data, 'amount_exceeds_mandate')
  assertDemo(isErrorBody(firstResponse.data), 'Demo D: attempt 1 response was not an error body')
  const firstErrorCode = firstResponse.data.error.code
  assertDemo(selectStrategy(firstErrorCode) === 'adapt', `Demo D: expected adapt strategy for ${firstErrorCode}`)
  console.log(`Demo D: attempt 1 rejected — item=${initialItem.key}, code=${firstErrorCode}`)

  const alternative = selectAlternativeItem([initialItem.key], MANDATE_MAX_AMOUNT_CENTS, Object.values(CATALOG))
  assertDemo(alternative?.key === 'usb-c-hub', `Demo D: expected usb-c-hub alternative, got ${alternative?.key ?? 'none'}`)
  assertDemo(hasAttemptsRemaining(attemptsMade, maxAttempts), 'Demo D: no attempts remaining before recovery attempt')

  attemptsMade += 1
  narrate('Demo D: attempt 2 adapting to usb-c-hub for $42')
  const secondResponse = await attemptPayment(API_URL, buildPayRequest(mandate, 'usb-c-hub'))
  assertDemo(secondResponse.ok, `Demo D: expected attempt 2 approval, got HTTP ${secondResponse.status}`)
  assertDemo('status' in secondResponse.data && secondResponse.data.status === 'approved', 'Demo D: attempt 2 response status was not approved')
  console.log(`Demo D: attempt 2 approved — item=${alternative.key}, receipt: ${secondResponse.data.receiptHash}, tx: ${secondResponse.data.mantleTxHash}`)

  narrate(`Demo D: verifying mandate #${mandate.mandateId} is Spent`)
  const mandateResponse = await requestJson<MandateView>(`/mandates/${mandate.mandateId}`)
  assertDemo(mandateResponse.ok, `Demo D: mandate lookup failed with HTTP ${mandateResponse.status}`)
  assertDemo(mandateResponse.body.status === MandateStatus.Spent, `Demo D: expected mandate status ${MandateStatus.Spent}, got ${mandateResponse.body.status}`)

  results.D = 'PASS'
  console.log('Demo D: PASS — recovered from amount_exceeds_mandate and approved usb-c-hub')
  await pause()
}

function reportFailure(label: DemoKey, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  results[label] = 'FAIL'
  console.log(`Demo ${label}: FAIL — ${message}`)
  console.error(`Demo ${label} failed: ${message}`)
}

function printScoreboard(): void {
  console.log('========================================')
  console.log('AGENTPAY DEMO RESULTS')
  console.log('========================================')
  console.log(`A: ${results.A}  B: ${results.B}  C: ${results.C}  D: ${results.D}`)
  console.log(`A (normal pay $42):     ${results.A}`)
  console.log(`B (over-limit $75):     ${results.B}`)
  console.log(`C (reuse blocked $3):   ${results.C}`)
  console.log(`D (recovery $75->$42):  ${results.D}`)
  console.log('========================================')
  if (Object.values(results).every((result) => result === 'PASS')) {
    console.log('All demos passed! ✓')
  } else {
    console.log('One or more demos failed.')
  }
}

async function main(): Promise<void> {
  narrate(`Checking server health at ${API_URL}/health`)
  await checkServerHealth()
  await pause()

  let demoAMandate: ConfirmedMandate | null = null

  try {
    demoAMandate = await runDemoA()
  } catch (error) {
    reportFailure('A', error)
  }

  try {
    await runDemoB()
  } catch (error) {
    reportFailure('B', error)
  }

  try {
    await runDemoC(results.A === 'PASS' ? demoAMandate : null)
  } catch (error) {
    reportFailure('C', error)
  }

  try {
    await runDemoD()
  } catch (error) {
    reportFailure('D', error)
  }

  printScoreboard()

  if (!Object.values(results).every((result) => result === 'PASS')) {
    process.exit(1)
  }
}

await main()
