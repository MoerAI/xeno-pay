#!/usr/bin/env bun

import { randomUUID } from 'node:crypto'
import { createPublicClient, createWalletClient, fallback, http, keccak256, toBytes } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { mantleSepoliaTestnet } from 'viem/chains'
import { decodeChallenge, decodeReceipt, encodeAuthorization, MandateStatus, type AgentPayRequest, type AgentPayResponse, type CreateMandateRequest, type CreateMandateResponse, type ErrorBody, type MandateView, type PaymentAuthorization, type PaymentChallenge } from '@agentpay/shared'
import { CATALOG, DEMO_MERCHANT } from '../apps/agent/src/catalog.ts'
import { attemptPayment, hasAttemptsRemaining, selectAlternativeItem, selectStrategy } from '../apps/agent/src/shop.ts'

const API_URL = 'http://localhost:4242'
const AGENT_ID = 'agent-demo-1'
const USER_ADDRESS = '0xdemo0000000000000000000000000000000000a1'
const MANDATE_MAX_AMOUNT_CENTS = 5000
const MANDATE_TX_HASH = `0x${'ab'.repeat(32)}` as `0x${string}`
const ZERO_ADDRESS = `0x${'00'.repeat(20)}` as `0x${string}`
const fast = process.argv.includes('--fast')

type DemoKey = 'A' | 'B' | 'C' | 'D' | 'E'
type DemoStatus = 'PASS' | 'FAIL'

interface ConfirmedMandate {
  mandateId: number
  capabilityToken: string
}

interface HealthResponse {
  ok: boolean
  contract: `0x${string}` | null
}

interface JsonResponse<T> {
  status: number
  ok: boolean
  headers: Headers
  body: T
}

interface PaidQuoteResponse {
  quote: { item: string; priceCents: number }
  generatedAt: number
}

const results: Record<DemoKey, DemoStatus> = {
  A: 'FAIL',
  B: 'FAIL',
  C: 'FAIL',
  D: 'FAIL',
  E: 'FAIL',
}

const publicClient = createPublicClient({
  chain: mantleSepoliaTestnet,
  transport: fallback([
    http('https://rpc.sepolia.mantle.xyz'),
    http('https://mantle-sepolia.drpc.org'),
    http('https://rpc.ankr.com/mantle_sepolia'),
  ]),
})

const agentPaymentMandateAbi = [
  {
    type: 'function',
    name: 'createMandate',
    inputs: [
      { name: 'agent', type: 'address' },
      { name: 'executor', type: 'address' },
      { name: 'policyHash', type: 'bytes32' },
      { name: 'paymentRefHash', type: 'bytes32' },
      { name: 'maxAmount', type: 'uint256' },
      { name: 'expiresAt', type: 'uint64' },
    ],
    outputs: [{ name: 'mandateId', type: 'uint256' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'MandateCreated',
    inputs: [
      { name: 'mandateId', type: 'uint256', indexed: true },
      { name: 'user', type: 'address', indexed: true },
      { name: 'agent', type: 'address', indexed: true },
      { name: 'policyHash', type: 'bytes32', indexed: false },
      { name: 'maxAmount', type: 'uint256', indexed: false },
      { name: 'expiresAt', type: 'uint64', indexed: false },
    ],
  },
] as const

const mandateCreatedTopic = keccak256(toBytes('MandateCreated(uint256,address,address,bytes32,uint256,uint64)'))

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
    headers: response.headers,
    body,
  }
}

async function checkServerHealth(): Promise<HealthResponse> {
  try {
    const response = await requestJson<HealthResponse>('/health')
    if (!response.ok) throw new Error(`Health check returned HTTP ${response.status}`)
    return response.body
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

function createMandatePayload(overrides: Partial<CreateMandateRequest> = {}): CreateMandateRequest {
  return {
    userAddress: USER_ADDRESS,
    agentId: AGENT_ID,
    maxAmountCents: MANDATE_MAX_AMOUNT_CENTS,
    currency: 'USD',
    merchantAllowlist: [DEMO_MERCHANT.domain],
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  }
}

function getWalletClient() {
  const privateKey = Bun.env.EXECUTOR_PRIVATE_KEY as `0x${string}` | undefined
  if (!privateKey) throw new Error('EXECUTOR_PRIVATE_KEY is required for live contract demo')

  return createWalletClient({
    account: privateKeyToAccount(privateKey),
    chain: mantleSepoliaTestnet,
    transport: fallback([
      http('https://rpc.sepolia.mantle.xyz'),
      http('https://mantle-sepolia.drpc.org'),
      http('https://rpc.ankr.com/mantle_sepolia'),
    ]),
  })
}

function mandateIdFromReceipt(contractAddress: `0x${string}`, logs: { address: string; topics: readonly `0x${string}`[] }[]): number {
  const createdLog = logs.find((log) => log.address.toLowerCase() === contractAddress.toLowerCase() && log.topics[0] === mandateCreatedTopic)
  assertDemo(createdLog?.topics[1], 'Live createMandate receipt did not include MandateCreated mandateId')
  return Number(BigInt(createdLog.topics[1]))
}

async function createLiveMandate(contractAddress: `0x${string}`, createResponse: CreateMandateResponse): Promise<{ txHash: `0x${string}`; onchainMandateId: number }> {
  const walletClient = getWalletClient()
  const accountAddress = walletClient.account.address
  const executorAddress = (Bun.env.EXECUTOR_ADDRESS ?? accountAddress) as `0x${string}`
  const [, , policyHash, paymentRefHash, maxAmount, expiresAt] = createResponse.contractCall.args

  const txHash = await walletClient.writeContract({
    address: contractAddress,
    abi: agentPaymentMandateAbi,
    functionName: 'createMandate',
    args: [accountAddress, executorAddress, policyHash, paymentRefHash, BigInt(maxAmount), BigInt(expiresAt)],
  })
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
  assertDemo(receipt.status === 'success', `Live createMandate tx failed: ${txHash}`)
  return { txHash: receipt.transactionHash, onchainMandateId: mandateIdFromReceipt(contractAddress, receipt.logs) }
}

async function createConfirmedMandate(label: string, fallbackOnchainMandateId: number, contractAddress: `0x${string}` | null, payloadOverrides: Partial<CreateMandateRequest> = {}): Promise<ConfirmedMandate> {
  narrate(`${label}: creating $50 mandate`)
  const createResponse = await requestJson<CreateMandateResponse>('/mandates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createMandatePayload(payloadOverrides)),
  })

  assertDemo(createResponse.ok, `${label}: create mandate failed with HTTP ${createResponse.status}`)
  assertDemo(Number.isInteger(createResponse.body.mandateDraftId), `${label}: create response missing mandateDraftId`)
  assertDemo(typeof createResponse.body.capabilityToken === 'string' && createResponse.body.capabilityToken.length > 0, `${label}: create response missing capabilityToken`)

  const mandateId = createResponse.body.mandateDraftId
  const confirmation = contractAddress
    ? await createLiveMandate(contractAddress, createResponse.body)
    : { txHash: MANDATE_TX_HASH, onchainMandateId: fallbackOnchainMandateId }

  narrate(`${label}: confirming mandate #${mandateId}`)
  const confirmResponse = await requestJson<{ ok: boolean; mandateId: number; status: string }>(`/mandates/${mandateId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(confirmation),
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

function buildNegotiationAuthorization(mandate: ConfirmedMandate, challenge: PaymentChallenge): PaymentAuthorization {
  const offer = challenge.accepts[0]
  assertDemo(offer, 'Demo E: challenge did not include an accepted offer')

  return {
    version: 1,
    offerId: offer.offerId,
    mandateId: mandate.mandateId,
    capabilityToken: mandate.capabilityToken,
    amountCents: offer.amountCents,
    merchant: offer.merchant,
    cartHash: cartHashFor(offer.offerId, offer.amountCents),
    idempotencyKey: randomUUID(),
  }
}

function assertNonZeroMantleTx(label: string, txHash: `0x${string}`): void {
  assertDemo(txHash !== ZERO_ADDRESS, `${label}: expected non-zero live mantleTxHash`)
}

async function runDemoA(contractAddress: `0x${string}` | null): Promise<ConfirmedMandate> {
  const mandate = await createConfirmedMandate('Demo A', 1, contractAddress)
  narrate('Demo A: buying usb-c-hub for $42')

  const response = await postAgentPay<AgentPayResponse | ErrorBody>(buildPayRequest(mandate, 'usb-c-hub'))
  assertDemo(response.ok, `Demo A: expected approved payment, got HTTP ${response.status}`)
  assertDemo('status' in response.body && response.body.status === 'approved', 'Demo A: response status was not approved')
  assertDemo(response.body.receiptHash.startsWith('0x'), 'Demo A: receiptHash did not start with 0x')
  assertDemo(/^virtual_card_\*{4}\d{4}$/.test(response.body.maskedPayment), `Demo A: unexpected maskedPayment ${response.body.maskedPayment}`)
  if (contractAddress) assertNonZeroMantleTx('Demo A', response.body.mantleTxHash)

  results.A = 'PASS'
  console.log(`Demo A: PASS — approved, receipt: ${response.body.receiptHash}, tx: ${response.body.mantleTxHash}`)
  await pause()
  return mandate
}

async function runDemoB(contractAddress: `0x${string}` | null): Promise<void> {
  const mandate = await createConfirmedMandate('Demo B', 2, contractAddress)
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


async function runDemoD(contractAddress: `0x${string}` | null): Promise<void> {
  const mandate = await createConfirmedMandate('Demo D', 4, contractAddress)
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
  if (contractAddress) assertNonZeroMantleTx('Demo D', secondResponse.data.mantleTxHash)
  console.log(`Demo D: attempt 2 approved — item=${alternative.key}, receipt: ${secondResponse.data.receiptHash}, tx: ${secondResponse.data.mantleTxHash}`)

  narrate(`Demo D: verifying mandate #${mandate.mandateId} is Spent`)
  const mandateResponse = await requestJson<MandateView>(`/mandates/${mandate.mandateId}`)
  assertDemo(mandateResponse.ok, `Demo D: mandate lookup failed with HTTP ${mandateResponse.status}`)
  assertDemo(mandateResponse.body.status === MandateStatus.Spent, `Demo D: expected mandate status ${MandateStatus.Spent}, got ${mandateResponse.body.status}`)

  results.D = 'PASS'
  console.log('Demo D: PASS — recovered from amount_exceeds_mandate and approved usb-c-hub')
  await pause()
}

async function runDemoE(contractAddress: `0x${string}` | null): Promise<void> {
  const mandate = await createConfirmedMandate('Demo E', 5, contractAddress, { agentId: 'paid-quote-v1', merchantAllowlist: [DEMO_MERCHANT.domain] })

  narrate('Demo E: requesting paid quote without authorization')
  const challengeResponse = await requestJson<ErrorBody>('/paid/quote')
  assertDemo(challengeResponse.status === 402, `Demo E: expected unpaid request HTTP 402, got HTTP ${challengeResponse.status}`)
  const challengeHeader = challengeResponse.headers.get('Mandate-Payment-Required')
  assertDemo(challengeHeader, 'Demo E: unpaid request missing Mandate-Payment-Required')
  const challenge = decodeChallenge(challengeHeader)
  assertDemo(challenge, 'Demo E: unpaid challenge was not decodable')
  const offer = challenge.accepts[0]
  assertDemo(offer?.offerId === 'paid-quote-v1', `Demo E: expected paid-quote-v1 offer, got ${offer?.offerId ?? 'none'}`)
  assertDemo(offer.amountCents === 2500, `Demo E: expected $25 offer, got ${offer.amountCents} cents`)

  narrate('Demo E: paying for protected paid quote')
  const paidResponse = await requestJson<PaidQuoteResponse | ErrorBody>('/paid/quote', {
    headers: { 'Mandate-Payment-Authorization': encodeAuthorization(buildNegotiationAuthorization(mandate, challenge)) },
  })
  assertDemo(paidResponse.status === 200, `Demo E: expected authorized request HTTP 200, got HTTP ${paidResponse.status}`)
  const receiptHeader = paidResponse.headers.get('Mandate-Payment-Receipt')
  assertDemo(receiptHeader, 'Demo E: paid response missing Mandate-Payment-Receipt')
  const receipt = decodeReceipt(receiptHeader)
  assertDemo(receipt?.status === 'settled', 'Demo E: receipt was not settled')
  assertDemo(receipt.amountCents === 2500, `Demo E: expected receipt amount 2500, got ${receipt.amountCents}`)
  assertDemo('quote' in paidResponse.body && paidResponse.body.quote.priceCents === 2500, 'Demo E: paid quote body did not include priceCents=2500')
  console.log(`Demo E: paid quote approved — price: ${paidResponse.body.quote.priceCents}, receipt: ${receipt.receiptHash}`)

  narrate('Demo E: retrying spent mandate against paid quote')
  const reuseResponse = await requestJson<PaidQuoteResponse | ErrorBody>('/paid/quote', {
    headers: { 'Mandate-Payment-Authorization': encodeAuthorization(buildNegotiationAuthorization(mandate, challenge)) },
  })
  assertDemo(reuseResponse.status === 409, `Demo E: expected reuse HTTP 409, got HTTP ${reuseResponse.status}`)
  assertErrorCode(reuseResponse.body, 'mandate_already_spent')

  results.E = 'PASS'
  console.log('E (pay-per-request 402→200→block): PASS')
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
  console.log(`A: ${results.A}  B: ${results.B}  C: ${results.C}  D: ${results.D}  E: ${results.E}`)
  console.log(`A (normal pay $42):     ${results.A}`)
  console.log(`B (over-limit $75):     ${results.B}`)
  console.log(`C (reuse blocked $3):   ${results.C}`)
  console.log(`D (recovery $75->$42):  ${results.D}`)
  console.log(`E (pay-per-request 402→200→block): ${results.E}`)
  console.log('========================================')
  if (Object.values(results).every((result) => result === 'PASS')) {
    console.log('A/B/C/D/E all PASS')
  } else {
    console.log('One or more demos failed.')
  }
}

async function main(): Promise<void> {
  narrate(`Checking server health at ${API_URL}/health`)
  const health = await checkServerHealth()
  await pause()

  let demoAMandate: ConfirmedMandate | null = null

  try {
    demoAMandate = await runDemoA(health.contract)
  } catch (error) {
    reportFailure('A', error)
  }

  try {
    await runDemoB(health.contract)
  } catch (error) {
    reportFailure('B', error)
  }

  try {
    await runDemoC(results.A === 'PASS' ? demoAMandate : null)
  } catch (error) {
    reportFailure('C', error)
  }

  try {
    await runDemoD(health.contract)
  } catch (error) {
    reportFailure('D', error)
  }

  try {
    await runDemoE(health.contract)
  } catch (error) {
    reportFailure('E', error)
  }

  printScoreboard()

  if (!Object.values(results).every((result) => result === 'PASS')) {
    process.exit(1)
  }
}

await main()
