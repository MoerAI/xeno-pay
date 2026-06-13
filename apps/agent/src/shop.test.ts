import { describe, expect, test } from 'bun:test'
import type { ErrorCode } from '@agentpay/shared'
import { CATALOG } from './catalog.ts'
import { hasAttemptsRemaining, selectAlternativeItem, selectStrategy } from './shop.ts'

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
