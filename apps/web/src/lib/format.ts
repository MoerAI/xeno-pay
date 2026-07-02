// Intl formatter construction is expensive — hoist to module level so cards and
// form previews reuse the same instances across renders.
const usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

const dateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'UTC',
  timeZoneName: 'short',
})

const expiryFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'UTC',
  timeZoneName: 'short',
})

export function formatCurrency(amountCents?: number) {
  if (amountCents === undefined) return '—'

  return usdFormatter.format(amountCents / 100)
}

export function formatDate(timestamp: number) {
  // Fixtures store milliseconds while the server stores seconds.
  const timestampMs = timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp

  return dateTimeFormatter.format(timestampMs)
}

export function formatExpiry(timestampSeconds: number) {
  return expiryFormatter.format(timestampSeconds * 1000)
}
