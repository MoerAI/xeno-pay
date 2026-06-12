import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        'status-active': '#22c55e',
        'status-spent': '#3b82f6',
        'status-revoked': '#ef4444',
        'status-failed': '#ef4444',
        'status-expired': '#6b7280',
        'status-none': '#374151',
      },
    },
  },
  plugins: [],
}

export default config
