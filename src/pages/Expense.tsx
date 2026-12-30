import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Banknote, Pencil, Trash2 } from 'lucide-react'
import { category } from '../lib/categories'
import { ago, shortDate } from '../lib/dates'
import { format } from '../lib/money'
import type { Change } from '../lib/types'
import { useApp } from '../store'
import { Avatar, CategoryTile, Empty, Page, useFeedback } from '../ui/ui'

function changeText(c: Change) {
  if (c.field === 'amount') return `amount from ${format(Number(c.from), c.from_currency!)} to ${format(Number(c.to), c.to_currency!)}`
  if (c.field === 'date') return `date from ${shortDate(String(c.from))} to ${shortDate(String(c.to))}`
  if (c.field === 'category') return `category from ${category(String(c.from)).label} to ${category(String(c.to)).label}`
  if (c.field === 'description') return `description from “${c.from}” to “${c.to}”`
  return c.field
}

export function ExpensePage() {
  const { id } = useParams(), { state, person, name, group, call } = useApp(), { attempt, confirm } = useFeedback(), navigate = useNavigate()
  const [body, setBody] = useState(''), [busy, setBusy] = useState(false)
  const e = state.expenses.find(x => x.id === id)
  if (!e) return <Page title="Expense" back={true}><Empty title="This expense isn’t available"><p>It may be in a group you’re no longer part of.</p></Empty></Page>
  const cat = category(e.category), g = group(e.group_id)
  const from = e.parties.find(p => p.paid > 0)?.person, to = e.parties.find(p => p.owed > 0)?.person
  const history = state.activity.filter(a => a.expense_id === e.id && a.kind !== 'comment_added' && a.kind !== 'expense_added')
  const thread = [...state.comments.filter(c => c.expense_id === e.id).map(c => ({ at: c.created_at, c })), ...history.map(a => ({ at: a.created_at, a }))].sort((x, y) => x.at.localeCompare(y.at))
  const remove = async () => {
    const undo = () => attempt(() => call('restore_expense', { p_expense: e.id }), 'Restored')
    if (await attempt(() => call('delete_expense', { p_expense: e.id }), e.is_payment ? 'Payment deleted' : `Deleted “${e.description.length > 24 ? e.description.slice(0, 23) + '…' : e.description}”`, undo)) navigate(e.group_id ? `/groups/${e.group_id}` : '/groups', { replace: true })
  }
  return <Page title="" back={true} actions={!e.deleted_at && <><button className="icon-btn" aria-label="Delete" onClick={remove}><Trash2 /></button><Link className="btn" to={`/expenses/${e.id}/edit`}><Pencil size={17} /> Edit</Link></>}>
    {e.deleted_at && <div className="notice row"><span className="grow">This was deleted {ago(e.deleted_at)} by {name(e.updated_by) === 'You' ? 'you' : name(e.updated_by)}.</span><button className="btn" onClick={() => attempt(() => call('restore_expense', { p_expense: e.id }), 'Restored')}>Restore</button></div>}
    <section className="expense-head">{e.is_payment ? <span className="tile" style={{ width: 60, height: 60 }}><Banknote size={28} aria-hidden /></span> : <CategoryTile r={cat} size={60} />}<div className="grow">
      <h1>{e.is_payment ? `${name(from)} paid ${name(to) === 'You' ? 'you' : name(to)}` : e.description}</h1><p className="total">{format(e.amount, e.currency)}</p>
      <p className="muted small">{shortDate(e.date)}{!e.is_payment && ` · ${cat.label}`}{g && <> · <Link to={`/groups/${g.id}`}>{g.name}</Link></>}</p>
      {e.original_amount && <p className="muted small">Converted from {format(e.original_amount, e.original_currency!)}</p>}
      <p className="muted small">Added by {name(e.created_by) === 'You' ? 'you' : name(e.created_by)} {ago(e.created_at)}</p></div></section>
    {!e.is_payment && <ul className="list">{[...e.parties].sort((a, b) => b.paid - a.paid || b.owed - a.owed).map(p => <li key={p.person} className="item static"><Avatar person={person(p.person)} />
      <span className="grow">{name(p.person)}<small className="muted">{[p.paid ? `paid ${format(p.paid, e.currency)}` : '', p.owed ? `share is ${format(p.owed, e.currency)}` : ''].filter(Boolean).join(', ') || 'nothing to pay'}</small></span>
      {p.paid !== p.owed && <b className={p.paid > p.owed ? 'pos' : 'neg'}>{p.paid > p.owed ? '+' : '−'}{format(Math.abs(p.paid - p.owed), e.currency)}</b>}</li>)}</ul>}
    {e.split?.items && <section><h2>Items</h2><ul className="plain">{e.split.items.map((i, k) => <li key={k} className="row"><span className="grow">{i.name || 'Item'} <small className="muted">{i.people.map(name).join(', ')}</small></span>{i.amount}</li>)}</ul></section>}
    {e.notes && <section><h2>Notes</h2><p className="notes">{e.notes}</p></section>}
    <section><h2>Comments and changes</h2>
      <ul className="thread">{thread.map((t, i) => 'c' in t && t.c ? <li key={t.c.id}><Avatar person={person(t.c.person_id)} size={30} /><div className="bubble"><small className="muted">{name(t.c.person_id)}, {ago(t.at)}</small><p>{t.c.body}</p>
          {t.c.person_id === state.me && <button className="link small" onClick={async () => { if (await confirm({ title: 'Delete this comment?', action: 'Delete', danger: true })) attempt(() => call('delete_comment', { p_comment: t.c.id })) }}>Delete</button>}</div></li>
        : 'a' in t && t.a ? <li key={i} className="change muted small">{name(t.a.actor_id)} {t.a.kind === 'expense_deleted' ? 'deleted this' : t.a.kind === 'expense_restored' ? 'restored this' : t.a.data.changes?.length ? `changed the ${t.a.data.changes.map(changeText).join(', ')}` : 'saved this again'}, {ago(t.at)}</li> : null)}</ul>
      <form className="row" onSubmit={async ev => { ev.preventDefault(); if (!body.trim()) return; setBusy(true); if (await attempt(() => call('add_comment', { p_expense: e.id, p_body: body }))) setBody(''); setBusy(false) }}>
        <input aria-label="Add a comment" placeholder="Add a comment" maxLength={2000} value={body} onChange={ev => setBody(ev.target.value)} /><button className="btn" disabled={busy || !body.trim()}>Send</button></form></section>
  </Page>
}
