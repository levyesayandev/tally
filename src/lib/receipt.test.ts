import { describe, expect, it } from 'vitest'
import { portions, receiptSum, separate, toReceipt } from './receipt'
import { computeSplit } from './split'

const today = '2026-12-31'
const answer = (over: object = {}) => ({ is_receipt: true, merchant: ' Trattoria  Nonna ', date: '2026-12-19', currency: 'EUR', items: [{ name: 'Pizza', quantity: 1, price: 11.5 }, { name: 'Beer', quantity: 3, price: 10 }], extras: [{ name: 'Service', amount: 2.15 }], total: 23.65, ...over })

describe('receipts', () => {
  it('become an itemised split', () => {
    expect(toReceipt(answer(), 'USD', today)).toEqual({ description: 'Trattoria Nonna', date: '2026-12-19', currency: 'EUR', total: 2365, extras: [{ name: 'Service', amount: 215 }],
      items: [{ name: 'Pizza', amount: '11.50', people: [] }, { name: '3 × Beer', amount: '10.00', people: [] }] })
  })
  it('fees are shared in the same proportion as the items', () => {
    const r = toReceipt(answer({ items: [{ name: 'A', quantity: 1, price: 30 }, { name: 'B', quantity: 1, price: 10 }], extras: [{ name: 'Tax', amount: 4 }, { name: 'Tip', amount: 4 }], total: 48 }), 'USD', today)!
    const items = [{ ...r.items[0], people: ['a'] }, { ...r.items[1], people: ['b'] }]
    expect(computeSplit('items', r.total, 'EUR', ['a', 'b'], { items }).owed).toEqual({ a: 3600, b: 1200 })
  })
  it('do not trust odd values', () => {
    const r = toReceipt(answer({ currency: 'xx', date: '2062-12-19', merchant: null, total: null, items: [{ name: '', quantity: 'x', price: 5 }, { name: 'Free', quantity: 1, price: 0 }, { name: 'Coupon', quantity: 1, price: -1 }, { name: 'Bad', price: 'NaN' }, null], extras: 'none' }), 'USD', today)
    expect(r).toEqual({ description: '', date: null, currency: 'USD', total: 400, items: [{ name: 'Item', amount: '5.00', people: [] }], extras: [{ name: 'Coupon', amount: -100 }] })
    for (const bad of [null, 'text', {}, answer({ items: [] }), [1]]) expect(toReceipt(bad, 'USD', today)).toBeNull()
  })
  it('keep whole amounts in currencies without cents', () => expect(toReceipt(answer({ currency: 'JPY', items: [{ name: 'Ramen', quantity: 1, price: 1200 }], extras: [], total: 1200 }), 'USD', today)).toMatchObject({ total: 1200, items: [{ amount: '1200' }] }))
  it('notice when the numbers do not add up', () => { const r = toReceipt(answer({ total: 25 }), 'USD', today)!; expect(r.total - receiptSum(r.items, r.extras, 'EUR')).toBe(135) })
  it('separate portions without losing a cent', () => {
    const beer = { name: '3 × Beer', amount: '10.00', people: ['a'] }
    expect(separate(beer, 'EUR').map(x => [x.name, x.amount])).toEqual([['Beer', '3.34'], ['Beer', '3.33'], ['Beer', '3.33']])
    expect([portions(beer), portions({ ...beer, name: 'Beer' }), portions({ ...beer, name: '99 × Nails' })]).toEqual([3, 1, 1])
  })
  it('does not repeat a quantity that is printed in the name', () => {
    const names = toReceipt({ items: [{ name: '2x Schnitzel', quantity: 2, price: 37.8 }, { name: '1 x Cola', quantity: 1, price: 3 }, { name: '7up', quantity: 2, price: 5 }, { name: '2XL shirt', quantity: 2, price: 9 }], extras: [], total: 54.8 }, 'EUR', '2026-12-31')!.items.map(x => x.name)
    expect(names).toEqual(['2 × Schnitzel', 'Cola', '2 × 7up', '2 × 2XL shirt'])
  })
})
