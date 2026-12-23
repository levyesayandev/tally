import { get, set } from 'idb-keyval'
import { allocate, decimals } from './money'
import type { Expense } from './types'

/** Units of each currency per 1 US dollar. */
export interface Rates { at: number; rates: Record<string, number> }

let memory: Rates | undefined
export async function loadRates(): Promise<Rates | null> {
  memory ??= await get<Rates>('rates').catch(() => undefined)
  if (memory && Date.now() - memory.at < 12 * 3600e3) return memory
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD').then(r => r.json())
    if (r.result !== 'success') throw new Error('No rates')
    memory = { at: r.time_last_update_unix * 1000, rates: r.rates }
    // The feed updates daily. Remember when we fetched it, not only when it was published.
    memory.at = Date.now()
    await set('rates', memory).catch(() => {})
  } catch { /* offline: older rates are better than none */ }
  return memory ?? null
}

export function convert(amount: number, from: string, to: string, r: Rates | null): number | null {
  if (from === to) return amount
  const a = r?.rates[from], b = r?.rates[to]
  if (!a || !b) return null
  return Math.round(amount / 10 ** decimals(from) / a * b * 10 ** decimals(to))
}

/** An expense in another currency. Shares are scaled so that they still add up exactly. */
export function convertExpense(e: Expense, to: string, r: Rates) {
  const amount = Math.max(1, convert(e.amount, e.currency, to, r) ?? NaN)
  if (!Number.isSafeInteger(amount)) return null
  const paid = allocate(amount, e.parties.map(p => p.paid))
  const owed = allocate(amount, e.parties.map(p => p.owed))
  return {
    id: e.id, from_amount: e.amount, from_currency: e.currency, amount,
    parties: e.parties.map((p, i) => ({ person: p.person, paid: paid[i], owed: owed[i] })),
  }
}
