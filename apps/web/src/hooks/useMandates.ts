'use client'

import { useEffect, useState } from 'react'
import type { MandateView } from '@agentpay/shared'
import { mandateFixtures } from '@/lib/fixtures'

export function useMandates() {
  const [mandates, setMandates] = useState<MandateView[]>([])
  const [isLoading, setIsLoading] = useState(process.env.NEXT_PUBLIC_USE_FIXTURES !== '1')

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_USE_FIXTURES === '1') {
      setMandates(mandateFixtures)
      setIsLoading(false)
      return
    }

    let isMounted = true

    async function loadMandates() {
      try {
        const response = await fetch('/mandates')
        if (!response.ok) throw new Error('Failed to load mandates')

        const nextMandates = (await response.json()) as MandateView[]
        if (isMounted) setMandates(nextMandates)
      } catch {
        if (isMounted) setMandates([])
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }

    loadMandates()

    return () => {
      isMounted = false
    }
  }, [])

  return { mandates, isLoading }
}
