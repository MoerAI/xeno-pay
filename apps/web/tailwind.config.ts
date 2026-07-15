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
        // Semantic readability tokens (mapped to CSS custom properties in globals.css).
        // `<alpha-value>` channels preserve opacity modifiers like bg-surface/70.
        ink: {
          DEFAULT: 'rgb(var(--ink) / <alpha-value>)',
          secondary: 'rgb(var(--ink-secondary) / <alpha-value>)',
          muted: 'rgb(var(--ink-muted) / <alpha-value>)',
        },
        surface: {
          DEFAULT: 'rgb(var(--surface) / <alpha-value>)',
          raised: 'rgb(var(--surface-raised) / <alpha-value>)',
        },
        line: {
          DEFAULT: 'rgb(var(--line) / <alpha-value>)',
          strong: 'rgb(var(--line-strong) / <alpha-value>)',
        },
        brand: {
          DEFAULT: 'rgb(var(--brand) / <alpha-value>)',
          hover: 'rgb(var(--brand-hover) / <alpha-value>)',
          text: 'rgb(var(--brand-text) / <alpha-value>)',
          emphasis: 'rgb(var(--brand-emphasis) / <alpha-value>)',
        },
      },
      letterSpacing: {
        label: 'var(--tracking-label)',
      },
      spacing: {
        section: 'var(--space-section)',
        group: 'var(--space-group)',
        stack: 'var(--space-stack)',
        field: 'var(--space-field)',
        inline: 'var(--space-inline)',
      },
    },
  },
  plugins: [],
}

export default config
