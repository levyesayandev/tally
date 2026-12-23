import { useMemo, useState } from 'react'
import { category } from '../lib/categories'
import { groupBy } from '../lib/groupBy'
import { localDate, today } from '../lib/dates'
import { format } from '../lib/money'
import type { Expense } from '../lib/types'
import { useApp } from '../store'

const PERIODS = [['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['all', 'All time']] as const
const shiftMonth = (month: string, by: number) => { const d = localDate(`${month}-01`); d.setMonth(d.getMonth() + by); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const monthName = (m: string, style: 'short' | 'long' = 'short') => localDate(`${m}-01`).toLocaleDateString('en-GB', style === 'short' ? { month: 'short' } : { month: 'long', year: 'numeric' })

/** Totals and charts. In a group it can show everyone's spending or only my share. */
export function Insights({ expenses, inGroup }: { expenses: Expense[]; inGroup?: boolean }) {
  const { state: { me } } = useApp()
  const currencies = useMemo(() => {
    const n = new Map<string, number>()
    for (const e of expenses) n.set(e.currency, (n.get(e.currency) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1]).map(x => x[0])
  }, [expenses])
  const [chosen, setCurrency] = useState('')
  const [period, setPeriod] = useState<typeof PERIODS[number][0]>('all')
  const [everyone, setEveryone] = useState(Boolean(inGroup))
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<string | null>(null)
  if (!expenses.length) return <p className="muted pad">Totals and charts appear here after the first expense.</p>

  const currency = currencies.includes(chosen) ? chosen : currencies[0]
  const now = today().slice(0, 7)
  const inPeriod = (e: Expense) => period === 'all' || (period === 'month' ? e.date.startsWith(now) : period === 'last' ? e.date.startsWith(shiftMonth(now, -1)) : e.date.startsWith(now.slice(0, 4)))
  const own = expenses.filter(e => e.currency === currency)
  const my = (e: Expense) => e.parties.find(p => p.person === me)
  const value = (e: Expense) => everyone ? e.amount : my(e)?.owed ?? 0
  const spend = own.filter(e => !e.is_payment), selected = spend.filter(inPeriod), payments = own.filter(e => e.is_payment && inPeriod(e))
  const total = (list: Expense[], f: (e: Expense) => number) => list.reduce((s, e) => s + f(e), 0)

  const byCategory = [...groupBy(selected, e => category(e.category))].map(([c, l]) => ({ c, v: total(l, value) })).filter(x => x.v > 0).sort((a, b) => b.v - a.v)
  const sum = byCategory.reduce((s, x) => s + x.v, 0), top = byCategory[0]?.v ?? 1
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(now, i - 11)).map(m => ({ m, v: total(spend.filter(e => e.date.startsWith(m)), value) }))
  const peak = Math.max(...months.map(x => x.v)), shown = months.find(x => x.m === hover)
  const money = (v: number) => format(v, currency)

  return <div className="insights">
    <div className="filters">
      <select aria-label="Period" value={period} onChange={e => setPeriod(e.target.value as typeof period)}>{PERIODS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>
      {currencies.length > 1 && <select aria-label="Currency" value={currency} onChange={e => setCurrency(e.target.value)}>{currencies.map(c => <option key={c}>{c}</option>)}</select>}
      {inGroup && <div className="segments" role="group" aria-label="Whose spending">
        <button aria-pressed={everyone} onClick={() => setEveryone(true)}>Whole group</button>
        <button aria-pressed={!everyone} onClick={() => setEveryone(false)}>My share</button>
      </div>}
    </div>
    <dl className="stats">
      {inGroup && <div><dt>Group spending</dt><dd>{money(total(selected, e => e.amount))}</dd></div>}
      <div><dt>Your share</dt><dd>{money(total(selected, e => my(e)?.owed ?? 0))}</dd></div>
      <div><dt>You paid for</dt><dd>{money(total(selected, e => my(e)?.paid ?? 0))}</dd></div>
      <div><dt>Payments you made</dt><dd>{money(total(payments, e => my(e)?.paid ?? 0))}</dd></div>
      <div><dt>Payments to you</dt><dd>{money(total(payments, e => my(e)?.owed ?? 0))}</dd></div>
    </dl>

    <section className="card">
      <h2>By category</h2>
      {!byCategory.length && <p className="muted">Nothing spent in this period.</p>}
      <ul className="bars">{byCategory.map(({ c, v }) => <li key={c.id}>
        <span className="bar-label"><c.icon size={16} aria-hidden /> {c.label}</span>
        <span className="bar-value">{money(v)} <small className="muted">{Math.round(v / sum * 100)}%</small></span>
        <span className="bar-track"><span style={{ width: `${Math.max(1, v / top * 100)}%` }} /></span>
      </li>)}</ul>
    </section>

    <section className="card">
      <div className="row"><h2 className="grow">By month</h2><button className="link" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button></div>
      {table ? <table><thead><tr><th>Month</th><th>{everyone ? 'Group spending' : 'Your share'}</th></tr></thead>
        <tbody>{[...months].reverse().map(({ m, v }) => <tr key={m}><td>{monthName(m, 'long')}</td><td>{money(v)}</td></tr>)}</tbody></table>
      : <>
        <p className="chart-read" aria-live="polite">{shown ? <>{monthName(shown.m, 'long')}: <b>{money(shown.v)}</b></> : <span className="muted">Last 12 months. Point at or tap a month for its total.</span>}</p>
        <div className="columns" onPointerLeave={() => setHover(null)}>{months.map(({ m, v }) => <button key={m} aria-label={`${monthName(m, 'long')}: ${money(v)}`}
          className={hover === m ? 'on' : ''} onPointerEnter={() => setHover(m)} onFocus={() => setHover(m)} onBlur={() => setHover(null)} onClick={() => setHover(m)}>
          <span className="col-area"><span style={{ height: v ? `max(3px, ${v / peak * 100}%)` : 0 }} /></span><small>{monthName(m)}</small>
        </button>)}</div>
      </>}
    </section>
  </div>
}
