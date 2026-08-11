/**
 * Regression coverage for the mandate confirmation retry path.
 *
 * The contract assigns mandate ids from a global counter (`++nextMandateId`), so the
 * on-chain id can diverge from the server-side draft id. When `/mandates/:id/confirm`
 * fails after a successful wallet transaction, the "Retry confirmation" button must
 * re-send the id parsed from the `MandateCreated` receipt log — not the draft id —
 * otherwise settlement later targets the wrong on-chain mandate.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { encodeAbiParameters, encodeEventTopics } from 'viem'
import { mandateCreatedEvent } from '@/lib/onchain'

const DRAFT_ID = 7
const ONCHAIN_ID = 1337
const TX_HASH = `0x${'02'.repeat(32)}` as const
const contractAddress = '0x9824872b93d56d43fdb9d90b184948476e3987a3' as const
const userAddress = '0x1111111111111111111111111111111111111111' as const
const agentAddress = '0x0000000000000000000000000000000000000001' as const
const policyHash = `0x${'ab'.repeat(32)}` as const

// Real-wallet mode: the page must go through writeContract + receipt parsing,
// not the demo shortcut. Set before ./page is imported (module-level env read).
process.env.NEXT_PUBLIC_CONTRACT_ADDRESS = contractAddress
process.env.NEXT_PUBLIC_USE_FIXTURES = '0'

function buildMandateCreatedReceipt(mandateId: bigint) {
  return {
    logs: [
      {
        address: contractAddress,
        topics: encodeEventTopics({
          abi: [mandateCreatedEvent],
          eventName: 'MandateCreated',
          args: { mandateId, user: userAddress, agent: agentAddress },
        }),
        data: encodeAbiParameters(
          [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'uint64' }],
          [policyHash, BigInt(5000), BigInt(1780000000)],
        ),
        blockHash: `0x${'01'.repeat(32)}`,
        blockNumber: BigInt(1),
        logIndex: 0,
        transactionHash: TX_HASH,
        transactionIndex: 0,
        removed: false,
      },
    ],
  }
}

// --- wagmi / next stubs ------------------------------------------------------
// The receipt hook returns a real MandateCreated receipt so the page parses ONCHAIN_ID,
// while writeContractAsync resolves the tx hash as a successful wallet signature.
const receiptState: { data: unknown } = { data: undefined }

mock.module('wagmi', () => ({
  useAccount: () => ({ address: userAddress }),
  useWriteContract: () => ({ writeContractAsync: async () => TX_HASH }),
  useWaitForTransactionReceipt: () => ({ data: receiptState.data, error: undefined }),
}))

mock.module('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => {
    const React = require('react')
    return React.createElement('a', { href }, children)
  },
}))

// --- confirm API recorder ----------------------------------------------------
const confirmPosts: { draftId: string; onchainMandateId: number }[] = []
let confirmAttempts = 0
const originalFetch = globalThis.fetch

function installApi() {
  confirmPosts.length = 0
  confirmAttempts = 0

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)

    if (url.endsWith('/mandates') && init?.method === 'POST') {
      return Response.json({
        mandateDraftId: DRAFT_ID,
        policyHash,
        paymentRefHash: TX_HASH,
        capabilityToken: 'cap-token',
        contractCall: {
          functionName: 'createMandate',
          args: [agentAddress, agentAddress, policyHash, TX_HASH, '5000', '1780000000'],
        },
      })
    }

    if (url.includes('/confirm')) {
      confirmAttempts += 1
      const draftId = url.split('/mandates/')[1]?.split('/')[0] ?? ''
      const body = JSON.parse(String(init?.body ?? '{}')) as { onchainMandateId: number }
      confirmPosts.push({ draftId, onchainMandateId: body.onchainMandateId })

      // First attempt fails (e.g. the API restarted), the retry succeeds.
      return confirmAttempts === 1 ? new Response('nope', { status: 500 }) : Response.json({ ok: true })
    }

    return Response.json({})
  }) as typeof fetch
}

beforeEach(() => {
  installApi()
  receiptState.data = undefined
})

afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
})

describe('mandate confirmation retry', () => {
  test('retry re-sends the parsed on-chain mandate id, not the draft id', async () => {
    const NewMandatePage = (await import('./page')).default

    render(<NewMandatePage />)

    // form -> review
    await act(async () => {
      fireEvent.submit(screen.getByTestId('mandate-form'))
    })
    await waitFor(() => expect(screen.getByTestId('sign-tx')).toBeTruthy())

    // review -> sign (wallet succeeds, receipt lands with a diverged on-chain id)
    receiptState.data = buildMandateCreatedReceipt(BigInt(ONCHAIN_ID))
    await act(async () => {
      fireEvent.click(screen.getByTestId('sign-tx'))
    })

    // first confirmation fails -> error UI with "Retry confirmation"
    const retryButton = await waitFor(() => screen.getByText('Retry confirmation'))

    await act(async () => {
      fireEvent.click(retryButton)
    })

    await waitFor(() => expect(confirmPosts.length).toBe(2))

    expect(confirmPosts[0]?.onchainMandateId).toBe(ONCHAIN_ID)
    // The regression: the retry previously posted DRAFT_ID and lost the real contract id.
    expect(confirmPosts[1]?.onchainMandateId).toBe(ONCHAIN_ID)
    expect(confirmPosts.every((entry) => entry.draftId === String(DRAFT_ID))).toBe(true)
  })

  test('falls back to the draft id when the receipt carries no MandateCreated log', async () => {
    const NewMandatePage = (await import('./page')).default

    render(<NewMandatePage />)

    await act(async () => {
      fireEvent.submit(screen.getByTestId('mandate-form'))
    })
    await waitFor(() => expect(screen.getByTestId('sign-tx')).toBeTruthy())

    // Receipt without a MandateCreated log -> nothing to parse.
    receiptState.data = { logs: [] }
    await act(async () => {
      fireEvent.click(screen.getByTestId('sign-tx'))
    })

    const retryButton = await waitFor(() => screen.getByText('Retry confirmation'))
    await act(async () => {
      fireEvent.click(retryButton)
    })

    await waitFor(() => expect(confirmPosts.length).toBe(2))
    expect(confirmPosts.map((entry) => entry.onchainMandateId)).toEqual([DRAFT_ID, DRAFT_ID])
  })
})
