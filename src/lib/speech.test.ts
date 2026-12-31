import { describe, expect, it } from 'vitest'
import { parseMoney } from './money'
import { toUnderstood } from './speech'
import { computeSplit } from './split'

const people = ['me', 'ben', 'cara', 'dan']
const base = { description: 'Dinner', amount: 60, currency: 'EUR', date: null, paid: [{ person: 1, amount: null }], split: 'equal', shares: [], items: [], unclear: [] }
const read = (x: object) => toUnderstood({ ...base, ...x }, people, 'USD', '2026-12-31')!
/** What each person owes once the form has done its part. */
const owed = (x: object) => { const u = read(x), currency = u.currency ?? 'USD'; return computeSplit(u.type, parseMoney(u.amount ?? '', currency) ?? 0, currency, people, u) }
const share = (person: number, value: number | null = null) => ({ person, value })

describe('what the AI understood', () => {
  it('uses the amount said for each name', () => {
    expect(read({ split: 'amounts', shares: [share(2, 25), share(3, 15.5), share(1, 19.5)] })).toMatchObject({ type: 'exact', amount: '60.00', currency: 'EUR', payer: 'me', values: { ben: '25.00', cara: '15.50', me: '19.50' } })
    expect(owed({ split: 'amounts', shares: [share(2, 25), share(3, 15.5), share(1, 19.5)] }).owed).toEqual({ ben: 2500, cara: 1550, me: 1950 })
  })
  it('gives the rest to those who take it, to the cent', () => {
    expect(owed({ split: 'amounts', shares: [share(2, 25), share(3, 15), share(1)] }).owed).toEqual({ ben: 2500, cara: 1500, me: 2000 })
    expect(owed({ amount: 50, split: 'amounts', shares: [share(2, 30), share(1), share(3), share(4)] }).owed).toEqual({ ben: 3000, me: 667, cara: 667, dan: 666 })
  })
  it('adds the parts up when no total was said', () => expect(read({ amount: null, split: 'amounts', shares: [share(2, 20), share(3, 15)] }).amount).toBe('35.00'))
  it('keeps the amount of a plain debt', () => expect(owed({ amount: null, shares: [share(2, 20)] }).owed).toEqual({ ben: 2000 }))
  it('does not hide parts that don’t add up', () => {
    expect(owed({ split: 'amounts', shares: [share(2, 20), share(3, 15)] }).error).toMatch(/25\.00 left to assign/)
    expect(owed({ split: 'amounts', shares: [share(2, 70), share(1)] }).error).toMatch(/10\.00 over the total/)
  })
  it('splits between only the people named', () => {
    expect(owed({ shares: [share(2), share(3)] }).owed).toEqual({ ben: 3000, cara: 3000 })
    expect(owed({}).owed).toEqual({ me: 1500, ben: 1500, cara: 1500, dan: 1500 })
  })
  it('reads percentages, shares and differences', () => {
    expect(owed({ split: 'percent', shares: [share(2, 50), share(1), share(3), share(4)] }).owed).toMatchObject({ ben: 3000 })
    expect(read({ split: 'percent', shares: [share(2, 50), share(1), share(3), share(4)] }).values).toEqual({ me: '16.67', ben: '50', cara: '16.67', dan: '16.66' })
    expect(owed({ split: 'shares', shares: [share(1), share(2, 2)] }).owed).toEqual({ me: 2000, ben: 4000 })
    expect(owed({ split: 'adjust', shares: [share(1), share(2, 10)] }).owed).toEqual({ me: 2500, ben: 3500 })
  })
  it('reads items with prices', () => {
    const items = [{ name: 'Pizza', price: 12, people: [2] }, { name: 'Wine', price: 18, people: [1, 2] }]
    expect(owed({ amount: null, split: 'items', items }).owed).toEqual({ me: 900, ben: 2100 })
    expect(owed({ amount: 33, split: 'items', items }).owed).toEqual({ me: 990, ben: 2310 })
  })
  it('reads several payers', () => {
    expect(read({ paid: [{ person: 1, amount: 40 }, { person: 2, amount: null }] })).toMatchObject({ payer: 'many', paid: { me: '40.00', ben: '20.00' } })
    expect(read({ paid: [] }).payer).toBeNull()
  })
  it('works in currencies without cents', () => expect(read({ currency: 'JPY', amount: 1000, split: 'amounts', shares: [share(2, 300), share(1)] }).values).toEqual({ ben: '300', me: '700' }))
  it('survives nonsense', () => {
    expect(toUnderstood(null, people, 'USD', '2026-12-31')).toBeNull()
    expect(toUnderstood({}, people, 'USD', '2026-12-31')).toMatchObject({ type: 'equal', amount: null, payer: null, out: [] })
    expect(read({ amount: -5, currency: 'XXQ', date: '1999-01-01', split: 'magic', shares: [null, share(99, 5), share(0, 5)], items: 'x', paid: [{ person: 42 }], unclear: [7, ' Zed '] })).toMatchObject({ amount: null, currency: null, date: null, type: 'equal', values: {}, out: [], payer: null, unclear: ['Zed'] })
    expect(read({ split: 'amounts', shares: [share(2)] })).toMatchObject({ type: 'equal', out: ['me', 'cara', 'dan'] })
  })
})
