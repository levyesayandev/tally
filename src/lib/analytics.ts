import { CATEGORIES, category, type Category } from './categories'
import { localDate } from './dates'
import { groupBy } from './groupBy'
import { convert, type Rates } from './rates'
import type { Expense, Id } from './types'

// ───────── periods ─────────

export type PeriodId = 'month' | 'last' | '3m' | '6m' | 'year' | 'lastyear' | 'all' | 'custom'
export const PERIODS: { id: PeriodId; label: string }[] = [
  { id: 'month', label: 'This month' }, { id: 'last', label: 'Last month' }, { id: '3m', label: 'Last 3 months' }, { id: '6m', label: 'Last 6 months' },
  { id: 'year', label: 'This year' }, { id: 'lastyear', label: 'Last year' }, { id: 'all', label: 'All time' }, { id: 'custom', label: 'Custom dates' },
]
/** Days as YYYY-MM-DD, both ends included. */
export interface Range { from: string; to: string }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const addDays = (day: string, n: number) => { const d = localDate(day); d.setDate(d.getDate() + n); return iso(d) }
/** Moves by whole months and stays inside the target month: 31 March − 1 = 28 February. */
export function addMonths(day: string, n: number) {
  const d = localDate(day), date = d.getDate()
  d.setDate(1); d.setMonth(d.getMonth() + n)
  d.setDate(Math.min(date, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  return iso(d)
}
const monthStart = (day: string) => day.slice(0, 8) + '01'
const monthEnd = (day: string) => addDays(addMonths(monthStart(day), 1), -1)
export const daysIn = (r: Range) => Math.round((localDate(r.to).getTime() - localDate(r.from).getTime()) / 864e5) + 1

/**
 * The chosen period and the one it is compared with. A period still in progress is
 * compared with the same stretch of the one before, so the 5th isn't measured against a full month.
 */
export function resolvePeriod(id: PeriodId, today: string, custom: Range, days: string[]): { range: Range; previous: Range | null; versus: string } {
  const first = monthStart(today), end = monthEnd(today)
  const back = (n: number) => ({ range: { from: addMonths(first, 1 - n), to: end }, previous: { from: addMonths(first, 1 - 2 * n), to: addMonths(today, -n) } })
  switch (id) {
    case 'month': return { ...back(1), versus: 'the same days last month' }
    case '3m': return { ...back(3), versus: 'the 3 months before' }
    case '6m': return { ...back(6), versus: 'the 6 months before' }
    case 'last': { const from = addMonths(first, -1); return { range: { from, to: addDays(first, -1) }, previous: { from: addMonths(from, -1), to: addDays(from, -1) }, versus: 'the month before' } }
    case 'year': { const y = today.slice(0, 4); return { range: { from: `${y}-01-01`, to: `${y}-12-31` }, previous: { from: `${+y - 1}-01-01`, to: addMonths(today, -12) }, versus: 'the same time last year' } }
    case 'lastyear': { const y = +today.slice(0, 4) - 1; return { range: { from: `${y}-01-01`, to: `${y}-12-31` }, previous: { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }, versus: 'the year before' } }
    case 'custom': {
      const range = custom.from <= custom.to ? custom : { from: custom.to, to: custom.from }, n = daysIn(range)
      return { range, previous: { from: addDays(range.from, -n), to: addDays(range.from, -1) }, versus: n === 1 ? 'the day before' : `the ${n} days before` }
    }
    default: {
      const sorted = [...days, today].sort()
      return { range: { from: monthStart(sorted[0]), to: monthEnd(sorted.at(-1)!) }, previous: null, versus: '' }
    }
  }
}

// ───────── what is counted ─────────

/** What the user has unchecked. Everything else counts, including expenses added later. */
export interface LeftOut { categories: string[]; expenses: Id[] }
export const NOTHING: LeftOut = { categories: [], expenses: [] }

const known = (e: Expense) => category(e.category).id
export const isCounted = (e: Expense, out: LeftOut) => !out.categories.includes(known(e)) && !out.expenses.includes(e.id)

/** `all` is every expense in scope, not only this period, so a choice means the same in any period. */
export function toggleExpense(e: Expense, out: LeftOut, all: Expense[]): LeftOut {
  const cat = known(e)
  if (out.categories.includes(cat)) {
    // Checking one expense in an unchecked category brings back only that one.
    const others = all.filter(x => known(x) === cat && x.id !== e.id).map(x => x.id)
    return { categories: out.categories.filter(c => c !== cat), expenses: [...new Set([...out.expenses, ...others])].filter(id => id !== e.id) }
  }
  return { ...out, expenses: out.expenses.includes(e.id) ? out.expenses.filter(id => id !== e.id) : [...out.expenses, e.id] }
}

export function setCategory(cat: string, on: boolean, out: LeftOut, all: Expense[]): LeftOut {
  const ids = new Set(all.filter(e => known(e) === cat).map(e => e.id))
  return { categories: on ? out.categories.filter(c => c !== cat) : [...new Set([...out.categories, cat])], expenses: out.expenses.filter(id => !ids.has(id)) }
}
export const onlyCategory = (cat: string | null): LeftOut => ({ categories: CATEGORIES.map(c => c.id).filter(c => c !== cat), expenses: [] })

// ───────── amounts ─────────

/** My share, everyone's spending, or what I paid up front. */
export type Measure = 'share' | 'total' | 'paid'
export interface Entry { e: Expense; value: number; counted: boolean }

/** Without `rates` only expenses in `currency` count; with them, the others are converted into it. */
export function toEntries(expenses: Expense[], me: Id, measure: Measure, currency: string, rates: Rates | null, out: LeftOut): Entry[] {
  const list: Entry[] = []
  for (const e of expenses) {
    if (e.is_payment) continue
    const mine = e.parties.find(p => p.person === me)
    const raw = measure === 'total' ? e.amount : measure === 'paid' ? mine?.paid ?? 0 : mine?.owed ?? 0
    const value = raw && (e.currency === currency ? raw : rates && convert(raw, e.currency, currency, rates))
    if (value) list.push({ e, value, counted: isCounted(e, out) })
  }
  return list
}
export const within = (r: Range) => (x: { e: Expense }) => x.e.date >= r.from && x.e.date <= r.to
export const sum = (list: Entry[]) => list.reduce((s, x) => s + x.value, 0)
export const change = (now: number, before: number) => before > 0 ? Math.round((now - before) / before * 100) : null

/**
 * Whether two periods can be compared fairly. Not when the history starts well into the earlier one,
 * and not when single expenses are unchecked, because they have no counterpart in the other period.
 */
export function comparable(all: Entry[], range: Range, previous: Range | null, out: LeftOut): previous is Range {
  if (!previous || !all.length) return false
  const first = all.reduce((d, x) => x.e.date < d ? x.e.date : d, '9999')
  return first <= addDays(previous.from, Math.floor(daysIn(previous) / 6)) && !all.some(x => out.expenses.includes(x.e.id) && (within(range)(x) || within(previous)(x)))
}

export interface CategoryRow { c: Category; entries: Entry[]; total: number; counted: number; state: 'on' | 'off' | 'some'; before: number }
export function byCategory(entries: Entry[], previous: Entry[]): CategoryRow[] {
  const before = groupBy(previous.filter(x => x.counted), x => category(x.e.category))
  return [...groupBy(entries, x => category(x.e.category))].map(([c, list]) => {
    const on = list.filter(x => x.counted)
    return { c, entries: [...list].sort((a, b) => b.value - a.value), total: sum(list), counted: sum(on), before: sum(before.get(c) ?? []),
      state: on.length === list.length ? 'on' as const : on.length ? 'some' as const : 'off' as const }
  }).sort((a, b) => b.total - a.total || a.c.label.localeCompare(b.c.label))
}

export interface Bucket { from: string; to: string; label: string; long: string; total: number; parts: Record<string, number> }
export type Step = 'day' | 'week' | 'month' | 'year'
export function stepFor(r: Range): Step { const n = daysIn(r); return n <= 31 ? 'day' : n <= 100 ? 'week' : n <= 1100 ? 'month' : 'year' }

/** Spending over time, each bar split by section (food, home, transport…). */
export function timeline(entries: Entry[], range: Range): Bucket[] {
  const step = stepFor(range), out: Bucket[] = []
  const text = (day: string, o: Intl.DateTimeFormatOptions) => localDate(day).toLocaleDateString('en-GB', o)
  for (let from = range.from; from <= range.to;) {
    let to = step === 'day' ? from : step === 'week' ? addDays(from, 6) : step === 'month' ? monthEnd(from) : `${from.slice(0, 4)}-12-31`
    if (to > range.to) to = range.to
    const label = step === 'day' ? String(+from.slice(8)) : step === 'week' ? text(from, { day: 'numeric', month: 'short' }) : step === 'month' ? text(from, { month: 'short' }) : from.slice(0, 4)
    const long = step === 'day' ? text(from, { weekday: 'short', day: 'numeric', month: 'long' }) : step === 'week' ? `${text(from, { day: 'numeric', month: 'short' })} to ${text(to, { day: 'numeric', month: 'short' })}` : step === 'month' ? text(from, { month: 'long', year: 'numeric' }) : label
    out.push({ from, to, label, long, total: 0, parts: {} })
    from = addDays(to, 1)
  }
  for (const x of entries) {
    if (!x.counted) continue
    const b = out.find(b => x.e.date >= b.from && x.e.date <= b.to)
    if (b) { const s = category(x.e.category).section; b.total += x.value; b.parts[s] = (b.parts[s] ?? 0) + x.value }
  }
  return out
}

/** Round axis marks: 0, 50, 100 rather than 0, 47, 94. Works in minor units. */
export function axis(max: number, marks = 3): number[] {
  if (max <= 0) return [0]
  const rough = max / marks, base = 10 ** Math.floor(Math.log10(rough)), step = Math.max(1, [1, 2, 2.5, 5, 10].find(k => k * base >= rough)! * base)
  const out = [0]
  while (out.at(-1)! < max) out.push(out.at(-1)! + step)
  return out
}

export interface PersonRow { person: Id; paid: number; owed: number }
/** Who paid and whose share it was, over the counted expenses. */
export function byPerson(entries: Entry[], currency: string, rates: Rates | null): PersonRow[] {
  const rows = new Map<Id, PersonRow>()
  for (const { e, counted } of entries) if (counted) for (const p of e.parties) {
    const row = rows.get(p.person) ?? { person: p.person, paid: 0, owed: 0 }
    row.paid += convert(p.paid, e.currency, currency, rates) ?? 0; row.owed += convert(p.owed, e.currency, currency, rates) ?? 0
    rows.set(p.person, row)
  }
  return [...rows.values()].sort((a, b) => b.paid - a.paid || b.owed - a.owed)
}
