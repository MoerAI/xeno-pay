import { keccak256, toBytes } from 'viem'
import {
  decodeChallenge,
  decodeReceipt,
  encodeAuthorization,
  MandateStatus,
  type AgentPayRequest,
  type AgentPayResponse,
  type ErrorBody,
  type ErrorCode,
  type MandateView,
  type PaymentAuthorization,
  type PaymentReceipt,
} from '@agentpay/shared'
import { CATALOG, DEMO_MERCHANT, type CatalogItem } from './catalog.ts'

type RecoveryStrategy = 'adapt' | 'retry' | 'stop'

interface ShopOptions {
  item: string
  mandate: number
  token: string
  dryRun: boolean
  apiUrl: string
  agentId: string
  autonomous?: boolean
  maxAttempts?: number
  json?: boolean
}

interface FetchPaidOptions {
  apiUrl: string
  resource: string
  mandateId: number
  capabilityToken: string
  json: boolean
}

interface JsonPaymentApprovedOutput extends AgentPayResponse {
  status: 'approved'
  attempts?: number
}

interface JsonPaymentErrorOutput {
  error: {
    code: string
    message: string
  }
}

interface JsonFetchPaidSettledOutput {
  status: 'settled'
  receiptHash: `0x${string}`
  mantleTxHash: `0x${string}`
  amountCents: number
  resource: string
}

interface JsonFetchPaidErrorOutput {
  status: 'error'
  code: string
  message: string
}

interface FetchPaidCartHashInput {
  item: string
  mandateId: number
  merchant: { domain: string; name: string; category: string }
}

interface JsonResponse<T> {
  ok: boolean
  status: number
  data: T
}

interface BuildRequestOptions {
  mandateId: number
  agentId: string
  item: CatalogItem
  capabilityToken: string
  idempotencyKey: string
}

interface AutonomousState {
  item: CatalogItem
  idempotencyKey: string
  reason: string
  failedItems: string[]
}

function generateIdempotencyKey(): string {
  return crypto.randomUUID()
}

function computeCartHash(item: string, amountCents: number): `0x${string}`
function computeCartHash(input: FetchPaidCartHashInput): `0x${string}`
function computeCartHash(itemOrInput: string | FetchPaidCartHashInput, amountCents?: number): `0x${string}` {
  const canonical = typeof itemOrInput === 'string'
    ? JSON.stringify({ item: itemOrInput, amountCents, merchant: DEMO_MERCHANT.domain })
    : JSON.stringify({ item: itemOrInput.item, mandateId: itemOrInput.mandateId, merchant: itemOrInput.merchant })
  return keccak256(toBytes(canonical))
}

function buildPaymentRequest(opts: BuildRequestOptions): AgentPayRequest {
  return {
    mandateId: opts.mandateId,
    agentId: opts.agentId,
    amountCents: opts.item.amountCents,
    currency: 'USD',
    merchant: DEMO_MERCHANT,
    cartHash: computeCartHash(opts.item.key, opts.item.amountCents),
    cartSummary: `${opts.item.name} x 1`,
    capabilityToken: opts.capabilityToken,
    idempotencyKey: opts.idempotencyKey,
  }
}

async function requestJson<T>(url: string, opts?: RequestInit): Promise<JsonResponse<T>> {
  const response = await fetch(url, opts)
  const data = (await response.json()) as T

  return { ok: response.ok, status: response.status, data }
}

export async function attemptPayment(apiUrl: string, request: AgentPayRequest): Promise<JsonResponse<AgentPayResponse | ErrorBody>> {
  return requestJson<AgentPayResponse | ErrorBody>(`${apiUrl}/agent/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
}

export function selectStrategy(errorCode: ErrorCode): RecoveryStrategy {
  if (errorCode === 'amount_exceeds_mandate') return 'adapt'
  return 'stop'
}

export function selectAlternativeItem(failedItem: string, maxAmountCents: number, catalog: CatalogItem[]): CatalogItem | null
export function selectAlternativeItem(failedItems: string[], maxAmountCents: number, catalog: CatalogItem[]): CatalogItem | null
export function selectAlternativeItem(failedItemOrItems: string | string[], maxAmountCents: number, catalog: CatalogItem[]): CatalogItem | null {
  const failedItems = new Set(Array.isArray(failedItemOrItems) ? failedItemOrItems : [failedItemOrItems])

  return catalog
    .filter((item) => item.amountCents <= maxAmountCents && !failedItems.has(item.key))
    .sort((left, right) => right.amountCents - left.amountCents)[0] ?? null
}

export function hasAttemptsRemaining(attemptsMade: number, maxAttempts: number): boolean {
  return attemptsMade < maxAttempts
}

function recommendedAction(errorCode: ErrorCode): string {
  const actions: Record<ErrorCode, string> = {
    mandate_not_found: 'Create or select an existing active mandate.',
    mandate_already_spent: 'Create a new mandate before retrying payment.',
    mandate_revoked: 'Ask the user to issue a new mandate.',
    mandate_expired: 'Ask the user to issue a fresh mandate.',
    amount_exceeds_mandate: 'Select an item within the mandate budget.',
    policy_hash_mismatch: 'Verify the cart, merchant, currency, and mandate policy.',
    merchant_not_allowed: 'Use an allowed merchant for this mandate.',
    invalid_capability_token: 'Use the original capability token shown at mandate creation.',
    issuer_declined: 'Ask the issuer or user to resolve the payment-method decline.',
  }

  return actions[errorCode]
}

function mandateStatusName(status: MandateStatus): string {
  return MandateStatus[status] ?? `unknown(${status})`
}

function writeJsonOutput(data: JsonPaymentApprovedOutput | JsonPaymentErrorOutput | AgentPayRequest | JsonFetchPaidSettledOutput | JsonFetchPaidErrorOutput): void {
  console.log(JSON.stringify(data))
}

function writePaymentApproval(data: AgentPayResponse, attempts?: number): void {
  writeJsonOutput({
    status: 'approved',
    ...(attempts ? { attempts } : {}),
    receiptHash: data.receiptHash,
    mantleTxHash: data.mantleTxHash,
    maskedPayment: data.maskedPayment,
  })
}

function writePaymentError(code: string, message: string): void {
  writeJsonOutput({ error: { code, message } })
}

function writeFetchPaidSettled(receipt: PaymentReceipt, resource: string, json: boolean): void {
  const output: JsonFetchPaidSettledOutput = {
    status: 'settled',
    receiptHash: receipt.receiptHash,
    mantleTxHash: receipt.mantleTxHash,
    amountCents: receipt.amountCents,
    resource,
  }

  if (json) {
    writeJsonOutput(output)
    return
  }

  console.log(`\n\x1b[32mFETCH PAID SETTLED\x1b[0m`)
  console.log(`----------------------------------------`)
  console.log(`Resource: ${resource}`)
  console.log(`Amount: $${(receipt.amountCents / 100).toFixed(2)}`)
  console.log(`Receipt: ${receipt.receiptHash}`)
  console.log(`Mantle TX: ${receipt.mantleTxHash}`)
  console.log(`Explorer: https://sepolia.mantlescan.xyz/tx/${receipt.mantleTxHash}`)
}

function writeFetchPaidError(code: string, message: string, json: boolean): void {
  if (json) {
    console.error(`Fetch paid failed: ${code} - ${message}`)
    writeJsonOutput({ status: 'error', code, message })
    return
  }

  console.log(`\n\x1b[31mFETCH PAID FAILED\x1b[0m`)
  console.log(`----------------------------------------`)
  console.log(`Code: ${code}`)
  console.log(`Reason: ${message}`)
}

function exitFetchPaidError(code: string, message: string, json: boolean, exitCode: 1 | 2): never {
  writeFetchPaidError(code, message, json)
  process.exit(exitCode)
}

function isTerminalFetchPaidError(code: string): boolean {
  return code === 'mandate_already_spent' || code === 'mandate_revoked' || code === 'mandate_expired'
}

async function readFetchPaidError(response: Response, fallbackCode: string, fallbackMessage: string): Promise<{ code: string; message: string }> {
  try {
    const body = (await response.json()) as Partial<ErrorBody>
    return {
      code: body.error?.code ?? fallbackCode,
      message: body.error?.message ?? fallbackMessage,
    }
  } catch {
    return { code: fallbackCode, message: fallbackMessage }
  }
}

function settleFetchPaid(response: Response, resource: string, json: boolean): never {
  const receiptHeader = response.headers.get('Mandate-Payment-Receipt')
  const receipt = receiptHeader ? decodeReceipt(receiptHeader) : null

  if (!receipt) {
    exitFetchPaidError('invalid_receipt', 'Missing or invalid payment receipt', json, 1)
  }

  writeFetchPaidSettled(receipt, resource, json)
  process.exit(0)
}

export async function fetchPaid(opts: FetchPaidOptions): Promise<void> {
  let response: Response

  try {
    response = await fetch(opts.apiUrl + opts.resource)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    exitFetchPaidError('network_error', message, opts.json, 1)
  }

  if (response.status === 200) {
    settleFetchPaid(response, opts.resource, opts.json)
  }

  if (response.status !== 402) {
    const error = await readFetchPaidError(response, 'fetch_paid_failed', `HTTP ${response.status}`)
    exitFetchPaidError(error.code, error.message, opts.json, isTerminalFetchPaidError(error.code) ? 2 : 1)
  }

  const challengeHeader = response.headers.get('Mandate-Payment-Required')
  const challenge = challengeHeader ? decodeChallenge(challengeHeader) : null
  const offer = challenge?.accepts[0]

  if (!challenge || !offer) {
    exitFetchPaidError('invalid_challenge', 'Missing or invalid payment challenge', opts.json, 1)
  }

  if (offer.resource !== opts.resource) {
    exitFetchPaidError('resource_mismatch', `Challenge offer resource ${offer.resource} does not match requested ${opts.resource}`, opts.json, 1)
  }

  const authorization: PaymentAuthorization = {
    version: 1,
    offerId: offer.offerId,
    mandateId: opts.mandateId,
    capabilityToken: opts.capabilityToken,
    amountCents: offer.amountCents,
    merchant: offer.merchant,
    cartHash: computeCartHash({ item: offer.description, mandateId: opts.mandateId, merchant: offer.merchant }),
    idempotencyKey: generateIdempotencyKey(),
  }

  const encodedAuthorization = encodeAuthorization(authorization)
  let paid: Response

  try {
    paid = await fetch(opts.apiUrl + opts.resource, {
      headers: { 'Mandate-Payment-Authorization': encodedAuthorization },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    exitFetchPaidError('network_error', message, opts.json, 1)
  }

  if (paid.status >= 200 && paid.status < 300 && paid.headers.get('Mandate-Payment-Receipt')) {
    settleFetchPaid(paid, opts.resource, opts.json)
  }

  if (paid.status === 409) {
    const error = await readFetchPaidError(paid, 'mandate_already_spent', 'Mandate already spent')
    exitFetchPaidError(error.code, error.message, opts.json, 2)
  }

  const error = await readFetchPaidError(paid, 'fetch_paid_failed', `HTTP ${paid.status}`)
  exitFetchPaidError(error.code, error.message, opts.json, isTerminalFetchPaidError(error.code) ? 2 : 1)
}

function errorCodeForMandateStatus(status: MandateStatus): ErrorCode {
  if (status === MandateStatus.Spent) return 'mandate_already_spent'
  if (status === MandateStatus.Revoked) return 'mandate_revoked'
  if (status === MandateStatus.Expired) return 'mandate_expired'
  if (status === MandateStatus.None) return 'mandate_not_found'
  return 'issuer_declined'
}

async function preflightMandate(opts: ShopOptions): Promise<MandateView> {
  let response: JsonResponse<MandateView | ErrorBody>

  try {
    response = await requestJson<MandateView | ErrorBody>(`${opts.apiUrl}/mandates/${opts.mandate}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`Preflight failed: ${message}`)
    if (opts.json) writePaymentError('network_error', message)
    process.exit(2)
  }

  if (!response.ok) {
    const err = response.data as ErrorBody
    const code = err.error?.code ?? 'mandate_not_found'
    const message = err.error?.message ?? `HTTP ${response.status}`
    console.error(`Preflight failed: ${message}`)
    if (opts.json) writePaymentError(code, message)
    process.exit(2)
  }

  const mandate = response.data as MandateView
  const now = Math.floor(Date.now() / 1000)

  if (mandate.status !== MandateStatus.Active) {
    const message = `Mandate #${opts.mandate} is ${mandateStatusName(mandate.status)}, not active`
    console.error(`Preflight failed: ${message}`)
    if (opts.json) writePaymentError(errorCodeForMandateStatus(mandate.status), message)
    process.exit(2)
  }

  if (mandate.expiresAt <= now) {
    const message = `Mandate #${opts.mandate} expired at ${mandate.expiresAt}`
    console.error(`Preflight failed: ${message}`)
    if (opts.json) writePaymentError('mandate_expired', message)
    process.exit(2)
  }

  return mandate
}

async function runAutonomousShop(opts: ShopOptions, initialItem: CatalogItem): Promise<void> {
  const maxAttempts = opts.maxAttempts ?? 3
  const mandate = await preflightMandate(opts)
  let attemptsMade = 0
  let state: AutonomousState = {
    item: initialItem,
    idempotencyKey: generateIdempotencyKey(),
    reason: 'initial',
    failedItems: [],
  }

  while (hasAttemptsRemaining(attemptsMade, maxAttempts)) {
    const request = buildPaymentRequest({
      mandateId: opts.mandate,
      agentId: opts.agentId,
      item: state.item,
      capabilityToken: opts.token,
      idempotencyKey: state.idempotencyKey,
    })

    attemptsMade += 1
    console.error(`[attempt ${attemptsMade}/${maxAttempts}] item=${state.item.key} amount=${state.item.amountCents} reason=${state.reason}`)

    let response: JsonResponse<AgentPayResponse | ErrorBody>
    try {
      response = await attemptPayment(opts.apiUrl, request)
    } catch (err) {
      if (!hasAttemptsRemaining(attemptsMade, maxAttempts)) {
        const message = `Max attempts reached after network error: ${err instanceof Error ? err.message : String(err)}`
        console.error(message)
        if (opts.json) writePaymentError('network_error', message)
        process.exit(1)
      }

      state = { ...state, reason: 'network_retry' }
      continue
    }

    if (response.ok && 'status' in response.data && response.data.status === 'approved') {
      writePaymentApproval(response.data, attemptsMade)
      process.exit(0)
    }

    const err = response.data as ErrorBody
    const errorCode = err.error?.code
    const strategy = errorCode ? selectStrategy(errorCode) : 'stop'

    if (!errorCode || strategy === 'stop') {
      const message = err.error?.message ?? 'Unknown error'
      console.error(`Payment stopped: ${errorCode ?? 'unknown'} - ${message}`)
      if (errorCode) console.error(`Recommended action: ${recommendedAction(errorCode)}`)
      if (opts.json) writePaymentError(errorCode ?? 'unknown', message)
      process.exit(2)
    }

    if (strategy === 'adapt') {
      if (!hasAttemptsRemaining(attemptsMade, maxAttempts)) {
        const message = 'Max attempts reached'
        console.error(message)
        if (opts.json) writePaymentError('amount_exceeds_mandate', message)
        process.exit(1)
      }

      const failedItems = [...state.failedItems, state.item.key]
      const alternative = selectAlternativeItem(failedItems, mandate.maxAmountCents, Object.values(CATALOG))

      if (!alternative) {
        const message = `No alternative item within ${mandate.maxAmountCents} cents`
        console.error(`Payment stopped: ${errorCode} - ${message}`)
        console.error(`Recommended action: ${recommendedAction(errorCode)}`)
        if (opts.json) writePaymentError(errorCode, message)
        process.exit(2)
      }

      state = {
        item: alternative,
        idempotencyKey: generateIdempotencyKey(),
        reason: errorCode,
        failedItems,
      }
    }
  }

  console.error('max attempts reached')
  if (opts.json) writePaymentError('max_attempts_reached', 'Max attempts reached')
  process.exit(1)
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

  const request: AgentPayRequest = buildPaymentRequest({
    mandateId: opts.mandate,
    agentId: opts.agentId,
    item: catalogItem,
    capabilityToken: opts.token,
    idempotencyKey: generateIdempotencyKey(),
  })

  if (opts.dryRun) {
    console.error(`\nDRY RUN - Request payload:`)
    console.log(JSON.stringify(request, null, opts.json ? 0 : 2))
    console.error(`\nDry run complete. Use without --dry-run to send.`)
    process.exit(0)
  }

  if (opts.autonomous) {
    await runAutonomousShop(opts, catalogItem)
    return
  }

  console.error(`Requesting payment...`)

  try {
    const response = await attemptPayment(opts.apiUrl, request)
    const data = response.data

    if (response.ok && 'status' in data && data.status === 'approved') {
      if (opts.json) {
        writePaymentApproval(data)
      } else {
        console.log(`\nPAYMENT APPROVED`)
        console.log(`----------------------------------------`)
        console.log(`Payment: ${data.maskedPayment}`)
        console.log(`Receipt: ${data.receiptHash}`)
        console.log(`Mantle TX: ${data.mantleTxHash}`)
        console.log(`Explorer: https://sepolia.mantlescan.xyz/tx/${data.mantleTxHash}`)
      }
      process.exit(0)
    } else {
      const err = data as ErrorBody
      const code = err.error?.code ?? 'unknown'
      const message = err.error?.message ?? 'Unknown error'
      if (opts.json) {
        writePaymentError(code, message)
      } else {
        console.log(`\nPAYMENT DECLINED`)
        console.log(`----------------------------------------`)
        console.log(`Code: ${code}`)
        console.log(`Reason: ${message}`)
      }
      process.exit(2)
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`\nUnexpected error:`, message)
    if (opts.json) writePaymentError('network_error', message)
    process.exit(1)
  }
}
