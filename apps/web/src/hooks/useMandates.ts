'use client'

import { useCallback } from 'react'
import { MandateStatus, type MandateView } from '@agentpay/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAccount } from 'wagmi'
import { fetchMandates, revokeMandateRequest } from '@/lib/api'
import { mandateFixtures } from '@/lib/fixtures'

const useFixtures = process.env.NEXT_PUBLIC_USE_FIXTURES === '1'
const pollIntervalMs = 5000

export function useMandates() {
  const { address } = useAccount()
  const queryClient = useQueryClient()
  const userAddress = address?.toLowerCase()
  const queryKey = ['mandates', useFixtures ? 'fixtures' : userAddress ?? 'disconnected'] as const

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => (useFixtures ? Promise.resolve(mandateFixtures) : fetchMandates(userAddress as string)),
    enabled: useFixtures || Boolean(userAddress),
    refetchInterval: useFixtures ? false : pollIntervalMs,
    staleTime: useFixtures ? Infinity : 0,
  })

  const refetchMandates = useCallback(async () => {
    await refetch()
  }, [refetch])

  const revokeMandate = useCallback(
    async (id: number) => {
      if (useFixtures) {
        queryClient.setQueryData<MandateView[]>(['mandates', 'fixtures'], (current) =>
          (current ?? []).map((mandate) => (mandate.id === id ? { ...mandate, status: MandateStatus.Revoked } : mandate)),
        )
        return
      }

      await revokeMandateRequest(id)
      await refetch()
    },
    [queryClient, refetch],
  )

  return { mandates: data ?? [], isLoading, isError, refetchMandates, revokeMandate }
}
