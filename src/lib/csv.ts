import { category } from './categories'
import { toInput } from './money'
import type { Expense, Id } from './types'

/** Quotes a cell. Text that a spreadsheet would run as a formula gets a leading apostrophe. */
const cell = (v: string, text = false) => {
  if (text && /^[=+\-@\t\r]/.test(v)) v = `'${v}`
  return /[",\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v
}

/** One row per expense, with each person's balance change in their own column. */
export function toCsv(expenses: Expense[], people: Id[], name: (id: Id) => string, group: (id: Id | null) => string): string {
  const rows = [['Date', 'Description', 'Category', 'Group', 'Cost', 'Currency', ...people.map(p => cell(name(p), true)), 'Notes']]
  for (const e of [...expenses].sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([
      e.date, cell(e.description, true), cell(e.is_payment ? 'Payment' : category(e.category).label), cell(group(e.group_id), true),
      toInput(e.amount, e.currency), e.currency,
      ...people.map(p => { const x = e.parties.find(y => y.person === p); return x ? toInput(x.paid - x.owed, e.currency) : '' }),
      cell(e.notes, true),
    ])
  }
  return rows.map(r => r.join(',')).join('\r\n')
}

export function download(name: string, content: string, type = 'text/csv') {
  // The byte order mark makes Excel read names in any alphabet correctly.
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([type === 'text/csv' ? '\ufeff' + content : content], { type: `${type};charset=utf-8` })), download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
