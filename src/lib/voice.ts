// Turns a spoken or typed sentence such as "Dinner 45 dollars with Ben, I paid" into the
// fields of an expense. Runs on the device. The form always shows the result for checking.
import { decimals, parseNumber } from './money'
import type { Id } from './types'

export interface Known { me: Id; people: { id: Id; name: string }[]; groups: { id: Id; name: string }[]; currency: string; today: string }
export interface Spoken {
  description: string; amount: string | null; currency: string | null; date: string | null; group: Id | null
  /** People named as sharing it, without me. */
  people: Id[]
  payer: Id | null
  /** The one who owes all of it, for "Ben owes me 20". */
  full: Id | null
  /** Names that fit nobody, or more than one person. */
  unclear: string[]
}

const CUT = ' ¦ '
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
// No lookbehind: older iPhones can't even load a file that contains one.
const phrase = (source: string) => new RegExp(`(^|[^\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, 'iu')

// ───────── numbers in words ─────────

const SMALL = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const NUMBER_WORD = `(?:${[...SMALL, ...TENS, 'fourty', 'hundred', 'thousand'].join('|')})`

function wordsValue(words: string[]): number | null {
  let total = 0, part = 0, last = ''
  for (const w of words) {
    if (w === 'and' || w === 'a') continue
    const small = SMALL.indexOf(w), ten = TENS.indexOf(w === 'fourty' ? 'forty' : w)
    if (small >= 0) { if (last === 'small' || (last === 'ten' && (small > 9 || !small))) return null; part += small; last = 'small' }
    else if (ten >= 0) { if (last === 'small' || last === 'ten') return null; part += (ten + 2) * 10; last = 'ten' }
    else if (w === 'hundred') { if (part > 99) return null; part = (part || 1) * 100; last = w }
    else { total += (part || 1) * 1000; part = 0; last = w }
  }
  return total + part
}
const digits = (text: string) => text.replace(new RegExp(`(^|[^\\p{L}\\p{N}])((?:a\\s+)?${NUMBER_WORD}(?:(?:\\s+|-)(?:and\\s+)?${NUMBER_WORD})*)(?![\\p{L}\\p{N}])`, 'giu'), (all, before: string, run: string, at: number, whole: string) => {
  if (/^(?:hundred|thousand)/i.test(run) && /\d\s*$/.test(whole.slice(0, at))) return all // "12 thousand" is read with the money
  const value = wordsValue(run.toLowerCase().split(/[\s-]+/))
  return value === null ? all : `${before}${value}`
})

// ───────── money ─────────

const either = (home: string, options: string, otherwise: string) => options.split(' ').includes(home) ? home : otherwise
const UNITS: [string, (home: string) => string][] = [
  ['dollars?|bucks?', h => either(h, 'USD CAD AUD NZD SGD HKD TWD JMD', 'USD')], ['euros?', () => 'EUR'], ['pounds?|quid', h => either(h, 'GBP EGP LBP', 'GBP')],
  ['drams?|֏', () => 'AMD'], ['roubles?|rubles?|₽', h => either(h, 'RUB BYN', 'RUB')], ['laris?|₾', () => 'GEL'], ['yen', () => 'JPY'], ['yuan|rmb', () => 'CNY'],
  ['francs?', () => 'CHF'], ['rupees?', h => either(h, 'INR PKR LKR NPR', 'INR')], ['liras?', () => 'TRY'], ['dirhams?', h => either(h, 'AED MAD', 'AED')],
  ['zlotys?|zloty|zł', () => 'PLN'], ['shekels?', () => 'ILS'], ['tenge', () => 'KZT'], ['baht', () => 'THB'], ['won', () => 'KRW'], ['hryvnias?', () => 'UAH'],
  ['pesos?', h => either(h, 'MXN ARS CLP COP PHP DOP UYU', 'MXN')], ['kron(?:a|or|er|e)', h => either(h, 'SEK NOK DKK ISK CZK', 'SEK')], ['forints?', () => 'HUF'], ['reais|real', () => 'BRL'],
]
const SIGNS: Record<string, string> = { '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₽': 'RUB', '֏': 'AMD', '₾': 'GEL', '₹': 'INR', '₺': 'TRY', '₩': 'KRW', '₪': 'ILS', '₸': 'KZT', '฿': 'THB', '₴': 'UAH' }
const CODES = 'USD EUR GBP AMD RUB GEL AED AUD CAD CHF CNY CZK DKK HUF INR JPY KZT NOK NZD PLN SEK THB TRY UAH'
const UNIT = `${UNITS.map(u => u[0]).join('|')}|[€£¥₹₺₩₪₸฿₴$]|${CODES.split(' ').join('|')}`
const NUMBER = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?'

function unitCurrency(unit: string, home: string): string {
  if (unit === '$') return UNITS[0][1](home)
  if (SIGNS[unit]) return SIGNS[unit]
  for (const [words, currency] of UNITS) if (new RegExp(`^(?:${words})$`, 'iu').test(unit)) return currency(home)
  return unit.toUpperCase()
}

function takeMoney(text: string, home: string): { text: string; amount: string | null; currency: string | null } {
  const re = new RegExp(`(?:([€£¥₽֏₾₹₺₩₪₸฿₴$])\\s?)?(${NUMBER})(?:\\s?(k|thousand|hundred|million)(?![\\p{L}\\p{N}]))?(?:\\s?(${UNIT})(?![\\p{L}\\p{N}]))?(?:\\s+(?:and\\s+)?(\\d{1,2})\\s+cents?(?!\\p{L}))?`, 'giu')
  let best: { at: number; length: number; score: number; value: number; currency: string | null } | null = null
  for (const m of text.matchAll(re)) {
    const before = text.slice(0, m.index), after = text.slice(m.index + m[0].length)
    if (/[\p{L}\p{N}]$/u.test(before) && !m[1] || /^[\p{L}\p{N}]/u.test(after)) continue // part of a word, such as "A4" or "2nd"
    const value = parseNumber(m[2]); if (value === null) continue
    const unit = m[1] ?? m[4]
    // "3 pizzas 45": a number that counts something loses to one that stands alone.
    const alone = !after.trim() || /^\s*(?:[¦,.;:!?]|(?:for|with|by|in|on|at|and|split|paid|between|total)(?!\p{L}))/iu.test(after)
    const score = unit ? 3 : alone ? 2 : 1
    if (best && best.score >= score) continue
    const times = { k: 1e3, thousand: 1e3, hundred: 100, million: 1e6 }[m[3]?.toLowerCase() ?? ''] ?? 1
    best = { at: m.index, length: m[0].length, score, value: value * times + Number(m[5] ?? 0) / 100, currency: unit ? unitCurrency(unit, home) : null }
  }
  if (!best || !(best.value > 0)) return { text, amount: null, currency: null }
  return { text: text.slice(0, best.at) + CUT + text.slice(best.at + best.length), amount: best.value.toFixed(decimals(best.currency ?? home)), currency: best.currency }
}

// ───────── dates ─────────

const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ')
const MONTHS = 'january february march april may june july august september october november december'.split(' ')
const iso = (d: Date) => d.toISOString().slice(0, 10)
const back = (today: string, days: number) => iso(new Date(Date.parse(today) - days * 864e5)) // both in UTC, so no clock changes

function takeDate(text: string, today: string): { text: string; date: string | null } {
  const month = `(${MONTHS.join('|')})`, day = '(\\d{1,2})(?:st|nd|rd|th)?'
  const dated = (m: string, d: string) => {
    const mm = MONTHS.indexOf(m.toLowerCase()), year = Number(today.slice(0, 4))
    for (const y of [year, year - 1]) { const x = new Date(Date.UTC(y, mm, Number(d))); if (x.getUTCMonth() === mm && iso(x) <= today) return iso(x) }
    return null
  }
  const weekday = (word: string, d: string) => {
    const gap = (new Date(today).getUTCDay() - DAYS.indexOf(d.toLowerCase()) + 7) % 7
    return back(today, gap || (word.toLowerCase() === 'last' ? 7 : 0))
  }
  const rules: [string, (m: string[]) => string | null][] = [
    ['(?:the\\s+)?day\\s+before\\s+yesterday', () => back(today, 2)], ['yesterday|last\\s+night', () => back(today, 1)], ['today|tonight|just\\s+now', () => today],
    ['(\\d{1,2})\\s+days?\\s+ago', m => back(today, Number(m[0]))], ['(?:a|1)\\s+week\\s+ago', () => back(today, 7)],
    [`(on|last|this)\\s+(${DAYS.join('|')})`, m => weekday(m[0], m[1])],
    [`(?:on\\s+)?(?:the\\s+)?${month}\\s+(?:the\\s+)?${day}`, m => dated(m[0], m[1])], [`(?:on\\s+)?(?:the\\s+)?${day}\\s+(?:of\\s+)?${month}`, m => dated(m[1], m[0])],
  ]
  for (const [source, read] of rules) {
    const m = text.match(phrase(source)); if (!m) continue
    const date = read(m.slice(2)); if (date) return { text: text.replace(m[0], m[1] + CUT), date }
  }
  return { text, date: null }
}

// ───────── names ─────────

/** Rough sound of a name, so that "Kara" finds Cara and "Jon" finds John. */
const sound = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ph/g, 'f').replace(/ck|c|q/g, 'k').replace(/y/g, 'i').replace(/z/g, 's').replace(/h/g, '').replace(/(.)\1+/g, '$1')

export function parseSpoken(raw: string, known: Known): Spoken {
  const out: Spoken = { description: '', amount: null, currency: null, date: null, group: null, people: [], payer: null, full: null, unclear: [] }
  let text = digits(raw.normalize('NFC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim())
  /** Removes a phrase and hands over what its groups caught. */
  const take = (source: string, use: (m: string[]) => void = () => {}) => {
    const m = text.match(phrase(source)); if (!m) return false
    text = text.replace(m[0], () => m[1] + CUT); use(m.slice(2)); return true
  }

  for (const g of [...known.groups].sort((a, b) => b.name.length - a.name.length)) {
    const name = esc(digits(g.name.trim())), lead = '(?:in|to|for|on)\\s+(?:the\\s+|our\\s+|my\\s+)?(?:group\\s+)?'
    // A one-word name such as "Home" is also an ordinary word, so it needs "in", "for" or "group" next to it.
    if (take(`${lead}${name}(?:\\s+group)?|(?:the\\s+)?group\\s+${name}|${name}\\s+group${/\s/.test(g.name.trim()) ? `|${name}` : ''}`)) { out.group = g.id; break }
  }

  // Everyone is known by their full name, and by their first name.
  const names = new Map<string, Set<Id>>()
  const learn = (name: string, id: Id) => { const k = name.toLowerCase(); if (k) (names.get(k) ?? names.set(k, new Set()).get(k)!).add(id) }
  for (const p of known.people) if (p.id !== known.me) { const full = p.name.normalize('NFC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim(); learn(full, p.id); learn(full.split(' ')[0], p.id) }
  text = text.replace(/\p{Lu}[\p{L}\p{M}]{2,}/gu, word => {
    if (names.has(word.toLowerCase())) return word
    const alike = [...names.keys()].filter(n => !n.includes(' ') && n.length > 2 && sound(n) === sound(word))
    return alike.length === 1 ? alike[0] : word
  })
  const NAME = [...names.keys()].sort((a, b) => b.length - a.length).map(esc).join('|') || '(?!)'
  const find = (name: string): Id | null => {
    const hit = names.get(name.toLowerCase().replace(/\s+/g, ' '))
    if (hit?.size === 1) return [...hit][0]
    if (hit && !out.unclear.includes(name)) out.unclear.push(name)
    return null
  }

  { const r = takeDate(text, known.today); text = r.text; out.date = r.date }
  take("(?:at|around)\\s+\\d{1,2}(?:[:.]\\d{2})?\\s*(?:am|pm|a\\.m\\.|p\\.m\\.|o'clock)")
  while (take('(?:and\\s+)?(?:(?:we\\s+)?(?:split|shared?|divided?)(?:\\s+it)?\\s+)?(?:equally|evenly|50[\\s/-]50|(?:in\\s+)?half(?:\\s+and\\s+half)?)|split\\s+(?:it\\s+)?in\\s+half'));

  // Who owes everything, who paid, and who shares it.
  take(`(${NAME})\\s+owes?\\s+me(?:\\s+(?:all|everything)(?:\\s+of\\s+it)?)?`, ([n]) => { out.full = find(n); out.payer = known.me }) ||
    take(`I\\s+owe\\s+(${NAME})(?:\\s+(?:all|everything)(?:\\s+of\\s+it)?)?`, ([n]) => { out.payer = find(n); if (out.payer) out.full = known.me })
  const PAID = '(?:has\\s+|have\\s+)?(?:already\\s+)?(?:paid|covered|pays|payed)(?:\\s+for\\s+(?:it|everything|all\\s+of\\s+it|everyone|everybody|us))?'
  if (!out.payer) take(`(?:it\\s+was\\s+)?(?:paid|covered)\\s+by\\s+(?:me|myself)|(?:and\\s+)?I(?:'ve)?\\s+${PAID}`, () => { out.payer = known.me }) ||
    take(`(?:it\\s+was\\s+)?(?:paid|covered)\\s+by\\s+(${NAME})`, ([n]) => { out.payer = find(n) }) || take(`(?:and\\s+)?(${NAME})\\s+${PAID}`, ([n]) => { out.payer = find(n) })

  const ANYONE = `${NAME}|me|myself|I|everyone|everybody|all\\s+of\\s+us|us`
  while (take(`(?:(?:and\\s+)?(?:split|shared?|divided?)\\s+(?:it\\s+)?)?(?:with|between|among)\\s+((?:${ANYONE})(?:(?:\\s*,\\s*|\\s*&\\s*|\\s+)(?:and\\s+)?(?:${ANYONE}))*)`, ([list]) => {
    for (const m of list.matchAll(new RegExp(`(?:${NAME})(?![\\p{L}\\p{N}])`, 'giu'))) { const id = find(m[0]); if (id && !out.people.includes(id)) out.people.push(id) }
  }));
  // A name after "with" that fits nobody stays in the description, and is pointed out.
  const stranger = text.match(/(?:^|\s)with (\p{Lu}[\p{L}\p{M}'-]+)/u); if (stranger) out.unclear.push(stranger[1])

  { const r = takeMoney(text, known.currency); text = r.text; out.amount = r.amount; out.currency = r.currency }

  // What is left describes the expense.
  const LEAD = /^(?:(?:please|add|record|log|create|new|an?|the|expense|i|i've|we|it|that|was|is|spent|cost|costs|paid|bought|had|got|for|of|on|and|to|by|split|total|about|around)(?:\s+|$))+/iu
  const TAIL = /(?:(?:^|\s+)(?:for|of|on|in|at|to|by|with|and|was|is|were|cost|costs|costing|spent|paid|the|a|total|about|around|split|it|i|we))+$/iu
  const parts = text.split('¦').map(s => s.replace(/^[\s,.;:!?-]+|[\s,.;:!?-]+$/g, '').replace(TAIL, '').trim())
  const kept: string[] = []
  for (const s of parts) { const x = (kept.length ? s.replace(/^(?:(?:and|for|it|that|was|i|we|split|paid|total|the)(?:\s+|$))+/iu, '') : s.replace(LEAD, '')).trim(); if (/[\p{L}\p{N}]/u.test(x)) kept.push(x) }
  const words = kept.join(' ').replace(/\s+/g, ' ').slice(0, 200)
  out.description = words && [...words][0].toUpperCase() + words.slice([...words][0].length)
  return out
}
