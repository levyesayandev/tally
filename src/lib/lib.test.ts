import { describe, expect, it } from 'vitest'
import { allocate, format, parseMoney, toInput } from './money'
import { computeSplit } from './split'
import { balanceFor, buildLedger, friendBreakdown, groupDebts, netByCurrency, pairwise, simplify, totalBalance } from './balances'
import { convert, convertExpense } from './rates'
import { toCsv } from './csv'
import { guessCategory } from './categories'
import { addMonths, axis, byCategory, byPerson, change, comparable, daysIn, isCounted, NOTHING, onlyCategory, resolvePeriod, setCategory, stepFor, sum as total, timeline, toEntries, toggleExpense, within } from './analytics'
import type { Expense, Party, State } from './types'

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
let n = 0
const exp = (parties: [string, number, number][], over: Partial<Expense> = {}): Expense => ({
  id: `e${++n}`, group_id: null, description: 'x', amount: sum(parties.map(p => p[1])), currency: 'USD', category: 'general',
  date: '2026-01-01', notes: '', is_payment: false, split_type: 'equal', split: null, original_amount: null, original_currency: null,
  created_by: null, updated_by: null, created_at: '', updated_at: '', deleted_at: null,
  parties: parties.map(([person, paid, owed]): Party => ({ person, paid, owed })), ...over,
})
// Small seeded generator, so a failure can be repeated.
const random = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648

describe('money', () => {
  it('parses what people type', () => {
    const cases: [string, number | null][] = [['10', 1000], ['10.5', 1050], ['10,50', 1050], ['1,234.56', 123456], ['1.234,56', 123456],
      ['1 200', 120000], ['1,200', 120000], ['1,234,567', 123456700], ['0.29', 29], ['1.005', 101], ['12.50 + 4 - 1', 1550], ['10+', 1000], ['', null], ['abc', null], ['1.2.3', null], ['5-7', -200]]
    for (const [text, want] of cases) expect([text, parseMoney(text, 'USD')]).toEqual([text, want])
  })
  it('knows currencies without cents, or with three decimals', () => {
    expect(parseMoney('1500', 'JPY')).toBe(1500)
    expect(parseMoney('1.234', 'KWD')).toBe(1234)
    expect(format(1500, 'JPY')).toBe('¥1,500')
    expect(toInput(1234, 'KWD')).toBe('1.234')
    expect(toInput(1050, 'USD')).toBe('10.50')
  })
  it('always allocates every cent', () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333])
    expect(allocate(100, [0, 1, 0])).toEqual([0, 100, 0])
    expect(allocate(5, [0, 0])).toEqual([0, 0])
    const r = random(1)
    for (let i = 0; i < 3000; i++) {
      const total = Math.floor(r() * 10 ** (1 + Math.floor(r() * 12)))
      const weights = Array.from({ length: 1 + Math.floor(r() * 9) }, () => r() < .2 ? 0 : r() * 100)
      if (!sum(weights)) continue
      const parts = allocate(total, weights)
      expect(sum(parts)).toBe(total)
      parts.forEach((p, k) => { expect(p).toBeGreaterThanOrEqual(0); if (!weights[k]) expect(p).toBe(0) })
    }
  })
})

describe('splits', () => {
  const abc = ['a', 'b', 'c']
  it('equal, with someone left out', () => {
    expect(computeSplit('equal', 1000, 'USD', abc, {}).owed).toEqual({ a: 334, b: 333, c: 333 })
    expect(computeSplit('equal', 1000, 'USD', abc, { out: ['b'] }).owed).toEqual({ a: 500, c: 500 })
    expect(computeSplit('equal', 1000, 'USD', ['a'], { out: ['a'] }).error).toBeTruthy()
  })
  it('exact amounts must match the total', () => {
    expect(computeSplit('exact', 1000, 'USD', abc, { values: { a: '4', b: '6' } }).owed).toEqual({ a: 400, b: 600 })
    expect(computeSplit('exact', 1000, 'USD', abc, { values: { a: '4' } }).error).toBe('$6.00 left to assign')
    expect(computeSplit('exact', 1000, 'USD', abc, { values: { a: '14' } }).error).toBe('$4.00 over the total')
  })
  it('percentages must reach 100, including thirds', () => {
    expect(computeSplit('percent', 999, 'USD', abc, { values: { a: '50', b: '25', c: '25' } }).owed).toEqual({ a: 499, b: 250, c: 250 })
    expect(computeSplit('percent', 1000, 'USD', abc, { values: { a: '33.33', b: '33.33', c: '33.34' } }).owed).toEqual({ a: 333, b: 333, c: 334 })
    expect(computeSplit('percent', 1000, 'USD', abc, { values: { a: '50' } }).error).toBe('50% left to assign')
  })
  it('shares', () => {
    expect(computeSplit('shares', 900, 'USD', abc, { values: { a: '2', b: '1' } }).owed).toEqual({ a: 600, b: 300 })
  })
  it('adjustments come on top of an equal split', () => {
    expect(computeSplit('adjust', 1000, 'USD', ['a', 'b'], { values: { a: '2' } }).owed).toEqual({ a: 600, b: 400 })
    expect(computeSplit('adjust', 1000, 'USD', abc, { values: { a: '2' }, out: ['c'] }).owed).toEqual({ a: 600, b: 400 })
    expect(computeSplit('adjust', 1000, 'USD', ['a', 'b'], { values: { a: '20' } }).error).toBeTruthy()
  })
  it('items, with tax and tip shared in proportion', () => {
    const items = [{ name: 'Pizza', amount: '20', people: ['a', 'b'] }, { name: 'Wine', amount: '10', people: ['a'] }]
    const r = computeSplit('items', 3600, 'USD', abc, { items })
    expect(r.owed).toEqual({ a: 2400, b: 1200 })
    expect(r.error ?? r.note).toContain('$6.00')
    expect(computeSplit('items', 3000, 'USD', abc, { items: [{ name: 'Tea', amount: '5', people: [] }] }).error).toContain('Tea')
  })
})

describe('balances', () => {
  it('simplifies a chain of debts', () => {
    // b owes a 10 and c owes b 10, so c can pay a directly.
    const list = [exp([['a', 1000, 0], ['b', 0, 1000]]), exp([['b', 1000, 0], ['c', 0, 1000]])]
    expect(groupDebts(true, list)).toEqual([{ from: 'c', to: 'a', amount: 1000, currency: 'USD' }])
    expect(pairwise(list)).toHaveLength(2)
  })
  it('nets debts both ways between two people, and keeps currencies apart', () => {
    const list = [exp([['a', 1000, 500], ['b', 0, 500]]), exp([['b', 400, 200], ['a', 0, 200]]), exp([['b', 600, 300], ['a', 0, 300]], { currency: 'EUR' })]
    expect(balanceFor('a', pairwise(list))).toEqual({ USD: 300, EUR: -300 })
  })
  it('a payment settles the debt', () => {
    const list = [exp([['a', 1000, 500], ['b', 0, 500]]), exp([['b', 500, 0], ['a', 0, 500]], { is_payment: true })]
    expect(pairwise(list)).toEqual([]); expect(groupDebts(true, list)).toEqual([])
  })
  it('never invents or loses money, for random groups', () => {
    const r = random(7), people = ['a', 'b', 'c', 'd', 'e']
    for (let i = 0; i < 300; i++) {
      const list = Array.from({ length: 12 }, () => {
        const total = 1 + Math.floor(r() * 100000)
        const paid = allocate(total, people.map(() => r() < .6 ? 0 : r()).map((x, k) => x || (k === 0 ? .1 : 0)))
        const owed = allocate(total, people.map(() => r() + .01))
        return exp(people.map((p, k) => [p, paid[k], owed[k]]), { currency: r() < .5 ? 'USD' : 'EUR' })
      })
      const net = netByCurrency(list)
      for (const debts of [groupDebts(true, list), groupDebts(false, list)]) for (const p of people) {
        const b = balanceFor(p, debts)
        for (const c of ['USD', 'EUR']) expect(b[c] ?? 0).toBe(net[c]?.[p] ?? 0)
      }
      for (const [c, v] of Object.entries(net)) expect(simplify(v, c).length).toBeLessThan(people.length)
    }
  })
  it('adds up group and direct balances for a friend, and ignores deleted expenses', () => {
    const state: State = {
      me: 'a', version: 1, friends: ['b'], people: [], comments: [], activity: [],
      groups: [{ id: 'g', name: 'G', type: 'trip', currency: 'USD', simplify: true, notes: '', invite_token: '', created_at: '', members: ['a', 'b'] }],
      expenses: [exp([['a', 1000, 500], ['b', 0, 500]], { group_id: 'g' }), exp([['b', 200, 0], ['a', 0, 200]]), exp([['a', 9900, 0], ['b', 0, 9900]], { deleted_at: 'x' })],
    }
    const l = buildLedger(state)
    expect(totalBalance(l, 'a', 'b')).toEqual({ USD: 300 })
    expect(friendBreakdown(l, 'a', 'b')).toEqual([{ group: null, currency: 'USD', amount: -200 }, { group: 'g', currency: 'USD', amount: 500 }])
  })
})

describe('currency conversion', () => {
  const rates = { at: 0, rates: { USD: 1, JPY: 150, EUR: .9 } }
  it('handles different decimals', () => {
    expect(convert(1000, 'USD', 'JPY', rates)).toBe(1500)
    expect(convert(1500, 'JPY', 'USD', rates)).toBe(1000)
    expect(convert(1, 'USD', 'XXX', rates)).toBeNull()
  })
  it('converted shares still add up', () => {
    const c = convertExpense(exp([['a', 1000, 334], ['b', 0, 333], ['c', 0, 333]]), 'EUR', rates)!
    expect(c.amount).toBe(900); expect(sum(c.parties.map(p => p.owed))).toBe(900); expect(sum(c.parties.map(p => p.paid))).toBe(900)
  })
})

describe('export and categories', () => {
  it('writes a CSV that opens safely in a spreadsheet', () => {
    const csv = toCsv([exp([['a', 1050, 525], ['b', 0, 525]], { description: '=HYPERLINK("x"), lunch' })], ['a', 'b'], id => id.toUpperCase(), () => 'Trip')
    expect(csv.split('\r\n')).toEqual(['Date,Description,Category,Group,Cost,Currency,A,B,Notes', `2026-01-01,"'=HYPERLINK(""x""), lunch",General,Trip,10.50,USD,5.25,-5.25,`])
  })
  it('guesses categories', () => {
    expect(['Taxi home', 'weekly Groceries', 'Something'].map(guessCategory)).toEqual(['taxi', 'groceries', 'general'])
  })
})

describe('analytics', () => {
  const rates = { at: 0, rates: { USD: 1, EUR: .5 } }, custom = { from: '2026-03-10', to: '2026-03-01' }
  const food = exp([['a', 1000, 400], ['b', 0, 600]], { id: 'food', category: 'dining', date: '2026-03-02' })
  const food2 = exp([['b', 500, 250], ['a', 0, 250]], { id: 'food2', category: 'dining', date: '2026-03-20' })
  const rent = exp([['a', 9000, 4500], ['b', 0, 4500]], { id: 'rent', category: 'rent', date: '2026-02-01' })
  const euro = exp([['a', 300, 100], ['b', 0, 200]], { id: 'euro', category: 'taxi', date: '2026-03-03', currency: 'EUR' })
  const pay = exp([['b', 700, 0], ['a', 0, 700]], { id: 'pay', is_payment: true, date: '2026-03-04' })
  const all = [food, food2, rent, euro, pay]
  const get = (out = NOTHING, measure: 'share' | 'total' | 'paid' = 'share', r: typeof rates | null = null) => toEntries(all, 'a', measure, 'USD', r, out)
  const counted = (list: ReturnType<typeof get>) => total(list.filter(x => x.counted))

  it('compares unfinished periods with the same stretch before', () => {
    const p = (id: Parameters<typeof resolvePeriod>[0], day = '2026-03-31') => resolvePeriod(id, day, custom, ['2025-11-20'])
    expect(p('month')).toMatchObject({ range: { from: '2026-03-01', to: '2026-03-31' }, previous: { from: '2026-02-01', to: '2026-02-28' } })
    expect(p('month', '2026-01-05').previous).toEqual({ from: '2025-12-01', to: '2025-12-05' })
    expect(p('last', '2026-01-05')).toMatchObject({ range: { from: '2025-12-01', to: '2025-12-31' }, previous: { from: '2025-11-01', to: '2025-11-30' } })
    expect(p('3m')).toMatchObject({ range: { from: '2026-01-01', to: '2026-03-31' }, previous: { from: '2025-10-01', to: '2025-12-31' } })
    expect(p('year').previous).toEqual({ from: '2025-01-01', to: '2025-03-31' })
    expect(p('custom')).toMatchObject({ range: { from: '2026-03-01', to: '2026-03-10' }, previous: { from: '2026-02-19', to: '2026-02-28' } })
    expect(p('all')).toMatchObject({ range: { from: '2025-11-01', to: '2026-03-31' }, previous: null })
    expect([addMonths('2026-03-31', -1), addMonths('2024-02-29', 12), daysIn({ from: '2026-03-01', to: '2026-04-01' })]).toEqual(['2026-02-28', '2025-02-28', 32])
  })
  it('counts my share, the total, or what I paid, and never payments', () => {
    expect([counted(get()), counted(get(NOTHING, 'total')), counted(get(NOTHING, 'paid'))]).toEqual([5150, 10500, 10000])
    expect(counted(get(NOTHING, 'total', rates))).toBe(11100)
  })
  it('leaves out categories and single expenses', () => {
    let out = setCategory('dining', false, NOTHING, all)
    expect(counted(get(out))).toBe(4500)
    expect(isCounted(exp([['a', 1, 1]], { category: 'dining' }), out)).toBe(false) // also ones added later
    out = toggleExpense(food, out, all) // bring back one expense from an unchecked category
    expect(out).toEqual({ categories: [], expenses: ['food2'] })
    expect(counted(get(out))).toBe(4900)
    expect(byCategory(get(out), []).map(r => [r.c.id, r.state, r.counted, r.total])).toEqual([['rent', 'on', 4500, 4500], ['dining', 'some', 400, 650]])
    expect(setCategory('dining', true, out, all)).toEqual(NOTHING)
    expect(toggleExpense(food2, out, all)).toEqual(NOTHING)
    expect(counted(get(onlyCategory('rent')))).toBe(4500); expect(counted(get(onlyCategory(null)))).toBe(0)
  })
  it('puts every counted cent in exactly one bar', () => {
    for (const range of [{ from: '2026-03-01', to: '2026-03-31' }, { from: '2026-01-01', to: '2026-03-31' }, { from: '2025-06-01', to: '2026-03-31' }, { from: '2020-01-01', to: '2026-12-31' }]) {
      const list = get(setCategory('taxi', false, NOTHING, all), 'total', rates).filter(within(range)), bars = timeline(list, range)
      expect(sum(bars.map(b => b.total))).toBe(counted(list))
      expect(sum(bars.flatMap(b => Object.values(b.parts)))).toBe(counted(list))
      expect([bars[0].from, bars.at(-1)!.to]).toEqual([range.from, range.to])
    }
    expect(['2026-03-31', '2026-05-01', '2026-12-31', '2030-01-01'].map(to => stepFor({ from: '2026-03-01', to }))).toEqual(['day', 'week', 'month', 'year'])
  })
  it('compares periods only when that is fair', () => {
    const feb = { from: '2026-02-01', to: '2026-02-28' }, mar = { from: '2026-03-01', to: '2026-03-31' }, jan = { from: '2026-01-01', to: '2026-01-31' }
    expect(comparable(get(), mar, feb, NOTHING)).toBe(true)
    expect(comparable(get(), feb, jan, NOTHING)).toBe(false) // nothing was recorded that early
    expect(comparable(get(), mar, null, NOTHING)).toBe(false)
    expect(comparable(get(), mar, feb, setCategory('dining', false, NOTHING, all))).toBe(true)
    expect(comparable(get(), mar, feb, toggleExpense(food, NOTHING, all))).toBe(false)
  })
  it('shows who paid, percent changes, and round axis marks', () => {
    expect(byPerson(get(onlyCategory('dining'), 'total'), 'USD', null)).toEqual([{ person: 'a', paid: 1000, owed: 650 }, { person: 'b', paid: 500, owed: 850 }])
    expect([change(150, 100), change(50, 100), change(5, 0)]).toEqual([50, -50, null])
    expect([axis(9400), axis(0), axis(2)]).toEqual([[0, 5000, 10000], [0], [0, 1, 2]])
  })
})
