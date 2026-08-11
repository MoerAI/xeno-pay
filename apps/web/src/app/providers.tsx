'use client'

import '@rainbow-me/rainbowkit/styles.css'

import { RainbowKitProvider, getDefaultConfig } from '@rainbow-me/rainbowkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { mantleSepoliaTestnet } from 'viem/chains'
import { WagmiProvider } from 'wagmi'

const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID

if (!walletConnectProjectId) {
  console.warn('[AgentPay] NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is not set — WalletConnect connections will not work.')
}

const config = getDefaultConfig({
  appName: 'AgentPay',
  projectId: walletConnectProjectId ?? 'missing-walletconnect-project-id',
  chains: [mantleSepoliaTestnet],
  ssr: true,
})

export function Providers({ children }: { children: React.ReactNode }) {
  // Lazy-init so SSR never shares a QueryClient (and its cache) across requests.
  const [queryClient] = useState(() => new QueryClient())

  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider>{children}</RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
