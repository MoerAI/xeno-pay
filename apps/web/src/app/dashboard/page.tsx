'use client'

import { MandateStatus, type AgentPayRequest, type ErrorBody, type MandateView } from '@agentpay/shared'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { keccak256, toBytes } from 'viem'
import { useMandates } from '@/hooks/useMandates'
import { apiBaseUrl, fetchExecutions, type ExecutionRow } from '@/lib/api'
import { mandateFixtures } from '@/lib/fixtures'
import { formatCurrency, formatDate } from '@/lib/format'

const statusLabels: Record<MandateStatus, string> = {
  [MandateStatus.None]: 'None',
  [MandateStatus.Active]: 'Active',
  [MandateStatus.Spent]: 'Spent',
  [MandateStatus.Revoked]: 'Revoked',
  [MandateStatus.Expired]: 'Expired',
  [MandateStatus.Failed]: 'Failed',
}

const statusClasses: Record<MandateStatus, string> = {
  [MandateStatus.None]: 'bg-status-none/20 text-ink-muted border-status-none/30',
  [MandateStatus.Active]: 'bg-status-active/20 text-status-active border-status-active/30',
  [MandateStatus.Spent]: 'bg-status-spent/20 text-blue-300 border-status-spent/30',
  [MandateStatus.Revoked]: 'bg-status-revoked/20 text-red-300 border-status-revoked/30',
  [MandateStatus.Expired]: 'bg-status-expired/20 text-ink-muted border-status-expired/30',
  [MandateStatus.Failed]: 'bg-status-failed/20 text-red-300 border-status-failed/30',
}

const mantleExplorerBaseUrl = 'https://sepolia.mantlescan.xyz/tx/'
const useFixtures = process.env.NEXT_PUBLIC_USE_FIXTURES === '1'
const zeroHash = `0x${'00'.repeat(32)}` as `0x${string}`

type ReuseError = { code: string; message: string }
type ReuseState = { status: 'idle' | 'submitting'; error: ReuseError | null }

function truncateHash(hash: `0x${string}`) {
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`
}

function ExplorerLink({ hash, testId, label }: { hash?: `0x${string}`; testId: string; label: string }) {
  if (!hash) {
    return (
      <span className="text-sm text-ink-muted" data-testid={testId}>
        {label}: pending
      </span>
    )
  }

  return (
    <a
      href={`${mantleExplorerBaseUrl}${hash}`}
      target="_blank"
      rel="noreferrer"
      data-testid={testId}
      className="text-sm text-brand-text hover:text-brand-emphasis transition-colors"
    >
      {label}: {truncateHash(hash)}
    </a>
  )
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs uppercase tracking-label text-ink-muted">{label}</dt>
      <dd className="text-sm font-medium text-ink-secondary">{value}</dd>
    </div>
  )
}

function isUsableHash(hash: `0x${string}` | null | undefined) {
  return Boolean(hash && hash !== zeroHash)
}

function TraceStep({ label, state }: { label: string; state: 'passed' | 'failed' | 'pending' }) {
  const icon = state === 'passed' ? '✓' : state === 'failed' ? '×' : '–'
  const classes = state === 'passed' ? 'border-green-500/30 bg-green-500/10 text-green-300' : state === 'failed' ? 'border-red-500/30 bg-red-500/10 text-red-300' : 'border-line-strong bg-surface/70 text-ink-muted'

  return (
    <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${classes}`}>
      <span>{icon}</span>
      <span>{label}</span>
    </div>
  )
}

function fixtureExecutions(mandateId: number): ExecutionRow[] {
  const mandate = mandateFixtures.find((item) => item.id === mandateId)
  if (!mandate || (mandate.status !== MandateStatus.Spent && mandate.status !== MandateStatus.Failed)) return []

  const approved = mandate.status === MandateStatus.Spent
  return [
    {
      id: mandateId * 100,
      mandate_id: mandateId,
      amount_cents: mandate.actualAmountCents ?? mandate.maxAmountCents,
      currency: mandate.currency,
      merchant_domain: mandate.merchantAllowlist[0] ?? null,
      status: approved ? 'approved' : 'failed',
      error_code: approved ? null : 'issuer_declined',
      provider_card_id: approved ? 'ic_demo_card_001' : null,
      receipt_hash: mandate.receiptHash ?? null,
      onchain_tx_hash: mandate.spentTxHash ?? null,
      created_at: mandate.createdAt,
    },
  ]
}

function ExecutionTrace({ mandateId }: { mandateId: number }) {
  const {
    data: executions = [],
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['executions', mandateId],
    queryFn: () => (useFixtures ? Promise.resolve(fixtureExecutions(mandateId)) : fetchExecutions(mandateId)),
    staleTime: useFixtures ? Infinity : 30_000,
  })

  const latestExecution = executions[0]
  const policyState = latestExecution ? (latestExecution.error_code && !latestExecution.provider_card_id ? 'failed' : 'passed') : 'pending'
  const cardState = latestExecution?.provider_card_id ? 'passed' : latestExecution && latestExecution.status !== 'pending' ? 'failed' : 'pending'
  const paymentState = latestExecution?.status === 'approved' ? 'passed' : latestExecution?.error_code || latestExecution?.status === 'failed' || latestExecution?.status === 'rejected' ? 'failed' : 'pending'
  const receiptState = isUsableHash(latestExecution?.onchain_tx_hash) ? 'passed' : latestExecution?.status === 'approved' ? 'failed' : 'pending'

  return (
    <section data-testid={`execution-trace-${mandateId}`} className="rounded-lg border border-line bg-surface/70 p-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-label text-ink-secondary">Execution trace</h3>
          <p className="mt-1 text-sm text-ink-muted">Latest payment attempt through policy, card issuance, payment, and receipt.</p>
        </div>
        {latestExecution ? <span className="text-xs font-semibold uppercase tracking-label text-brand-emphasis">{latestExecution.status}</span> : null}
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-4">
        <TraceStep label="Policy check" state={policyState} />
        <TraceStep label="One-time card" state={cardState} />
        <TraceStep label="Payment" state={paymentState} />
        <TraceStep label="On-chain receipt" state={receiptState} />
      </div>

      {isLoading ? <p className="mt-4 text-sm text-ink-muted">Loading execution trace...</p> : null}
      {isError ? (
        <p data-testid={`execution-trace-error-${mandateId}`} className="mt-4 text-sm text-red-300">
          Could not load the execution trace. Check that the server is running.
        </p>
      ) : null}
      {!isLoading && !isError && !latestExecution ? <p className="mt-4 text-sm text-ink-muted">No execution attempts yet.</p> : null}
      {latestExecution ? (
        <div className="mt-4 grid gap-3 text-sm md:grid-cols-2">
          <div className="rounded-lg border border-line bg-surface/70 p-3">
            <p className="text-xs uppercase tracking-label text-ink-muted">Receipt hash</p>
            <p className="mt-1 break-all font-mono text-ink leading-relaxed">{latestExecution.receipt_hash ?? 'pending'}</p>
          </div>
          <div className="rounded-lg border border-line bg-surface/70 p-3">
            <p className="text-xs uppercase tracking-label text-ink-muted">Tx hash</p>
            <p className="mt-1 break-all font-mono text-ink leading-relaxed">{latestExecution.onchain_tx_hash ?? 'pending'}</p>
          </div>
        </div>
      ) : null}
    </section>
  )
}

function ReuseModal({ mandate, onClose }: { mandate: MandateView; onClose: () => void }) {
  const [capabilityToken, setCapabilityToken] = useState('')
  const [reuseState, setReuseState] = useState<ReuseState>({ status: 'idle', error: null })
  const dialogRef = useRef<HTMLElement>(null)
  const tokenInputRef = useRef<HTMLInputElement>(null)
  const isBlocked = reuseState.error?.code === 'mandate_already_spent'

  useEffect(() => {
    tokenInputRef.current?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose()
        return
      }

      if (event.key !== 'Tab' || !dialogRef.current) return

      const focusable = dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href]')
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) return

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  async function attemptReuse() {
    setReuseState({ status: 'submitting', error: null })

    if (useFixtures) {
      await new Promise((resolve) => setTimeout(resolve, 600))
      setReuseState({ status: 'idle', error: { code: 'mandate_already_spent', message: 'This mandate was already spent. One-time use is enforced on-chain and cannot be replayed.' } })
      return
    }

    const cartHash = keccak256(toBytes(JSON.stringify({ item: 'sticker', amountCents: 300 })))
    const request: AgentPayRequest = {
      mandateId: mandate.id,
      agentId: mandate.agentId,
      amountCents: 300,
      currency: 'USD',
      merchant: { domain: 'shop.example.com', name: 'AgentPay Demo Shop', category: 'computer_software_stores' },
      cartHash,
      cartSummary: 'Sticker x 1',
      capabilityToken,
      idempotencyKey: crypto.randomUUID(),
    }

    try {
      const response = await fetch(`${apiBaseUrl}/agent/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      })
      const body = (await response.json()) as Partial<ErrorBody>

      setReuseState({ status: 'idle', error: body.error ?? { code: 'unexpected_response', message: response.ok ? 'Payment unexpectedly approved' : 'Reuse attempt failed' } })
    } catch {
      setReuseState({ status: 'idle', error: { code: 'network_error', message: 'Server unavailable. Check that the server is running.' } })
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/80 px-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reuse-modal-title"
        className="w-full max-w-xl rounded-xl border border-line bg-surface-raised p-6 shadow-2xl shadow-gray-950 md:p-8"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-label text-brand-text">Reuse demo</p>
            <h2 id="reuse-modal-title" className="text-3xl font-bold tracking-tight text-white">Attempt reuse (Demo C)</h2>
            <p className="text-sm leading-relaxed text-ink-secondary">
              Paste the capability token to attempt reusing this spent mandate. This will demonstrate the reuse-block guarantee.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-700 px-3 py-2 text-sm font-semibold text-gray-300 transition-colors hover:border-gray-600 hover:text-white">
            Close
          </button>
        </div>

        <div className="mt-6 space-y-4">
          <input
            ref={tokenInputRef}
            data-testid="reuse-token-input"
            value={capabilityToken}
            onChange={(event) => setCapabilityToken(event.target.value)}
            placeholder="Paste capability token..."
            className="w-full rounded-lg border border-gray-700 bg-surface px-4 py-3 font-mono text-sm text-white outline-none transition-colors placeholder:text-ink-muted focus:border-blue-500"
          />
          <button
            type="button"
            data-testid="attempt-reuse"
            disabled={reuseState.status === 'submitting' || capabilityToken.length === 0}
            onClick={() => void attemptReuse()}
            className="inline-flex w-full items-center justify-center rounded-lg bg-brand px-6 py-3 font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {reuseState.status === 'submitting' ? 'Attempting payment...' : 'Attempt payment'}
          </button>
        </div>

        {isBlocked ? <div className="mt-5 rounded-lg border border-green-500/20 bg-green-500/10 px-4 py-3 text-sm font-semibold text-green-300">Reuse blocked ✓</div> : null}
        {reuseState.error ? (
          <div data-testid="reuse-error" className="mt-5 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <p className="text-xs font-semibold uppercase tracking-label text-red-300">Server declined reuse</p>
            <p className="mt-2 font-mono text-lg font-bold text-white">{reuseState.error.code}</p>
            <p className="mt-1 text-sm text-red-200">{reuseState.error.message}</p>
          </div>
        ) : null}
      </section>
    </div>
  )
}

function MandateCard({ mandate, onTryReuse, onRevoke }: { mandate: MandateView; onTryReuse: (mandate: MandateView) => void; onRevoke: (id: number) => Promise<void> }) {
  const isSpent = mandate.status === MandateStatus.Spent
  const isActive = mandate.status === MandateStatus.Active
  const merchant = mandate.merchantAllowlist.join(', ')
  const [isRevoking, setIsRevoking] = useState(false)

  async function revokeMandate() {
    setIsRevoking(true)
    try {
      await onRevoke(mandate.id)
    } finally {
      setIsRevoking(false)
    }
  }

  return (
    <article
      data-testid={`mandate-card-${mandate.id}`}
      className="bg-surface-raised border border-line rounded-xl p-6 space-y-6 shadow-2xl shadow-gray-950/40"
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span
              data-testid="status-badge"
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-label ${statusClasses[mandate.status]}`}
            >
              {statusLabels[mandate.status]}
            </span>
            {isSpent ? (
              <span className="inline-flex items-center rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-300">
                Single-use guarantee locked
              </span>
            ) : null}
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-white">{merchant}</h2>
            <p className="mt-1 text-sm text-ink-secondary">Authorized for {mandate.agentId}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          {isSpent ? (
            <button
              type="button"
              onClick={() => onTryReuse(mandate)}
              data-testid="try-reuse"
              className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-2 text-sm font-semibold text-blue-300 transition-colors hover:border-blue-400/50 hover:bg-blue-500/20"
            >
              Try reuse
            </button>
          ) : null}
          {isActive ? (
            <button
              type="button"
              disabled={isRevoking}
              onClick={() => void revokeMandate()}
              data-testid="revoke-mandate"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-300 transition-colors hover:border-red-400/50 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRevoking ? 'Revoking...' : 'Revoke'}
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-line bg-surface/70 p-4">
          <dt className="text-xs uppercase tracking-label text-ink-muted">Allowed</dt>
          <dd className="mt-2 text-2xl font-bold text-ink">{formatCurrency(mandate.maxAmountCents)}</dd>
        </div>
        <div className="rounded-lg border border-line bg-surface/70 p-4">
          <dt className="text-xs uppercase tracking-label text-ink-muted">Actual</dt>
          <dd className={`mt-2 text-2xl font-bold ${isSpent ? 'text-brand-emphasis' : 'text-ink'}`}>
            {formatCurrency(mandate.actualAmountCents)}
          </dd>
        </div>
        <div className="rounded-lg border border-line bg-surface/70 p-4 md:col-span-2">
          <dt className="text-xs uppercase tracking-label text-ink-muted">Masked payment</dt>
          <dd className="mt-2 font-mono text-lg font-semibold text-ink">{mandate.maskedPayment ?? 'Not issued'}</dd>
        </div>
      </div>

      <dl className="grid gap-4 border-t border-line pt-5 md:grid-cols-2 lg:grid-cols-4">
        <DetailItem label="Merchant" value={merchant} />
        <DetailItem label="Agent ID" value={mandate.agentId} />
        <DetailItem label="Created" value={formatDate(mandate.createdAt)} />
        <DetailItem label="Expires" value={formatDate(mandate.expiresAt)} />
      </dl>

      <div className="flex flex-col gap-2 border-t border-line pt-5 md:flex-row md:items-center md:justify-between">
        <ExplorerLink hash={mandate.createdTxHash} testId="tx-link-create" label="Create tx" />
        <ExplorerLink hash={mandate.spentTxHash} testId="tx-link-spent" label="Spent tx" />
      </div>

      {isSpent ? <ExecutionTrace mandateId={mandate.id} /> : null}
    </article>
  )
}

export default function DashboardPage() {
  const { mandates, isLoading, isError, revokeMandate } = useMandates()
  const [reuseMandate, setReuseMandate] = useState<MandateView | null>(null)
  const closeReuseModal = useCallback(() => setReuseMandate(null), [])

  return (
    <div data-testid="dashboard-page" className="space-y-section">
      <section className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/20 bg-blue-500/10 px-4 py-1.5 text-sm font-medium text-blue-400">
            <span className="h-2 w-2 rounded-full bg-blue-400" />
            Receipt dashboard
          </div>
          <div className="space-y-3">
            <h1 className="text-4xl font-bold tracking-tight text-white md:text-5xl">One-time payment receipts</h1>
            <p className="text-lg leading-relaxed text-ink-secondary">
              Every mandate shows its chain record, spend state, and masked payment. Once a mandate is spent, reuse is visibly blocked.
            </p>
          </div>
        </div>
        <Link
          href="/mandates/new"
          className="inline-flex items-center justify-center rounded-lg bg-brand px-6 py-3 font-semibold text-white transition-colors hover:bg-brand-hover"
        >
          Create mandate
        </Link>
      </section>

      {isError ? (
        <div data-testid="mandates-error" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
          Could not load mandates. Check that the server is running — retrying automatically.
        </div>
      ) : null}

      {isLoading ? (
        <div className="rounded-xl border border-line bg-surface-raised p-8 text-center text-ink-secondary">Loading mandates…</div>
      ) : mandates.length > 0 ? (
        <section data-testid="mandate-list" className="grid gap-group">
          {mandates.map((mandate) => (
            <MandateCard key={mandate.id} mandate={mandate} onTryReuse={setReuseMandate} onRevoke={revokeMandate} />
          ))}
        </section>
      ) : isError ? null : (
        <section className="rounded-xl border border-line bg-surface-raised p-10 text-center">
          <h2 className="text-2xl font-bold text-white">No mandates yet — create your first one</h2>
          <p className="mx-auto mt-3 max-w-lg text-ink-secondary">
            Create a one-time guarantee for an AI agent, then return here to audit the receipt lifecycle.
          </p>
          <Link
            href="/mandates/new"
            className="mt-6 inline-flex items-center justify-center rounded-lg bg-brand px-6 py-3 font-semibold text-white transition-colors hover:bg-brand-hover"
          >
            Create mandate
          </Link>
        </section>
      )}

      {reuseMandate ? <ReuseModal mandate={reuseMandate} onClose={closeReuseModal} /> : null}
    </div>
  )
}
