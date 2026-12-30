// All amounts are whole numbers of minor units (cents). No floating point sums anywhere.

const NO_DECIMALS = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'.split(' '))
const THREE_DECIMALS = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '))

export const decimals = (currency: string) => NO_DECIMALS.has(currency) ? 0 : THREE_DECIMALS.has(currency) ? 3 : 2

export const CURRENCIES = ('USD EUR GBP AMD RUB GEL AED ARS AUD AZN BDT BGN BHD BRL BYN CAD CHF CLP CNY COP CRC CZK DKK DOP EGP ' +
  'GHS GTQ HKD HUF IDR ILS INR IQD ISK JMD JOD JPY KES KGS KHR KRW KWD KZT LBP LKR MAD MDL MKD MXN MYR NGN NOK NPR NZD OMR PEN PHP ' +
  'PKR PLN PYG QAR RON RSD SAR SEK SGD THB TJS TND TRY TWD TZS UAH UGX UYU UZS VND XAF XOF ZAR').split(' ')

let names: Intl.DisplayNames | undefined
export function currencyName(code: string) {
  try { return (names ??= new Intl.DisplayNames('en', { type: 'currency' })).of(code) ?? code } catch { return code }
}

const formatters = new Map<string, Intl.NumberFormat>()
export function format(amount: number, currency: string): string {
  let f = formatters.get(currency)
  if (!f) {
    const d = decimals(currency)
    f = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: d, maximumFractionDigits: d })
    formatters.set(currency, f)
  }
  return f.format(amount / 10 ** decimals(currency))
}

/** Short form for chart axes: $1.2K. */
export const compact = (amount: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(amount / 10 ** decimals(currency))

/** Plain number for input fields: 1050 USD → "10.50". */
export const toInput = (amount: number, currency: string) => (amount / 10 ** decimals(currency)).toFixed(decimals(currency))

/** Rewrites "1.234,56", "1,234.56", "12,5" and "1 200" as a plain decimal string. */
function normalise(text: string): string | null {
  let s = text.trim().replace(/[\s'’\u00a0]/g, '')
  if (!/^-?[\d.,]+$/.test(s)) return null
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',')
  if (dot >= 0 && comma >= 0) {
    const [dec, thou] = dot > comma ? ['.', ','] : [',', '.']
    s = s.split(thou).join('').replace(dec, '.')
  } else if (comma >= 0) {
    // "1,234,567" can only be thousands; a single comma is a decimal comma unless exactly 3 digits follow.
    s = /^-?[1-9]\d{0,2}(,\d{3})+$/.test(s) ? s.split(',').join('') : s.replace(',', '.')
  } else if (s.split('.').length > 2) s = /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s) ? s.split('.').join('') : s
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? s : null
}

export function parseNumber(text: string): number | null {
  const s = normalise(text)
  return s === null ? null : Number(s)
}

/** Parses typed money, with simple sums such as "12.50 + 4 - 1". Null when it isn't valid. */
export function parseMoney(text: string, currency: string): number | null {
  const terms = text.replace(/\s*([+-])\s*/g, ' $1').trim().match(/[+-]?[^+-]+/g)
  if (!terms) return null
  let total = 0
  for (const term of terms) {
    const minus = term.trim().startsWith('-')
    const n = parseNumber(term.replace(/^[\s+-]+/, ''))
    if (n === null) return null
    const minor = Math.round(Number((n * 10 ** decimals(currency)).toPrecision(15)))
    if (!Number.isSafeInteger(minor)) return null
    total += minus ? -minor : minor
  }
  return total
}

/**
 * Splits a whole amount in proportion to weights, so that the parts always add up
 * exactly. Leftover cents go to the largest remainders, earliest first.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!(sum > 0) || total < 0) return weights.map(() => 0)
  const exact = weights.map(w => total * (w / sum))
  const parts = exact.map(x => Math.floor(x + 1e-7))
  let left = total - parts.reduce((a, b) => a + b, 0)
  const order = exact.map((x, i) => ({ i, r: Math.round((x - parts[i]) * 1e6) })).filter(o => weights[o.i] > 0).sort((a, b) => b.r - a.r || a.i - b.i)
  for (let k = 0; left > 0; k++, left--) parts[order[k % order.length].i]++
  for (let k = order.length - 1; left < 0; k = (k - 1 + order.length) % order.length) if (parts[order[k].i] > 0) { parts[order[k].i]--; left++ }
  return parts
}
