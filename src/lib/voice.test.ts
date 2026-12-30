import { describe, expect, it } from 'vitest'
import { parseSpoken, type Known, type Spoken } from './voice'

// 31 December 2026 is a Thursday.
const known: Known = {
  me: 'me', currency: 'USD', today: '2026-12-31', groups: [{ id: 'flat', name: 'Flat 12' }, { id: 'home', name: 'Home' }, { id: 'lisbon', name: 'Lisbon with everyone' }],
  people: [{ id: 'me', name: 'Levy' }, { id: 'ben', name: 'Ben' }, { id: 'cara', name: 'Cara Montgomery' }, { id: 'dan', name: 'Dan' }, { id: 'a1', name: 'Anna Smith' }, { id: 'a2', name: 'Anna Jones' }],
}
const cases: [string, Partial<Spoken>][] = [
  ['Dinner 45 dollars with Ben, I paid', { description: 'Dinner', amount: '45.00', currency: 'USD', people: ['ben'], payer: 'me' }],
  ['dinner forty five dollars with Ben I paid', { description: 'Dinner', amount: '45.00', people: ['ben'], payer: 'me' }],
  ['Ben paid 30 euros for taxi', { description: 'Taxi', amount: '30.00', currency: 'EUR', people: [], payer: 'ben' }],
  ['I paid $1,250.50 for the hotel yesterday with Ben Cara and Dan', { description: 'Hotel', amount: '1250.50', currency: 'USD', people: ['ben', 'cara', 'dan'], payer: 'me', date: '2026-12-30' }],
  ['Groceries 12 thousand drams split with Kara', { description: 'Groceries', amount: '12000.00', currency: 'AMD', people: ['cara'], payer: null }],
  ['Pizza 24.80 paid by Dan', { description: 'Pizza', amount: '24.80', currency: null, payer: 'dan' }],
  ['Electricity in Flat 12 83 dollars and 41 cents', { description: 'Electricity', amount: '83.41', group: 'flat' }],
  ['internet for the flat twelve 40', { description: 'Internet', amount: '40.00', group: 'flat' }],
  ['Taxi home 18', { description: 'Taxi home', amount: '18.00', group: null }],
  ['Sofa for home 300 dollars', { description: 'Sofa', amount: '300.00', group: 'home' }],
  ['Seafood in Lisbon with everyone 142 euros', { description: 'Seafood', amount: '142.00', currency: 'EUR', group: 'lisbon', people: [] }],
  ['Ben owes me 20 bucks for tickets', { description: 'Tickets', amount: '20.00', payer: 'me', full: 'ben' }],
  ['I owe Dan 15 for lunch last Monday', { description: 'Lunch', amount: '15.00', payer: 'dan', full: 'me', date: '2026-12-28' }],
  ['3 pizzas 45 with Ben', { description: '3 pizzas', amount: '45.00', people: ['ben'] }],
  ['Dinner with Anna 50', { amount: '50.00', people: [], unclear: ['Anna'] }],
  ['Dinner with Anna Smith 50', { description: 'Dinner', people: ['a1'], unclear: [] }],
  ['Dinner with Greg 50', { description: 'Dinner with Greg', amount: '50.00', people: [], unclear: ['Greg'] }],
  ['Birthday present for Dan 50 pounds split between me and Ben', { description: 'Birthday present for Dan', amount: '50.00', currency: 'GBP', people: ['ben'] }],
  ['Sushi 60 split equally with Ben on December 24th', { description: 'Sushi', amount: '60.00', people: ['ben'], date: '2026-12-24' }],
  ['Breakfast at 9 am 14 euros', { description: 'Breakfast', amount: '14.00', currency: 'EUR' }],
  ['Dinner 45 with Ben at Nonna', { description: 'Dinner at Nonna', amount: '45.00', people: ['ben'] }],
  ['add an expense of 12 for coffee', { description: 'Coffee', amount: '12.00' }],
  ['Fuel 2k yen', { description: 'Fuel', amount: '2000', currency: 'JPY' }],
  ['a hundred and twenty euros for concert tickets, Cara paid', { description: 'Concert tickets', amount: '120.00', currency: 'EUR', payer: 'cara' }],
  ['groceries', { description: 'Groceries', amount: null }],
  ['Rent 900 on 5 January', { description: 'Rent', amount: '900.00', date: '2026-01-05' }],
  ['', { description: '', amount: null, people: [] }],
]
describe('spoken expenses', () => {
  for (const [text, want] of cases) it(text || '(nothing said)', () => expect(parseSpoken(text, known)).toMatchObject(want))
  it('takes dollars as the home currency when that is a dollar', () => expect(parseSpoken('Lunch 20 dollars', { ...known, currency: 'CAD' }).currency).toBe('CAD'))
  it('works with nobody known, and with odd names', () => {
    expect(parseSpoken('Lunch 20 with Ben', { ...known, people: [], groups: [] })).toMatchObject({ amount: '20.00', people: [], unclear: ['Ben'] })
    expect(parseSpoken('Lunch 20 with Արամ and J.P. (Work)', { ...known, people: [{ id: 'ar', name: 'Արամ' }, { id: 'jp', name: 'J.P. (Work)' }] })).toMatchObject({ description: 'Lunch', people: ['ar', 'jp'] })
  })
})
