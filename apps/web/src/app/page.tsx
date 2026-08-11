import Link from 'next/link'

export default function HomePage() {
  return (
    <div data-testid="landing-page" className="flex flex-col items-center justify-center min-h-[70vh] text-center gap-8">
      <div className="space-y-4 max-w-2xl">
        <div className="inline-flex items-center gap-2 bg-blue-500/10 border border-blue-500/20 rounded-full px-4 py-1.5 text-blue-400 text-sm font-medium">
          <span className="w-2 h-2 bg-blue-400 rounded-full animate-pulse" />
          Mantle Sepolia Testnet
        </div>
        <h1 className="text-5xl font-bold tracking-tight text-white">
          One-Time Payments
          <br />
          <span className="text-blue-400">for AI Agents</span>
        </h1>
        <p className="text-xl text-ink-secondary leading-relaxed">
          Grant AI agents one-time payment authority on Mantle. Your card details stay hidden — agents never see them.
        </p>
      </div>

      <div data-testid="trust-copy" className="bg-surface-raised border border-line rounded-xl p-6 max-w-lg text-left space-y-3">
        <h3 className="font-semibold text-white">How it works</h3>
        <ul className="space-y-2 text-sm text-ink-secondary">
          <li className="flex items-start gap-2">
            <span className="text-green-400 mt-0.5">✓</span>
            <span>Your card is stored by the issuer, not by AgentPay. Agents never see it.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-green-400 mt-0.5">✓</span>
            <span>Create a one-time mandate on Mantle — set amount, merchant, and expiry.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-green-400 mt-0.5">✓</span>
            <span>After one use, the payment instrument is permanently canceled.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-green-400 mt-0.5">✓</span>
            <span>Every payment is recorded on-chain — fully auditable.</span>
          </li>
        </ul>
      </div>

      <div className="flex gap-4">
        <Link
          href="/mandates/new"
          data-testid="create-mandate-cta"
          className="bg-brand hover:bg-brand-hover text-white font-semibold px-8 py-3 rounded-lg transition-colors"
        >
          Create Mandate
        </Link>
        <Link
          href="/dashboard"
          data-testid="dashboard-cta"
          className="bg-gray-800 hover:bg-gray-700 text-white font-semibold px-8 py-3 rounded-lg transition-colors"
        >
          View Dashboard
        </Link>
      </div>
    </div>
  )
}
