// Turns what the AI understood from a spoken sentence into the fields of the form. The AI only
// says who and how much was mentioned. What is left over ("the rest is mine") is worked out here.
import { allocate, CURRENCIES, decimals, toInput } from './money'
import type { Id, Item, SplitType } from './types'
import type { Spoken } from './voice'

export interface Understood {
  description: string; amount: string | null; currency: string | null; date: string | null
  payer: Id | 'many' | null; paid: Record<Id, string>
  type: SplitType; values: Record<Id, string>; out: Id[]; items: Item[]
  unclear: string[]
}

const rows = (x: unknown) => (Array.isArray(x) ? x : []).filter(i => i && typeof i === 'object') as Record<string, unknown>[]
const words = (x: unknown, max: number) => typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const TYPES: Record<string, SplitType> = { equal: 'equal', amounts: 'exact', percent: 'percent', shares: 'shares', adjust: 'adjust', items: 'items' }

/** Gives those without a number an equal part of what is left. Leaves them empty when nothing is. */
function fill(total: number | null, given: Map<Id, number | null>): Map<Id, number | null> {
  const open = [...given].filter(([, v]) => v === null).map(([p]) => p), left = (total ?? 0) - [...given.values()].reduce<number>((t, v) => t + (v ?? 0), 0)
  if (!open.length || left <= 0) return given
  const parts = allocate(left, open.map(() => 1))
  return new Map([...given].map(([p, v]) => [p, v ?? parts[open.indexOf(p)]]))
}

/** Checks every field, because the AI can be wrong in any of them. `people` is in the order in which it was sent. */
export function toUnderstood(answer: unknown, people: Id[], home: string, today: string): Understood | null {
  if (!answer || typeof answer !== 'object') return null
  const a = answer as Record<string, unknown>, code = words(a.currency, 3).toUpperCase(), currency = CURRENCIES.includes(code) ? code : null, unit = currency ?? home
  const scaled = (x: unknown, digits: number) => { const n = typeof x === 'number' && Number.isFinite(x) ? Math.round(Number((x * 10 ** digits).toPrecision(15))) : null; return n !== null && Number.isSafeInteger(n) ? n : null }
  const minor = (x: unknown) => scaled(x, decimals(unit)), who = (x: unknown): Id | undefined => people[Number(x) - 1]
  const pairs = (x: unknown, key: string, read: (v: unknown) => number | null) => { const m = new Map<Id, number | null>(); for (const r of rows(x)) { const p = who(r.person); if (p) m.set(p, read(r[key])) } return m }
  const money = (m: Map<Id, number | null>) => Object.fromEntries([...m].filter(([, v]) => v !== null).map(([p, v]) => [p, toInput(v!, unit)]))

  const items: Item[] = rows(a.items).slice(0, 100).flatMap(r => {
    const price = minor(r.price), had = (Array.isArray(r.people) ? r.people : []).map(who).filter((p): p is Id => Boolean(p))
    return price && price > 0 ? [{ name: words(r.name, 80) || 'Item', amount: toInput(price, unit), people: [...new Set(had)] }] : []
  })
  let type = TYPES[words(a.split, 10)] ?? 'equal', shares = pairs(a.shares, 'value', v => type === 'percent' ? scaled(v, 2) : type === 'shares' ? scaled(v, 3) : minor(v))
  if (type === 'items' ? !items.length : type !== 'equal' && ![...shares.values()].some(v => v !== null)) type = 'equal'

  let total = minor(a.amount); if (total !== null && total <= 0) total = null
  // "Ben owes me 20" sometimes comes back with the 20 only next to Ben.
  if (total === null && type === 'equal' && shares.size && [...shares.values()].every(v => v !== null && v > 0)) type = 'exact'
  // "Ben owes 20 and Cara 15" has no total of its own.
  if (total === null && type === 'exact' && [...shares.values()].every(v => v !== null)) total = [...shares.values()].reduce<number>((t, v) => t + v!, 0) || null
  if (total === null && type === 'items') total = items.reduce((t, i) => t + minor(Number(i.amount))!, 0)

  let values: Record<Id, string> = {}
  if (type === 'exact') values = money(fill(total, shares))
  if (type === 'adjust') values = money(shares)
  if (type === 'percent') values = Object.fromEntries([...fill(10_000, shares)].filter(([, v]) => v !== null).map(([p, v]) => [p, String(v! / 100)]))
  if (type === 'shares') values = Object.fromEntries([...shares].map(([p, v]) => [p, String((v ?? 1000) / 1000)]))

  const paid = pairs(a.paid, 'amount', minor), payers = [...paid.keys()]
  const date = words(a.date, 10), valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && date.slice(0, 4) >= String(Number(today.slice(0, 4)) - 2) && date.slice(0, 4) <= String(Number(today.slice(0, 4)) + 1)
  return {
    description: words(a.description, 200), amount: total ? toInput(total, unit) : null, currency, date: valid ? date : null,
    payer: payers.length > 1 ? 'many' : payers[0] ?? null, paid: payers.length > 1 ? money(fill(total, paid)) : {},
    type, values, items, out: (type === 'equal' || type === 'adjust') && shares.size ? people.filter(p => !shares.has(p)) : [],
    unclear: [...new Set((Array.isArray(a.unclear) ? a.unclear : []).map(x => words(x, 40)).filter(Boolean))].slice(0, 5),
  }
}

/** The same from the simple reading on the device, for when the AI can't be reached. */
export function fromSimple(s: Spoken, people: Id[], me: Id): Understood {
  const sharing = s.full ? [s.full] : s.people.length ? [me, ...s.people, ...s.payer ? [s.payer] : []] : people
  return { description: s.description, amount: s.amount, currency: s.currency, date: s.date, payer: s.payer, paid: {}, type: 'equal', values: {}, items: [], out: people.filter(p => !sharing.includes(p)), unclear: s.unclear }
}
