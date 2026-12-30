import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Plus, Search } from 'lucide-react'
import { friendBreakdown, totalBalance } from '../lib/balances'
import { format } from '../lib/money'
import { appUrl, inviteUrl } from '../lib/supabase'
import type { Id } from '../lib/types'
import { useApp } from '../store'
import { Avatar, Balance, BalanceHero, Empty, Field, Page, useFeedback, useShare } from '../ui/ui'
import { ExpenseList } from '../ui/ExpenseList'
import { settleLink } from './Groups'

export function FriendsPage() {
  const { friends, ledger, me } = useApp()
  const [filter, setFilter] = useState('all')
  const rows = friends.map(f => ({ f, b: totalBalance(ledger, me.id, f.id) }))
    .filter(({ b }) => filter === 'all' || Object.values(b).some(v => filter === 'owes' ? v > 0 : v < 0))
  return <Page title="Friends" actions={<><Link className="icon-btn" to="/search" aria-label="Search expenses"><Search /></Link><Link className="btn" to="/friends/new"><Plus size={18} /> Add friend</Link></>}>
    <BalanceHero amounts={totalBalance(ledger, me.id)} />
    {friends.length > 3 && <div className="segments" role="group" aria-label="Show">{[['all', 'Everyone'], ['owes', 'Owe you'], ['owed', 'You owe']].map(([v, l]) => <button key={v} aria-pressed={filter === v} onClick={() => setFilter(v)}>{l}</button>)}</div>}
    {!friends.length && <Empty title="Add the people you share costs with"><p>They don’t need an account. You can invite them later and their history will be there.</p><Link className="btn primary" to="/friends/new">Add a friend</Link></Empty>}
    {friends.length > 0 && !rows.length && <p className="muted pad">Nobody here right now.</p>}
    <ul className="list">{rows.map(({ f, b }) => <li key={f.id}><Link className="item" to={`/friends/${f.id}`}><Avatar person={f} size={44} />
      <span className="grow"><b className="clip">{f.name}</b>{!f.registered && <small className="muted">Hasn’t joined yet</small>}</span><Balance amounts={b} /></Link></li>)}</ul>
  </Page>
}

export function NewFriendPage() {
  const { call } = useApp(), { attempt } = useFeedback(), navigate = useNavigate()
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true)
    let id = ''
    if (await attempt(async () => { id = await call<Id>('add_friend', { p_name: name, p_email: email || null }) })) navigate(`/friends/${id}`, { replace: true })
    else setBusy(false)
  }
  return <Page title="Add a friend" back={true}><form onSubmit={submit} className="stack form">
    <Field label="Name" id="fname"><input id="fname" autoFocus required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></Field>
    <Field label="Email (optional)" id="femail" hint="If they already use this app with that address, you’ll be connected right away."><input id="femail" type="email" maxLength={200} value={email} onChange={e => setEmail(e.target.value)} /></Field>
    <button className="btn primary wide" disabled={busy || !name.trim()}>Add friend</button>
    <p className="muted small">No email is sent. On the next screen you can share a personal invite link.</p>
  </form></Page>
}

export function FriendPage() {
  const { id = '' } = useParams(), { person, ledger, state, group, call, me } = useApp(), { attempt, confirm } = useFeedback(), share = useShare(), navigate = useNavigate()
  const f = person(id)
  const [editing, setEditing] = useState(false), [name, setName] = useState(f?.name ?? ''), [email, setEmail] = useState(f?.email ?? '')
  if (!f || f.id === me.id) return <Page title="Friend" back="/friends"><Empty title="This person isn’t in your list" /></Page>
  const total = totalBalance(ledger, me.id, f.id), parts = friendBreakdown(ledger, me.id, f.id)
  const shared = state.groups.filter(g => g.members.includes(f.id))
  const expenses = ledger.expenses.filter(e => e.parties.some(p => p.person === f.id) && e.parties.some(p => p.person === me.id))
  const asDebt = (p: typeof parts[number]) => ({ from: p.amount > 0 ? f.id : me.id, to: p.amount > 0 ? me.id : f.id, amount: Math.abs(p.amount), currency: p.currency })
  const owed = Object.entries(total).filter(([, v]) => v > 0)

  const settleAll = async () => {
    const text = Object.entries(total).map(([c, v]) => format(Math.abs(v), c)).join(' + ')
    if (!await confirm({ title: `Settle everything with ${f.name}?`, body: `This records ${parts.length} payments, one for each group and currency${text ? `, for a net ${text}` : ''}. Do this after the money has changed hands.`, action: 'Record payments' })) return
    await attempt(async () => {
      for (const p of parts) {
        const d = asDebt(p)
        await call('save_expense', { p: { id: crypto.randomUUID(), group_id: p.group, description: 'Payment', amount: d.amount, currency: d.currency, date: new Date().toLocaleDateString('sv'), is_payment: true, split_type: 'exact',
          parties: [{ person: d.from, paid: d.amount, owed: 0 }, { person: d.to, paid: 0, owed: d.amount }] } })
      }
    }, 'All settled')
  }
  return <Page title={<><Avatar person={f} /><span className="clip">{f.name}</span></>} back="/friends">
    <BalanceHero amounts={total} up={`${f.name} owes you`} down={`You owe ${f.name}`}>
      {(parts.length > 1 || parts[0]?.group) && <ul className="breakdown">{parts.map((p, i) => <li key={i}><span className="grow">{p.group ? group(p.group)?.name : 'Outside groups'}: {p.amount > 0 ? 'owes you' : 'you owe'} <b className={p.amount > 0 ? 'pos' : 'neg'}>{format(Math.abs(p.amount), p.currency)}</b></span>
        {parts.length > 1 && <Link className="link" to={settleLink(asDebt(p), p.group)}>Settle</Link>}</li>)}</ul>}
      <div className="row wrap">
        {parts.length > 1 ? <button className="btn light" onClick={settleAll}>Settle all</button>
          : <Link className="btn light" to={parts[0] ? settleLink(asDebt(parts[0]), parts[0].group) : `/settle?from=${me.id}&to=${f.id}`}>Settle up</Link>}
        <Link className="btn glass" to={`/expenses/new?friend=${f.id}`}>Add expense</Link>
        {owed.length > 0 && <button className="btn glass" onClick={() => share(`Hi ${f.name}! You owe me ${owed.map(([c, v]) => format(v, c)).join(' + ')}.`, appUrl())}>Remind</button>}
      </div>
    </BalanceHero>
    {!f.registered && f.invite_token && <section className="card stack"><h2>{f.name} hasn’t joined yet</h2>
      <p>Share this personal link. When they sign up with it, all the expenses under this name become theirs.</p>
      <input readOnly aria-label="Invite link" value={inviteUrl(f.invite_token)} onFocus={e => e.target.select()} />
      <div className="row wrap"><button className="btn primary" onClick={() => share('Let’s split our expenses on Tally:', inviteUrl(f.invite_token!))}>Share invite</button><button className="btn" onClick={() => setEditing(!editing)}>Edit details</button></div>
      {editing && <form className="stack" onSubmit={async e => { e.preventDefault(); if (await attempt(() => call('update_friend', { p_person: f.id, p_name: name, p_email: email || null }), 'Saved')) setEditing(false) }}>
        <Field label="Name" id="ename"><input id="ename" required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="Email" id="eemail"><input id="eemail" type="email" maxLength={200} value={email ?? ''} onChange={e => setEmail(e.target.value)} /></Field>
        <button className="btn">Save</button></form>}
    </section>}
    {expenses.length ? <ExpenseList expenses={expenses} showGroup /> : <Empty title="Nothing shared yet"><p>Expenses you both take part in will show up here.</p></Empty>}
    {!shared.length && state.friends.includes(f.id) && <button className="btn wide" disabled={parts.length > 0} title={parts.length ? 'Settle up first' : undefined} onClick={async () => {
      if (await confirm({ title: `Remove ${f.name}?`, body: 'They’ll disappear from your friends list. Shared expenses stay in your history.', action: 'Remove', danger: true }) && await attempt(() => call('remove_friend', { p_person: f.id }))) navigate('/friends', { replace: true })
    }}>Remove from friends{parts.length > 0 && ' (settle up first)'}</button>}
  </Page>
}
