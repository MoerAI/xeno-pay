import { describe, expect, test } from 'bun:test'
import { decodeAuthorization, encodeChallenge, encodeReceipt, type ErrorCode, type PaymentChallenge, type PaymentReceipt } from '@agentpay/shared'
import { CATALOG } from './catalog.ts'
import { fetchPaid, hasAttemptsRemaining, selectAlternativeItem, selectStrategy } from './shop.ts'

type ExitCode = string | number | null | undefined

class ProcessExitError extends Error {
  constructor(readonly code: ExitCode) {
    super(`process.exit ${code}`)
  }
}

const merchant = { domain: 'agentpay-demo', name: 'AgentPay Demo Store', category: 'electronics' }

function makeChallenge(): PaymentChallenge {
  return {
    version: 1,
    resource: '/paid/quote',
    accepts: [
      {
        offerId: 'offer_quote_1',
        amountCents: 2500,
        currency: 'USD',
        merchant,
        description: 'Paid quote',
        resource: '/paid/quote',
      },
    ],
    reason: 'Payment authorization required',
  }
}

function makeReceipt(): PaymentReceipt {
  return {
    version: 1,
    status: 'settled',
    receiptHash: `0x${'cd'.repeat(32)}`,
    mantleTxHash: `0x${'ef'.repeat(32)}`,
    amountCents: 2500,
  }
}

async function runFetchPaid(fetchImpl: typeof fetch): Promise<{ exitCode: ExitCode; stdout: string; stderr: string }> {
  const originalFetch = globalThis.fetch
  const originalLog = console.log
  const originalError = console.error
  const originalExit = process.exit
  const stdout: string[] = []
  const stderr: string[] = []

  globalThis.fetch = fetchImpl
  console.log = (...args: unknown[]) => stdout.push(args.map(String).join(' '))
  console.error = (...args: unknown[]) => stderr.push(args.map(String).join(' '))
  process.exit = ((code?: ExitCode): never => {
    throw new ProcessExitError(code)
  }) as typeof process.exit

  try {
    await fetchPaid({
      apiUrl: 'http://api.test',
      resource: '/paid/quote',
      mandateId: 7,
      capabilityToken: 'capability-token-123',
      json: true,
    })
    throw new Error('fetchPaid did not exit')
  } catch (err) {
    if (err instanceof ProcessExitError) {
      return { exitCode: err.code, stdout: stdout.join('\n'), stderr: stderr.join('\n') }
    }

    throw err
  } finally {
    globalThis.fetch = originalFetch
    console.log = originalLog
    console.error = originalError
    process.exit = originalExit
  }
}

describe('autonomous recovery decisions', () => {
  test('maps amount_exceeds_mandate to adapt strategy', () => {
    expect(selectStrategy('amount_exceeds_mandate')).toBe('adapt')
  })

  test.each([
    'mandate_not_found',
    'mandate_already_spent',
    'mandate_revoked',
    'mandate_expired',
    'policy_hash_mismatch',
    'merchant_not_allowed',
    'invalid_capability_token',
    'issuer_declined',
  ] as ErrorCode[])('maps %s to stop strategy', (code) => {
    expect(selectStrategy(code)).toBe('stop')
  })

  test('selects the highest-price affordable alternative excluding the failed item', () => {
    const alternative = selectAlternativeItem('mech-keyboard', 5000, Object.values(CATALOG))

    expect(alternative?.key).toBe('usb-c-hub')
  })

  test('excludes all previously failed items when selecting an alternative', () => {
    const alternative = selectAlternativeItem(['mech-keyboard', 'usb-c-hub'], 5000, Object.values(CATALOG))

    expect(alternative?.key).toBe('sticker')
  })

  test('returns null when no catalog item fits the mandate limit', () => {
    const alternative = selectAlternativeItem('sticker', 299, Object.values(CATALOG))

    expect(alternative).toBeNull()
  })

  test('allows attempts below the cap and blocks attempts at the cap', () => {
    expect(hasAttemptsRemaining(2, 3)).toBe(true)
    expect(hasAttemptsRemaining(3, 3)).toBe(false)
  })
})

describe('fetchPaid', () => {
  test('retries a 402 challenge with payment authorization and prints the settled receipt', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const challenge = makeChallenge()
    const receipt = makeReceipt()

    const result = await runFetchPaid((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push({ url: String(input), init })

      if (calls.length === 1) {
        return new Response(null, {
          status: 402,
          headers: { 'Mandate-Payment-Required': encodeChallenge(challenge) },
        })
      }

      return new Response(null, {
        status: 200,
        headers: { 'Mandate-Payment-Receipt': encodeReceipt(receipt) },
      })
    }) as typeof fetch)

    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({
      status: 'settled',
      receiptHash: receipt.receiptHash,
      mantleTxHash: receipt.mantleTxHash,
      amountCents: receipt.amountCents,
      resource: '/paid/quote',
    })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe('http://api.test/paid/quote')
    expect(calls[1].url).toBe('http://api.test/paid/quote')

    const encodedAuthorization = new Headers(calls[1].init?.headers).get('Mandate-Payment-Authorization')
    expect(encodedAuthorization).toBeTruthy()

    const authorization = decodeAuthorization(encodedAuthorization ?? '')
    expect(authorization).toMatchObject({
      version: 1,
      offerId: 'offer_quote_1',
      mandateId: 7,
      capabilityToken: 'capability-token-123',
      amountCents: 2500,
      merchant,
    })
    expect(authorization?.cartHash.startsWith('0x')).toBe(true)
    expect(typeof authorization?.idempotencyKey).toBe('string')
  })

  test('exits 2 and prints an error when the paid retry returns mandate_already_spent', async () => {
    const challenge = makeChallenge()

    const result = await runFetchPaid((async (_input: Parameters<typeof fetch>[0], _init?: RequestInit) => {
      if (!_init) {
        return new Response(null, {
          status: 402,
          headers: { 'Mandate-Payment-Required': encodeChallenge(challenge) },
        })
      }

      return new Response(JSON.stringify({ error: { code: 'mandate_already_spent', message: 'Mandate already spent' } }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch)

    expect(result.exitCode).toBe(2)
    expect(JSON.parse(result.stdout)).toEqual({
      status: 'error',
      code: 'mandate_already_spent',
      message: 'Mandate already spent',
    })
    expect(result.stderr).toContain('Fetch paid failed: mandate_already_spent - Mandate already spent')
  })

  test('exits without authorizing when the challenge offer resource does not match the requested resource', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const mismatched: PaymentChallenge = {
      version: 1,
      resource: '/paid/other',
      accepts: [{ offerId: 'offer_other', amountCents: 2500, currency: 'USD', merchant, description: 'Other resource', resource: '/paid/other' }],
      reason: 'Payment authorization required',
    }

    const result = await runFetchPaid((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (calls.length === 1) {
        return new Response(null, { status: 402, headers: { 'Mandate-Payment-Required': encodeChallenge(mismatched) } })
      }
      return new Response(null, { status: 200, headers: { 'Mandate-Payment-Receipt': encodeReceipt(makeReceipt()) } })
    }) as typeof fetch)

    expect(result.exitCode).toBe(1)
    expect(JSON.parse(result.stdout).code).toBe('resource_mismatch')
    expect(calls).toHaveLength(1)
  })

  test('treats a 201 response with a receipt header as settled', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const challenge = makeChallenge()
    const receipt = makeReceipt()

    const result = await runFetchPaid((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (calls.length === 1) {
        return new Response(null, { status: 402, headers: { 'Mandate-Payment-Required': encodeChallenge(challenge) } })
      }
      return new Response(null, { status: 201, headers: { 'Mandate-Payment-Receipt': encodeReceipt(receipt) } })
    }) as typeof fetch)

    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({ status: 'settled' })
  })
})
