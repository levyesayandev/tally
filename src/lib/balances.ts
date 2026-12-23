import type { Expense, Group, Id, State } from './types'

/** One person owes another. Amount is always positive. */
export interface Debt { from: Id; to: Id; amount: number; currency: string }
export type Amounts = Record<string, number>

const add = (o: Record<string, number>, k: string, v: number) => {
  const n = (o[k] ?? 0) + v
  if (n) o[k] = n; else delete o[k]
}

/** Matches people who owe with people who are owed, largest first, in at most n − 1 transfers. */
export function simplify(net: Record<Id, number>, currency: string): Debt[] {
  const by = (a: [Id, number], b: [Id, number]) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)
  const plus = Object.entries(net).filter(([, v]) => v > 0) as [Id, number][]
  const minus = Object.entries(net).filter(([, v]) => v < 0).map(([p, v]) => [p, -v] as [Id, number])
  const out: Debt[] = []
  while (plus.length && minus.length) {
    plus.sort(by); minus.sort(by)
    // Settle an exact match first: it clears two people with one transfer.
    let c = plus[0], d = minus[0]
    for (const p of plus) { const m = minus.find(x => x[1] === p[1]); if (m) { c = p; d = m; break } }
    const amount = Math.min(c[1], d[1])
    out.push({ from: d[0], to: c[0], amount, currency })
    c[1] -= amount; d[1] -= amount
    if (!c[1]) plus.splice(plus.indexOf(c), 1)
    if (!d[1]) minus.splice(minus.indexOf(d), 1)
  }
  return out
}

/** Who owes whom because of a single expense. */
export function expenseDebts(e: Expense): Debt[] {
  const net: Record<Id, number> = {}
  for (const p of e.parties) add(net, p.person, p.paid - p.owed)
  return simplify(net, e.currency)
}

/** Net position per currency → person. Positive means they get money back. */
export function netByCurrency(expenses: Expense[]): Record<string, Record<Id, number>> {
  const out: Record<string, Record<Id, number>> = {}
  for (const e of expenses) for (const p of e.parties) add(out[e.currency] ??= {}, p.person, p.paid - p.owed)
  return out
}

/** Direct debts, netted for each pair of people. */
export function pairwise(expenses: Expense[]): Debt[] {
  const pairs: Record<string, number> = {}
  for (const e of expenses) for (const d of expenseDebts(e)) {
    const flip = d.from > d.to
    add(pairs, [flip ? d.to : d.from, flip ? d.from : d.to, d.currency].join('|'), flip ? -d.amount : d.amount)
  }
  return Object.entries(pairs).map(([k, v]) => {
    const [a, b, currency] = k.split('|')
    return v > 0 ? { from: a, to: b, amount: v, currency } : { from: b, to: a, amount: -v, currency }
  })
}

export function groupDebts(simplified: boolean, expenses: Expense[]): Debt[] {
  return simplified
    ? Object.entries(netByCurrency(expenses)).flatMap(([cur, net]) => simplify(net, cur))
    : pairwise(expenses)
}

export interface Ledger {
  expenses: Expense[]
  byGroup: Map<Id, Expense[]>
  /** Debts in each group, plus '' for everything outside groups. */
  debts: Map<Id, Debt[]>
}

export function buildLedger(state: State): Ledger {
  const expenses = state.expenses.filter(e => !e.deleted_at)
  const byGroup = new Map<Id, Expense[]>([['', []]])
  for (const g of state.groups) byGroup.set(g.id, [])
  for (const e of expenses) byGroup.get(e.group_id ?? '')?.push(e)
  const settings = new Map<Id, Group>(state.groups.map(g => [g.id, g]))
  const debts = new Map([...byGroup].map(([id, list]) => [id, groupDebts(settings.get(id)?.simplify ?? false, list)] as const))
  return { expenses, byGroup, debts }
}

/** Balance from one person's point of view: positive = others owe them. */
export function balanceFor(person: Id, debts: Debt[], other?: Id): Amounts {
  const out: Amounts = {}
  for (const d of debts) {
    if (d.to === person && (!other || d.from === other)) add(out, d.currency, d.amount)
    if (d.from === person && (!other || d.to === other)) add(out, d.currency, -d.amount)
  }
  return out
}

export function sumAmounts(list: Amounts[]): Amounts {
  const out: Amounts = {}
  for (const a of list) for (const [c, v] of Object.entries(a)) add(out, c, v)
  return out
}

export const totalBalance = (ledger: Ledger, person: Id, other?: Id) =>
  sumAmounts([...ledger.debts.values()].map(d => balanceFor(person, d, other)))

/** Where a balance with one friend comes from: one entry per group and currency. */
export function friendBreakdown(ledger: Ledger, person: Id, other: Id) {
  return [...ledger.debts].flatMap(([group, debts]) =>
    Object.entries(balanceFor(person, debts, other)).map(([currency, amount]) => ({ group: group || null, currency, amount })))
}
