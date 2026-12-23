const priceFormatter = new Intl.NumberFormat('it-IT', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
})

export function formatPrice(price) {
  return priceFormatter.format(price)
}

/**
 * Italian price boards print the third decimal smaller: "1,78⁹". Returns [main, last digit].
 * Works on the thousandths integer so float noise (1.7889999) never leaks into the label.
 */
export function splitPrice(price) {
  const milli = Math.round(price * 1000)
  const units = Math.floor(milli / 1000)
  const rest = String(milli % 1000).padStart(3, '0')
  return [`${units},${rest.slice(0, 2)}`, rest[2]]
}

const kmFormatter = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 })

export function formatKm(km) {
  if (!Number.isFinite(km)) return ''
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`
  if (km < 10) return `${kmFormatter.format(Math.round(km * 10) / 10)} km`
  return `${Math.round(km).toLocaleString('it-IT')} km`
}

export function formatDuration(minutes) {
  const total = Math.max(1, Math.round(minutes))
  if (total < 60) return `${total} min`
  const hours = Math.floor(total / 60)
  const rest = total % 60
  return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`
}

const relative = new Intl.RelativeTimeFormat('it', { numeric: 'auto', style: 'short' })
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function formatAge(timestamp, now = Date.now()) {
  if (!timestamp) return ''
  const elapsed = Math.max(0, now - timestamp)
  if (elapsed < MINUTE) return 'adesso'
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour')
  return relative.format(-Math.floor(elapsed / DAY), 'day')
}

const dateTime = new Intl.DateTimeFormat('it-IT', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function formatDateTime(timestamp) {
  return timestamp ? dateTime.format(timestamp) : ''
}

const SMALL_WORDS = new Set([
  'di',
  'da',
  'del',
  'della',
  'dei',
  'e',
  'la',
  'il',
  'lo',
  'srl',
  'snc',
  'sas',
  'spa',
])
const KEEP_UPPER = /^(s\.?r\.?l|s\.?n\.?c|s\.?a\.?s|s\.?p\.?a|ip|q8|gpl|ss|sp|sr|km|a\d+)$/i

/** MIMIT names are often SHOUTED; soften them without mangling acronyms. */
export function tidyName(value) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return ''
  const letters = text.replace(/[^A-Za-zÀ-ÿ]/g, '')
  const upperShare = letters ? letters.replace(/[^A-ZÀ-Þ]/g, '').length / letters.length : 0
  if (upperShare < 0.7) return text
  return text
    .toLowerCase()
    .split(' ')
    .map((word, index) => {
      if (KEEP_UPPER.test(word)) return word.toUpperCase()
      if (index > 0 && SMALL_WORDS.has(word)) return word
      return word.replace(/(^|[-'’/(])(\p{L})/gu, (_, sep, char) => sep + char.toUpperCase())
    })
    .join(' ')
}
