'use client'

import type { CreateMandateRequest, CreateMandateResponse } from '@agentpay/shared'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAccount, useWaitForTransactionReceipt, useWriteContract } from 'wagmi'
import { apiBaseUrl } from '@/lib/api'
import { formatCurrency, formatExpiry } from '@/lib/format'
import { getOnchainMandateId } from '@/lib/onchain'

const useFixtures = process.env.NEXT_PUBLIC_USE_FIXTURES === '1'
const contractAddress = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS as `0x${string}` | undefined
const mantleExplorerBaseUrl = 'https://sepolia.mantlescan.xyz/tx/'
const fakeTxHash = `0x${'00'.repeat(32)}` as `0x${string}`
const zeroAddress = '0x0000000000000000000000000000000000000000'

const createMandateAbi = [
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
] as const

const agentOptions = [
  { label: 'agent-demo-1', address: '0x0000000000000000000000000000000000000001' },
  { label: 'agent-demo-2', address: '0x0000000000000000000000000000000000000002' },
] as const
const amountPresets = ['10', '50', '100'] as const
const expiryOptions = [
  { label: '10 min', seconds: 10 * 60 },
  { label: '1 hour', seconds: 60 * 60 },
  { label: '24 hours', seconds: 24 * 60 * 60 },
] as const

type FlowStep = 'form' | 'review' | 'signing' | 'confirming' | 'success' | 'error'
type ErrorAction = 'form' | 'confirm' | 'wallet'
type ErrorState = { message: string; action: ErrorAction }
type MandateTerms = CreateMandateRequest & { maxAmountUsd: string; expirySeconds: number }
type ConfirmedMandate = { mandateId: number; capabilityToken: string; txHash: `0x${string}` }
type CreateMandateArgs = readonly [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`, bigint, bigint]

type JsonCreateMandateResponse = Omit<CreateMandateResponse, 'contractCall'> & {
  contractCall: {
    functionName: 'createMandate'
    args: [string, string, `0x${string}`, `0x${string}`, string | number | bigint, string | number | bigint]
  }
}

function truncateHash(hash: `0x${string}`) {
  return `${hash.slice(0, 10)}...${hash.slice(-8)}`
}

function isWalletRejected(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: number }).code === 4001
}

function normalizeCreateResponse(response: JsonCreateMandateResponse): CreateMandateResponse {
  const [agent, executor, policyHash, paymentRefHash, maxAmount, expiresAt] = response.contractCall.args

  return {
    ...response,
    contractCall: { functionName: 'createMandate', args: [agent as `0x${string}`, executor as `0x${string}`, policyHash, paymentRefHash, BigInt(maxAmount), BigInt(expiresAt)] },
  }
}

function randomHexString(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// DEMO-ONLY: synthesize a mandate draft client-side when no backend is reachable (NEXT_PUBLIC_USE_FIXTURES=1).
function buildFixtureCreateResponse(request: MandateTerms): CreateMandateResponse {
  const policyHash = `0x${randomHexString(32)}` as `0x${string}`
  const agentArg = request.agentId.startsWith('0x') ? request.agentId : zeroAddress

  return {
    mandateDraftId: Math.floor(1000 + Math.random() * 9000),
    policyHash,
    paymentRefHash: fakeTxHash,
    capabilityToken: randomHexString(32),
    contractCall: {
      functionName: 'createMandate',
      args: [agentArg, zeroAddress, policyHash, fakeTxHash, BigInt(request.maxAmountCents), BigInt(request.expiresAt)],
    },
  }
}

function Notice({ tone, children }: { tone: 'blue' | 'amber' | 'red' | 'green'; children: React.ReactNode }) {
  const classes = {
    blue: 'border-blue-500/20 bg-blue-500/10 text-blue-300',
    amber: 'border-amber-500/20 bg-amber-500/10 text-amber-300',
    red: 'border-red-500/20 bg-red-500/10 text-red-300',
    green: 'border-green-500/20 bg-green-500/10 text-green-300',
  }

  return <div className={`rounded-lg border px-4 py-3 text-sm ${classes[tone]}`}>{children}</div>
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface/70 p-4">
      <dt className="text-xs uppercase tracking-label text-ink-muted">{label}</dt>
      <dd className="mt-2 break-words text-sm font-medium text-ink">{value}</dd>
    </div>
  )
}

const flowSteps = [
  { n: 1, label: 'Form' },
  { n: 2, label: 'Review' },
  { n: 3, label: 'Sign' },
  { n: 4, label: 'Done' },
] as const

function FlowSteps({ step }: { step: FlowStep }) {
  const activeN = step === 'form' ? 1 : step === 'review' ? 2 : step === 'signing' || step === 'confirming' ? 3 : step === 'success' ? 4 : null
  const isPaused = activeN === null

  return (
    <nav aria-label="Mandate creation steps" className="rounded-xl border border-line bg-surface-raised p-4 shadow-2xl shadow-gray-950/30">
      <div className="mb-3 flex flex-wrap items-center gap-inline text-xs font-semibold uppercase tracking-label text-ink-muted">
        <span>Mandate steps</span>
        {isPaused ? <span className="text-amber-300">· paused</span> : null}
      </div>
      <ol className="grid gap-stack md:grid-cols-4">
        {flowSteps.map((item) => {
          const isCompleted = activeN !== null && item.n < activeN
          const isCurrent = activeN === item.n
          const stateWord = isCompleted ? 'done' : isCurrent ? 'current' : 'next'

          return (
            <li
              key={item.n}
              aria-current={isCurrent ? 'step' : undefined}
              className={`flex items-center gap-inline rounded-lg border p-3 ${
                isCurrent ? 'border-brand bg-surface text-ink' : isCompleted ? 'border-line bg-surface/70 text-ink' : 'border-line bg-surface/70 text-ink-muted'
              }`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${
                  isCompleted ? 'border-brand bg-brand text-white' : isCurrent ? 'border-brand text-ink' : 'border-line text-ink-muted'
                }`}
              >
                {isCompleted ? '✓' : item.n}
              </span>
              <span className="min-w-0">
                <span className={`block text-sm font-semibold ${isCurrent || isCompleted ? 'text-ink' : 'text-ink-muted'}`}>{item.label}</span>
                <span className={`block text-xs uppercase tracking-label ${isCurrent ? 'text-brand-text' : isCompleted ? 'text-ink-secondary' : 'text-ink-muted'}`}>{stateWord}</span>
              </span>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export default function NewMandatePage() {
  const { address } = useAccount()
  const { writeContractAsync } = useWriteContract()
  const [step, setStep] = useState<FlowStep>('form')
  const [agentId, setAgentId] = useState<string>('0x0000000000000000000000000000000000000001')
  const [maxAmountUsd, setMaxAmountUsd] = useState('50')
  const [merchantAllowlist, setMerchantAllowlist] = useState(['shop.example.com'])
  const [merchantInput, setMerchantInput] = useState('')
  const [expirySeconds, setExpirySeconds] = useState<(typeof expiryOptions)[number]['seconds']>(60 * 60)
  const [formError, setFormError] = useState('')
  const [draftRequest, setDraftRequest] = useState<MandateTerms | null>(null)
  const [createResponse, setCreateResponse] = useState<CreateMandateResponse | null>(null)
  const [confirmedMandate, setConfirmedMandate] = useState<ConfirmedMandate | null>(null)
  const [txHash, setTxHash] = useState<`0x${string}` | undefined>()
  // Parsed from the MandateCreated receipt log and kept so confirmation retries resend
  // the real contract id; the contract's global counter can diverge from the draft id.
  const [onchainMandateId, setOnchainMandateId] = useState<number | null>(null)
  const [errorState, setErrorState] = useState<ErrorState | null>(null)
  const [copied, setCopied] = useState<'token' | 'command' | null>(null)
  const hasConfirmedRef = useRef(false)

  const isDemoMode = !contractAddress
  const isFakeTx = confirmedMandate?.txHash === fakeTxHash
  const agentCommand = confirmedMandate
    ? `bun run agent -- shop --mandate ${confirmedMandate.mandateId} --token ${confirmedMandate.capabilityToken} --item usb-c-hub`
    : ''

  const { data: receipt, error: receiptError } = useWaitForTransactionReceipt({
    hash: txHash,
    query: { enabled: step === 'signing' && Boolean(txHash) && txHash !== fakeTxHash },
  })

  const addMerchant = useCallback(() => {
    const nextMerchant = merchantInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '')
    if (!nextMerchant || merchantAllowlist.includes(nextMerchant)) {
      setMerchantInput('')
      return
    }

    setMerchantAllowlist((current) => [...current, nextMerchant])
    setMerchantInput('')
  }, [merchantAllowlist, merchantInput])

  const buildRequest = useCallback(() => {
    const amount = Number(maxAmountUsd)
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError('Enter a max amount greater than $0.')
      return null
    }

    if (merchantAllowlist.length === 0) {
      setFormError('Add at least one allowed merchant.')
      return null
    }

    setFormError('')
    const expiresAt = Math.floor(Date.now() / 1000) + expirySeconds
    const request: MandateTerms = {
      userAddress: address ?? zeroAddress,
      agentId,
      maxAmountCents: Math.round(amount * 100),
      maxAmountUsd,
      currency: 'USD',
      merchantAllowlist,
      expiresAt,
      expirySeconds,
    }

    return request
  }, [address, agentId, expirySeconds, maxAmountUsd, merchantAllowlist])

  const submitMandate = useCallback(
    async (requestOverride?: MandateTerms) => {
      const request = requestOverride ?? buildRequest()
      if (!request) return

      setStep('form')
      setErrorState(null)
      setDraftRequest(request)

      if (useFixtures) {
        setCreateResponse(buildFixtureCreateResponse(request))
        setStep('review')
        return
      }

      try {
        const response = await fetch(`${apiBaseUrl}/mandates`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userAddress: request.userAddress,
            agentId: request.agentId,
            maxAmountCents: request.maxAmountCents,
            currency: request.currency,
            merchantAllowlist: request.merchantAllowlist,
            expiresAt: request.expiresAt,
          } satisfies CreateMandateRequest),
        })

        if (!response.ok) throw new Error('Server unavailable. Check that the server is running.')

        const nextResponse = normalizeCreateResponse((await response.json()) as JsonCreateMandateResponse)
        setCreateResponse(nextResponse)
        setStep('review')
      } catch {
        setErrorState({ message: 'Server unavailable. Check that the server is running.', action: 'form' })
        setStep('error')
      }
    },
    [buildRequest],
  )

  const confirmMandate = useCallback(async (draft: CreateMandateResponse, nextTxHash: `0x${string}`, onchainMandateId: number) => {
    setStep('confirming')
    setErrorState(null)

    if (useFixtures) {
      setConfirmedMandate({ mandateId: onchainMandateId, capabilityToken: draft.capabilityToken, txHash: nextTxHash })
      setStep('success')
      return
    }

    try {
      const response = await fetch(`${apiBaseUrl}/mandates/${draft.mandateDraftId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash: nextTxHash, onchainMandateId }),
      })

      if (!response.ok) throw new Error('Server unavailable. Check that the server is running.')

      setConfirmedMandate({ mandateId: onchainMandateId, capabilityToken: draft.capabilityToken, txHash: nextTxHash })
      setStep('success')
    } catch {
      setErrorState({ message: 'Server unavailable. Check that the server is running.', action: 'confirm' })
      setStep('error')
    }
  }, [])

  const signMandate = useCallback(async () => {
    if (!createResponse) return

    hasConfirmedRef.current = false
    setOnchainMandateId(null)
    setErrorState(null)

    if (isDemoMode || useFixtures) {
      setTxHash(fakeTxHash)
      await confirmMandate(createResponse, fakeTxHash, createResponse.mandateDraftId)
      return
    }

    try {
      setStep('signing')
      const nextTxHash = await writeContractAsync({
        address: contractAddress,
        abi: createMandateAbi,
        functionName: 'createMandate',
        args: createResponse.contractCall.args as CreateMandateArgs,
      })
      setTxHash(nextTxHash)
    } catch (error) {
      setErrorState({
        message: isWalletRejected(error) ? 'Transaction rejected in wallet.' : 'Transaction could not be submitted. Check wallet network and try again.',
        action: 'wallet',
      })
      setStep('error')
    }
  }, [confirmMandate, createResponse, isDemoMode, writeContractAsync])

  useEffect(() => {
    if (!createResponse || !txHash || !receipt || hasConfirmedRef.current) return

    hasConfirmedRef.current = true
    const parsedMandateId = getOnchainMandateId(receipt, createResponse.mandateDraftId)
    setOnchainMandateId(parsedMandateId)
    void confirmMandate(createResponse, txHash, parsedMandateId)
  }, [confirmMandate, createResponse, receipt, txHash])

  useEffect(() => {
    if (!receiptError || step !== 'signing') return

    setErrorState({ message: 'Transaction could not be confirmed. Try signing again.', action: 'wallet' })
    setStep('error')
  }, [receiptError, step])

  const maxAmountCents = Math.round((Number(maxAmountUsd) || 0) * 100)

  useEffect(() => {
    if (!copied) return

    const timeout = window.setTimeout(() => setCopied(null), 2000)
    return () => window.clearTimeout(timeout)
  }, [copied])

  async function copyToClipboard(value: string, target: 'token' | 'command') {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(target)
    } catch {
      setCopied(null)
    }
  }

  return (
    <div data-testid="new-mandate-page" className="mx-auto max-w-4xl space-y-8">
      <section className="space-y-4">
        <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/20 bg-blue-500/10 px-4 py-1.5 text-sm font-medium text-brand-text">
          <span className="h-2 w-2 rounded-full bg-blue-400" />
          Create on Mantle Sepolia
        </div>
        <div className="space-y-3">
          <h1 className="text-4xl font-bold tracking-tight text-white md:text-5xl">Create payment mandate</h1>
          <p className="max-w-2xl text-lg leading-relaxed text-ink-secondary">
            Grant a single agent a capped, merchant-scoped payment authority. Your capability token appears only after confirmation.
          </p>
        </div>
      </section>

      <FlowSteps step={step} />

      {step === 'form' ? (
        <form
          data-testid="mandate-form"
          className="rounded-xl border border-line bg-surface-raised p-6 shadow-2xl shadow-gray-950/40 md:p-8"
          onSubmit={(event) => {
            event.preventDefault()
            void submitMandate()
          }}
        >
          <div className="grid gap-6">
            <div className="grid gap-6 md:grid-cols-2">
              <label className="space-y-2">
                <span className="text-sm font-semibold text-gray-200">Agent</span>
                <select
                  value={agentId}
                  onChange={(event) => setAgentId(event.target.value)}
                  className="w-full rounded-lg border border-line-strong bg-surface px-4 py-3 text-ink outline-none transition-colors focus:border-brand"
                >
                  {agentOptions.map((option) => (
                    <option key={option.address} value={option.address}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-2">
                <span className="text-sm font-semibold text-gray-200">Expiry</span>
                <div className="grid grid-cols-3 gap-2">
                  {expiryOptions.map((option) => (
                    <button
                      key={option.seconds}
                      type="button"
                      onClick={() => setExpirySeconds(option.seconds)}
                      className={`rounded-lg border px-3 py-3 text-sm font-semibold transition-colors ${
                        expirySeconds === option.seconds
                          ? 'border-brand bg-brand text-white'
                          : 'border-line-strong bg-surface text-ink-secondary hover:border-ink-muted'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-gray-200">Max amount</span>
                <span className="text-xs uppercase tracking-label text-ink-muted">USD</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {amountPresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMaxAmountUsd(preset)}
                    className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
                      maxAmountUsd === preset
                        ? 'border-brand bg-brand text-white'
                        : 'border-line-strong bg-surface text-ink-secondary hover:border-ink-muted'
                    }`}
                  >
                    ${preset}
                  </button>
                ))}
              </div>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-muted">$</span>
                <input
                  data-testid="max-amount-input"
                  value={maxAmountUsd}
                  onChange={(event) => setMaxAmountUsd(event.target.value)}
                  inputMode="decimal"
                  className="w-full rounded-lg border border-line-strong bg-surface py-3 pl-8 pr-4 text-ink outline-none transition-colors focus:border-brand"
                  aria-label="Max amount in USD"
                />
              </div>
            </div>

            <div className="space-y-3">
              <span className="text-sm font-semibold text-gray-200">Merchant allowlist</span>
              <div className="flex flex-wrap gap-2 rounded-lg border border-line-strong bg-surface p-3">
                {merchantAllowlist.map((merchant) => (
                  <span key={merchant} className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-sm text-blue-300">
                    {merchant}
                    <button
                      type="button"
                      onClick={() => setMerchantAllowlist((current) => current.filter((item) => item !== merchant))}
                      className="text-blue-200 hover:text-white"
                      aria-label={`Remove ${merchant}`}
                    >
                      x
                    </button>
                  </span>
                ))}
                <input
                  value={merchantInput}
                  onChange={(event) => setMerchantInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ',') {
                      event.preventDefault()
                      addMerchant()
                    }
                  }}
                  placeholder="merchant.example.com"
                  className="min-w-48 flex-1 bg-transparent px-1 py-1.5 text-sm text-ink outline-none placeholder:text-ink-muted"
                  aria-label="Add merchant domain"
                />
              </div>
              <button type="button" onClick={addMerchant} className="text-sm font-medium text-brand-text transition-colors hover:text-brand-emphasis">
                Add merchant
              </button>
            </div>

            {!address && !useFixtures ? <Notice tone="amber">Connect a wallet before signing. The form can still create a demo draft for API checks.</Notice> : null}
            {formError ? <Notice tone="red">{formError}</Notice> : null}

            <div className="flex flex-col gap-4 border-t border-line pt-6 md:flex-row md:items-center md:justify-between">
              <p className="text-sm text-ink-muted">Policy preview: {formatCurrency(maxAmountCents)} for {merchantAllowlist.join(', ') || 'no merchants yet'}</p>
              <button
                data-testid="submit-mandate"
                type="submit"
                className="inline-flex items-center justify-center rounded-lg bg-brand px-6 py-3 font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                Create draft
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {step === 'review' && createResponse && draftRequest ? (
        <section className="rounded-xl border border-line bg-surface-raised p-6 shadow-2xl shadow-gray-950/40 md:p-8">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-label text-brand-text">Review policy</p>
              <h2 className="text-3xl font-bold tracking-tight text-white">Ready for wallet signature</h2>
              <p className="text-ink-secondary">Authorize {draftRequest.agentId} to spend up to {formatCurrency(draftRequest.maxAmountCents)} at approved merchants.</p>
            </div>
            <button
              data-testid="sign-tx"
              type="button"
              onClick={() => void signMandate()}
              className="inline-flex items-center justify-center rounded-lg bg-brand px-6 py-3 font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              Sign transaction
            </button>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <DetailItem label="Policy hash" value={truncateHash(createResponse.policyHash)} />
            <DetailItem label="Terms" value={`${formatCurrency(draftRequest.maxAmountCents)} cap until ${formatExpiry(draftRequest.expiresAt)}`} />
            <DetailItem label="Agent" value={draftRequest.agentId} />
            <DetailItem label="Merchant allowlist" value={draftRequest.merchantAllowlist.join(', ')} />
          </div>

          <div className="mt-6 space-y-3">
            {isDemoMode || useFixtures ? <Notice tone="amber">Demo mode - signing is simulated and a demo transaction hash will be confirmed.</Notice> : null}
            <Notice tone="blue">Capability token is sealed until confirmation and will be shown once on the success screen.</Notice>
          </div>
        </section>
      ) : null}

      {step === 'signing' ? (
        <section className="rounded-xl border border-line bg-surface-raised p-10 text-center shadow-2xl shadow-gray-950/40">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <h2 className="mt-5 text-2xl font-bold text-white">Waiting for confirmation...</h2>
          <p className="mt-2 text-ink-secondary">Keep your wallet open while Mantle Sepolia confirms the transaction.</p>
        </section>
      ) : null}

      {step === 'confirming' ? (
        <section className="rounded-xl border border-line bg-surface-raised p-10 text-center shadow-2xl shadow-gray-950/40">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <h2 className="mt-5 text-2xl font-bold text-white">Waiting for confirmation...</h2>
          <p className="mt-2 text-ink-secondary">Registering the transaction with AgentPay and preparing the one-time capability token.</p>
        </section>
      ) : null}

      {step === 'success' && confirmedMandate ? (
        <section data-testid="success-panel" className="rounded-xl border border-line bg-surface-raised p-6 shadow-2xl shadow-gray-950/40 md:p-8">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-label text-green-400">Mandate confirmed</p>
            <h2 className="text-4xl font-bold tracking-tight text-white">Mandate #{confirmedMandate.mandateId}</h2>
            <p className="text-ink-secondary">Your agent can now execute exactly one scoped payment.</p>
          </div>

          <div className="mt-6 space-y-4">
            <Notice tone="amber">⚠️ Shown once - copy now. This token cannot be recovered.</Notice>
            <div className="rounded-lg border border-line bg-surface/70 p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <code data-testid="capability-token" className="break-all font-mono text-sm leading-relaxed text-ink">
                  {confirmedMandate.capabilityToken}
                </code>
                <button
                  type="button"
                  onClick={() => void copyToClipboard(confirmedMandate.capabilityToken, 'token')}
                  className="shrink-0 rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-secondary transition-colors hover:border-brand hover:text-white"
                >
                  {copied === 'token' ? 'Copied' : 'Copy token'}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-line bg-surface/70 p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <code className="break-all font-mono text-sm leading-relaxed text-ink">{agentCommand}</code>
                <button
                  type="button"
                  onClick={() => void copyToClipboard(agentCommand, 'command')}
                  className="shrink-0 rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-secondary transition-colors hover:border-brand hover:text-white"
                >
                  {copied === 'command' ? 'Copied' : 'Copy agent command'}
                </button>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3 border-t border-line pt-6 md:flex-row md:items-center md:justify-between">
            {isFakeTx ? (
              <span data-testid="explorer-link" className="text-sm text-ink-secondary">Demo mode - no on-chain tx</span>
            ) : (
              <a
                data-testid="explorer-link"
                href={`${mantleExplorerBaseUrl}${confirmedMandate.txHash}`}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-brand-text transition-colors hover:text-brand-emphasis"
              >
                View transaction {truncateHash(confirmedMandate.txHash)}
              </a>
            )}
            <Link href="/dashboard" className="inline-flex items-center justify-center rounded-lg bg-gray-800 px-5 py-2.5 font-semibold text-white transition-colors hover:bg-gray-700">
              View dashboard
            </Link>
          </div>
        </section>
      ) : null}

      {step === 'error' && errorState ? (
        <section className="rounded-xl border border-red-500/20 bg-surface-raised p-6 shadow-2xl shadow-gray-950/40 md:p-8">
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-label text-red-400">Action needed</p>
            <h2 className="text-3xl font-bold text-white">Mandate flow paused</h2>
            <p className="text-ink-secondary">{errorState.message}</p>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            {errorState.action === 'form' && draftRequest ? (
              <button
                type="button"
                onClick={() => void submitMandate(draftRequest)}
                className="rounded-lg bg-brand px-5 py-2.5 font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                Retry draft
              </button>
            ) : null}
            {errorState.action === 'confirm' && createResponse && txHash ? (
              <button
                type="button"
                onClick={() => void confirmMandate(createResponse, txHash, onchainMandateId ?? createResponse.mandateDraftId)}
                className="rounded-lg bg-brand px-5 py-2.5 font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                Retry confirmation
              </button>
            ) : null}
            {errorState.action === 'wallet' ? (
              <button
                type="button"
                onClick={() => setStep('review')}
                className="rounded-lg bg-brand px-5 py-2.5 font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                Back to review
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setStep('form')}
              className="rounded-lg border border-line-strong px-5 py-2.5 font-semibold text-ink-secondary transition-colors hover:border-line-strong hover:text-white"
            >
              Edit form
            </button>
          </div>
        </section>
      ) : null}
    </div>
  )
}
