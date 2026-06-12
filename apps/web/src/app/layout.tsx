import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Providers } from './providers'
import { Header } from '@/components/Header'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'AgentPay — One-Time Payment Mandates for AI Agents',
  description: 'Grant AI agents one-time payment authority without sharing your card details',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className={`${inter.className} bg-gray-950 text-gray-100 min-h-screen`}>
        <Providers>
          <Header />
          <main className="container mx-auto px-4 py-8 max-w-6xl">{children}</main>
        </Providers>
      </body>
    </html>
  )
}
