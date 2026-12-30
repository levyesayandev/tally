import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Banknote } from 'lucide-react'
import { category } from '../lib/categories'
import { groupBy } from '../lib/groupBy'
import { localDate, monthLabel } from '../lib/dates'
import { format } from '../lib/money'
import type { Expense } from '../lib/types'
import { useApp } from '../store'
import { CategoryTile } from './ui'

function payers(e: Expense, name: (id: string) => string) {
  const list = e.parties.filter(p => p.paid > 0)
  return list.length === 1 ? name(list[0].person) : `${list.length} people`
}

export function ExpenseRow({ e, showGroup }: { e: Expense; showGroup?: boolean }) {
  const { state, name, short, group } = useApp()
  const mine = e.parties.find(p => p.person === state.me), net = (mine?.paid ?? 0) - (mine?.owed ?? 0)
  const g = showGroup && e.group_id ? group(e.group_id)?.name : null, day = localDate(e.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  const receiver = e.is_payment ? name(e.parties.find(p => p.owed > 0)?.person) : ''
  return <li><Link to={`/expenses/${e.id}`} className={e.is_payment ? 'item payment' : 'item'}>
    {e.is_payment ? <span className="tile" aria-hidden><Banknote size={20} /></span> : <CategoryTile r={category(e.category)} size={42} />}
    <span className="grow">
      <b className="clip">{e.is_payment ? `${payers(e, name)} paid ${receiver === 'You' ? 'you' : receiver}` : e.description}</b>
      <small className="muted clip"><time dateTime={e.date}>{day}</time>{!e.is_payment && ` · ${payers(e, short)} paid ${format(e.amount, e.currency)}`}{g && ` · ${g}`}</small>
    </span>
    {e.is_payment ? <b className="amount">{format(e.amount, e.currency)}</b>
      : !mine ? <small className="muted amount">not involved</small>
      : !net ? <small className="muted amount">no balance</small>
      : <span className={`amount ${net > 0 ? 'pos' : 'neg'}`}><small>{net > 0 ? 'you lent' : 'you borrowed'}</small><b>{format(Math.abs(net), e.currency)}</b></span>}
  </Link></li>
}

/** Expenses under month headings. Long lists open in steps. */
export function ExpenseList({ expenses, showGroup }: { expenses: Expense[]; showGroup?: boolean }) {
  const [limit, setLimit] = useState(100)
  const months = groupBy(expenses.slice(0, limit), e => e.date.slice(0, 7))
  return <>
    {[...months].map(([m, list]) => <section key={m}>
      <h3 className="month">{monthLabel(m)}</h3>
      <ul className="list">{list.map(e => <ExpenseRow key={e.id} e={e} showGroup={showGroup} />)}</ul>
    </section>)}
    {expenses.length > limit && <button className="btn wide" onClick={() => setLimit(limit + 200)}>Show older expenses</button>}
  </>
}
