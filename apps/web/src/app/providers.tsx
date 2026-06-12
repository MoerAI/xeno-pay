'use client'

import '@rainbow-me/rainbowkit/styles.css'

import { RainbowKitProvider, getDefaultConfig } from '@rainbow-me/rainbowkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { mantleSepoliaTestnet } from 'viem/chains'
import { WagmiProvider } from 'wagmi'

const config = getDefaultConfig({
  appName: 'AgentPay',
  projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? 'c4f79cc821944d9680842e34466bfbd',
  chains: [mantleSepoliaTestnet],
  ssr: true,
})

const queryClient = new QueryClient()

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider>{children}</RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
