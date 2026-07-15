'use client'

import { ConnectButton } from '@rainbow-me/rainbowkit'
import Link from 'next/link'
import { NetworkBanner } from './NetworkBanner'

export function Header() {
  return (
    <>
      <NetworkBanner />
      <header className="border-b border-line bg-surface/80 backdrop-blur sticky top-0 z-50">
        <div className="container mx-auto px-4 max-w-6xl flex items-center justify-between h-16">
          <Link href="/" className="text-xl font-bold text-white tracking-tight">
            Agent<span className="text-blue-400">Pay</span>
          </Link>
          <nav className="flex items-center gap-6" aria-label="Primary navigation">
            <Link href="/dashboard" className="text-sm text-ink-secondary hover:text-ink transition-colors">
              Dashboard
            </Link>
            <Link href="/mandates/new" className="text-sm text-ink-secondary hover:text-ink transition-colors">
              New Mandate
            </Link>
            <div data-testid="connect-wallet">
              <ConnectButton />
            </div>
          </nav>
        </div>
      </header>
    </>
  )
}
