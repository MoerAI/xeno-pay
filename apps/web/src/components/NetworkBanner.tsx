'use client'

import { mantleSepoliaTestnet } from 'viem/chains'
import { useChainId, useSwitchChain } from 'wagmi'

export function NetworkBanner() {
  const chainId = useChainId()
  const { switchChain } = useSwitchChain()

  if (!chainId || chainId === mantleSepoliaTestnet.id) return null

  return (
    <div
      data-testid="network-banner"
      className="bg-amber-500/10 border-b border-amber-500/20 text-amber-400 text-sm text-center py-2 px-4"
    >
      Please switch to{' '}
      <button
        type="button"
        onClick={() => switchChain({ chainId: mantleSepoliaTestnet.id })}
        className="underline font-medium hover:text-amber-300"
      >
        Mantle Sepolia Testnet
      </button>{' '}
      to use AgentPay
    </div>
  )
}
