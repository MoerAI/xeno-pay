'use client'

import { MandateStatus, type MandateView } from '@agentpay/shared'
import Link from 'next/link'
import { useMandates } from '@/hooks/useMandates'

const statusLabels: Record<MandateStatus, string> = {
  [MandateStatus.None]: 'None',
  [MandateStatus.Active]: 'Active',
  [MandateStatus.Spent]: 'Spent',
  [MandateStatus.Revoked]: 'Revoked',
  [MandateStatus.Expired]: 'Expired',
  [MandateStatus.Failed]: 'Failed',
}

const statusClasses: Record<MandateStatus, string> = {
  [MandateStatus.None]: 'bg-status-none/20 text-gray-400 border-status-none/30',
  [MandateStatus.Active]: 'bg-status-active/20 text-status-active border-status-active/30',
  [MandateStatus.Spent]: 'bg-status-spent/20 text-status-spent border-status-spent/30',
  [MandateStatus.Revoked]: 'bg-status-revoked/20 text-status-revoked border-status-revoked/30',
  [MandateStatus.Expired]: 'bg-status-expired/20 text-status-expired border-status-expired/30',
  [MandateStatus.Failed]: 'bg-status-failed/20 text-status-failed border-status-failed/30',
}

const mantleExplorerBaseUrl = 'https://sepolia.mantlescan.xyz/tx/'

function formatCurrency(amountCents?: number) {
  if (amountCents === undefined) return '—'

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amountCents / 100)
}

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(timestamp)
}

function truncateHash(hash: `0x${string}`) {
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`
}

function ExplorerLink({ hash, testId, label }: { hash?: `0x${string}`; testId: string; label: string }) {
  if (!hash) {
    return (
      <span className="text-sm text-gray-600" data-testid={testId}>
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
      className="text-sm text-blue-400 hover:text-blue-300 transition-colors"
    >
      {label}: {truncateHash(hash)}
    </a>
  )
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs uppercase tracking-[0.18em] text-gray-500">{label}</dt>
      <dd className="text-sm font-medium text-gray-100">{value}</dd>
    </div>
  )
}

function MandateCard({ mandate }: { mandate: MandateView }) {
  const isSpent = mandate.status === MandateStatus.Spent
  const isActive = mandate.status === MandateStatus.Active
  const merchant = mandate.merchantAllowlist.join(', ')

  return (
    <article
      data-testid={`mandate-card-${mandate.id}`}
      className="bg-gray-900 border border-gray-800 rounded-xl p-6 space-y-6 shadow-2xl shadow-gray-950/40"
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span
              data-testid="status-badge"
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] ${statusClasses[mandate.status]}`}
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
            <p className="mt-1 text-sm text-gray-400">Authorized for {mandate.agentId}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          {isSpent ? (
            <button
              type="button"
              disabled
              title="Mandate already spent — reuse blocked"
              data-testid="try-reuse"
              className="cursor-not-allowed rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-2 text-sm font-semibold text-blue-300 opacity-80"
            >
              Try reuse
            </button>
          ) : null}
          {isActive ? (
            <button
              type="button"
              disabled
              data-testid="revoke-mandate"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-300 opacity-80"
            >
              Revoke
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-gray-800 bg-gray-950/70 p-4">
          <dt className="text-xs uppercase tracking-[0.18em] text-gray-500">Allowed</dt>
          <dd className="mt-2 text-2xl font-bold text-white">{formatCurrency(mandate.maxAmountCents)}</dd>
        </div>
        <div className="rounded-lg border border-gray-800 bg-gray-950/70 p-4">
          <dt className="text-xs uppercase tracking-[0.18em] text-gray-500">Actual</dt>
          <dd className={`mt-2 text-2xl font-bold ${isSpent ? 'text-blue-300' : 'text-white'}`}>
            {formatCurrency(mandate.actualAmountCents)}
          </dd>
        </div>
        <div className="rounded-lg border border-gray-800 bg-gray-950/70 p-4 md:col-span-2">
          <dt className="text-xs uppercase tracking-[0.18em] text-gray-500">Masked payment</dt>
          <dd className="mt-2 font-mono text-lg font-semibold text-gray-100">{mandate.maskedPayment ?? 'Not issued'}</dd>
        </div>
      </div>

      <dl className="grid gap-4 border-t border-gray-800 pt-5 md:grid-cols-2 lg:grid-cols-4">
        <DetailItem label="Merchant" value={merchant} />
        <DetailItem label="Agent ID" value={mandate.agentId} />
        <DetailItem label="Created" value={formatDate(mandate.createdAt)} />
        <DetailItem label="Expires" value={formatDate(mandate.expiresAt)} />
      </dl>

      <div className="flex flex-col gap-2 border-t border-gray-800 pt-5 md:flex-row md:items-center md:justify-between">
        <ExplorerLink hash={mandate.createdTxHash} testId="tx-link-create" label="Create tx" />
        <ExplorerLink hash={mandate.spentTxHash} testId="tx-link-spent" label="Spent tx" />
      </div>
    </article>
  )
}

export default function DashboardPage() {
  const { mandates, isLoading } = useMandates()

  return (
    <div data-testid="dashboard-page" className="space-y-8">
      <section className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/20 bg-blue-500/10 px-4 py-1.5 text-sm font-medium text-blue-400">
            <span className="h-2 w-2 rounded-full bg-blue-400" />
            Receipt dashboard
          </div>
          <div className="space-y-3">
            <h1 className="text-4xl font-bold tracking-tight text-white md:text-5xl">One-time payment receipts</h1>
            <p className="text-lg leading-relaxed text-gray-400">
              Every mandate shows its chain record, spend state, and masked payment. Once a mandate is spent, reuse is visibly blocked.
            </p>
          </div>
        </div>
        <Link
          href="/mandates/new"
          className="inline-flex items-center justify-center rounded-lg bg-blue-500 px-6 py-3 font-semibold text-white transition-colors hover:bg-blue-400"
        >
          Create mandate
        </Link>
      </section>

      {isLoading ? (
        <div className="rounded-xl border border-gray-800 bg-gray-900 p-8 text-center text-gray-400">Loading mandates…</div>
      ) : mandates.length > 0 ? (
        <section data-testid="mandate-list" className="grid gap-5">
          {mandates.map((mandate) => (
            <MandateCard key={mandate.id} mandate={mandate} />
          ))}
        </section>
      ) : (
        <section className="rounded-xl border border-gray-800 bg-gray-900 p-10 text-center">
          <h2 className="text-2xl font-bold text-white">No mandates yet — create your first one</h2>
          <p className="mx-auto mt-3 max-w-lg text-gray-400">
            Create a one-time guarantee for an AI agent, then return here to audit the receipt lifecycle.
          </p>
          <Link
            href="/mandates/new"
            className="mt-6 inline-flex items-center justify-center rounded-lg bg-blue-500 px-6 py-3 font-semibold text-white transition-colors hover:bg-blue-400"
          >
            Create mandate
          </Link>
        </section>
      )}
    </div>
  )
}
