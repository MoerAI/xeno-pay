'use client'

import { useCallback, useEffect, useState } from 'react'
import { MandateStatus, type MandateView } from '@agentpay/shared'
import { useAccount } from 'wagmi'
import { mandateFixtures } from '@/lib/fixtures'

const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4242'
const pollIntervalMs = 5000

type MandatesResponse = { mandates: MandateView[] } | MandateView[]

export function useMandates() {
  const { address } = useAccount()
  const [mandates, setMandates] = useState<MandateView[]>([])
  const [isLoading, setIsLoading] = useState(false)

  const refetchMandates = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_USE_FIXTURES === '1') {
      setMandates(mandateFixtures)
      setIsLoading(false)
      return
    }

    if (!address) {
      setMandates([])
      setIsLoading(false)
      return
    }

    const userAddress = address.toLowerCase()

    try {
      const response = await fetch(`${apiBaseUrl}/mandates?user=${userAddress}`)
      if (!response.ok) throw new Error('Failed to load mandates')

      const body = (await response.json()) as MandatesResponse
      const nextMandates = Array.isArray(body) ? body : body.mandates
      setMandates(nextMandates)
    } catch {
    } finally {
      setIsLoading(false)
    }
  }, [address])

  const revokeMandate = useCallback(
    async (id: number) => {
      if (process.env.NEXT_PUBLIC_USE_FIXTURES === '1') {
        setMandates((current) => current.map((mandate) => (mandate.id === id ? { ...mandate, status: MandateStatus.Revoked } : mandate)))
        return
      }

      const response = await fetch(`${apiBaseUrl}/mandates/${id}/revoke`, { method: 'POST' })
      if (!response.ok) throw new Error('Failed to revoke mandate')
      await refetchMandates()
    },
    [refetchMandates],
  )

  useEffect(() => {
    setIsLoading(process.env.NEXT_PUBLIC_USE_FIXTURES !== '1' && Boolean(address))
    void refetchMandates()

    if (process.env.NEXT_PUBLIC_USE_FIXTURES === '1' || !address) return

    const interval = window.setInterval(() => void refetchMandates(), pollIntervalMs)

    return () => {
      window.clearInterval(interval)
    }
  }, [address, refetchMandates])

  return { mandates, isLoading, refetchMandates, revokeMandate }
}
