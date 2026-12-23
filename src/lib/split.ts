import { allocate, format, parseMoney, parseNumber } from './money'
import type { Id, SplitInput, SplitType } from './types'

export type SplitResult = { owed: Record<Id, number>; error?: undefined; note?: string } | { owed?: undefined; error: string; note?: undefined }

/** Works out how much each person owes. `people` are the ones in the split form. */
export function computeSplit(type: SplitType, total: number, currency: string, people: Id[], input: SplitInput): SplitResult {
  const values = input.values ?? {}
  const money = (t: string | undefined) => (t?.trim() ? parseMoney(t, currency) : 0)
  const zip = (parts: number[]): SplitResult => ({ owed: Object.fromEntries(people.map((p, i) => [p, parts[i]]).filter(([, v]) => v)) })
  if (type === 'equal' || type === 'adjust') people = people.filter(p => !input.out?.includes(p))
  if (!people.length) return { error: 'Choose at least one person.' }

  if (type === 'equal') return zip(allocate(total, people.map(() => 1)))

  if (type === 'exact') {
    const parts = people.map(p => money(values[p]))
    if (parts.some(x => x === null || x < 0)) return { error: 'One of the amounts is not valid.' }
    const left = total - (parts as number[]).reduce((a, b) => a + b, 0)
    if (left) return { error: `${format(Math.abs(left), currency)} ${left > 0 ? 'left to assign' : 'over the total'}` }
    return zip(parts as number[])
  }

  if (type === 'percent' || type === 'shares') {
    const parts = people.map(p => values[p]?.trim() ? parseNumber(values[p]) : 0)
    if (parts.some(x => x === null || x < 0)) return { error: 'One of the numbers is not valid.' }
    const sum = (parts as number[]).reduce((a, b) => a + b, 0)
    if (type === 'percent') {
      const left = Math.round((100 - sum) * 100) / 100
      if (left) return { error: `${Math.abs(left)}% ${left > 0 ? 'left to assign' : 'over 100%'}` }
    } else if (!sum) return { error: 'Enter at least one share.' }
    return zip(allocate(total, parts as number[]))
  }

  if (type === 'adjust') {
    const parts = people.map(p => money(values[p]))
    if (parts.some(x => x === null)) return { error: 'One of the amounts is not valid.' }
    const rest = total - (parts as number[]).reduce((a, b) => a + b, 0)
    if (rest < 0) return { error: `Adjustments are ${format(-rest, currency)} over the total` }
    const owed = allocate(rest, people.map(() => 1)).map((x, i) => x + (parts[i] as number))
    if (owed.some(x => x < 0)) return { error: 'An adjustment takes someone below zero.' }
    return zip(owed)
  }

  // Itemised: each item is shared by the people on it. Whatever the items don't cover
  // (tax, tip, or a discount) is spread in proportion to what each person had.
  const sums = Object.fromEntries(people.map(p => [p, 0])) as Record<Id, number>
  let itemTotal = 0
  for (const item of input.items ?? []) {
    if (!item.name.trim() && !item.amount.trim()) continue
    const amount = parseMoney(item.amount, currency)
    if (amount === null || amount <= 0) return { error: `Enter a price for ${item.name.trim() || 'each item'}.` }
    const who = item.people.filter(p => people.includes(p))
    if (!who.length) return { error: `Choose who had ${item.name.trim() || 'each item'}.` }
    allocate(amount, who.map(() => 1)).forEach((x, i) => { sums[who[i]] += x })
    itemTotal += amount
  }
  if (!itemTotal) return { error: 'Add at least one item.' }
  const extra = total - itemTotal
  const result = zip(allocate(total, people.map(p => sums[p])))
  if (extra && result.owed) {
    result.note = extra > 0
      ? `${format(extra, currency)} tax, tip and other costs shared in proportion`
      : `${format(-extra, currency)} discount shared in proportion`
  }
  return result
}
