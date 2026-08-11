import { afterEach, describe, expect, test } from 'bun:test'
import { fetchExecutions, fetchMandates, revokeMandateRequest } from './api'

const originalFetch = globalThis.fetch

function mockFetch(handler: (input: string) => Response | Promise<Response>) {
  globalThis.fetch = ((input: RequestInfo | URL) => Promise.resolve(handler(String(input)))) as typeof fetch
}

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('fetchMandates', () => {
  test('returns mandates from an object-shaped response', async () => {
    mockFetch(() => Response.json({ mandates: [{ id: 1 }, { id: 2 }] }))

    const mandates = await fetchMandates('0x1111111111111111111111111111111111111111')
    expect(mandates.map((mandate) => mandate.id)).toEqual([1, 2])
  })

  test('returns mandates from an array-shaped response', async () => {
    mockFetch(() => Response.json([{ id: 3 }]))

    const mandates = await fetchMandates('0x1111111111111111111111111111111111111111')
    expect(mandates.map((mandate) => mandate.id)).toEqual([3])
  })

  test('throws on a non-ok response instead of swallowing the error', async () => {
    mockFetch(() => new Response('nope', { status: 500 }))

    await expect(fetchMandates('0x1111111111111111111111111111111111111111')).rejects.toThrow('Failed to load mandates')
  })
})

describe('fetchExecutions', () => {
  test('returns execution rows on success', async () => {
    mockFetch(() => Response.json({ executions: [{ id: 200, mandate_id: 2, status: 'approved' }] }))

    const executions = await fetchExecutions(2)
    expect(executions).toHaveLength(1)
    expect(executions[0]?.status).toBe('approved')
  })

  test('throws on a non-ok response instead of swallowing the error', async () => {
    mockFetch(() => new Response('nope', { status: 502 }))

    await expect(fetchExecutions(2)).rejects.toThrow('Failed to load executions')
  })
})

describe('revokeMandateRequest', () => {
  test('resolves on success', async () => {
    mockFetch(() => Response.json({ ok: true }))

    await expect(revokeMandateRequest(1)).resolves.toBeUndefined()
  })

  test('throws on a non-ok response', async () => {
    mockFetch(() => new Response('nope', { status: 409 }))

    await expect(revokeMandateRequest(1)).rejects.toThrow('Failed to revoke mandate')
  })
})
