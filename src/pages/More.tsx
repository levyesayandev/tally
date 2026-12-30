import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { category } from '../lib/categories'
import { download, toCsv } from '../lib/csv'
import { ago, dayLabel } from '../lib/dates'
import { groupBy } from '../lib/groupBy'
import { format, toInput } from '../lib/money'
import { supabase } from '../lib/supabase'
import type { Activity } from '../lib/types'
import { useApp, useAuth } from '../store'
import { Avatar, CurrencySelect, Empty, Field, Page, useFeedback } from '../ui/ui'
import { ExpenseList } from '../ui/ExpenseList'
import { Insights } from '../ui/Insights'

// ───────── activity ─────────

const SEEN = 'tally-seen'
export function useUnread() {
  const { state } = useApp()
  const seen = Number(localStorage.getItem(`${SEEN}:${state.me}`) ?? 0)
  return state.activity.filter(a => a.id > seen && a.actor_id !== state.me).length
}

function describe(a: Activity, name: (id: string | null) => string) {
  const who = name(a.actor_id), d = a.data, what = <b>{d.is_payment ? `${d.from} → ${d.to}` : d.description}</b>, where = d.group ? <> in {d.group}</> : null, g = <b>{d.group}</b>
  switch (a.kind) {
    case 'expense_added': return d.is_payment ? <>{who} recorded a payment: {what}{where}</> : <>{who} added {what}{where}</>
    case 'expense_updated': return <>{who} updated {what}{where}</>
    case 'expense_deleted': return <>{who} deleted {what}{where}</>
    case 'expense_restored': return <>{who} restored {what}{where}</>
    case 'comment_added': return <>{who} commented on {what}: “{d.body}”</>
    case 'group_created': return <>{who} created {g}</>
    case 'group_updated': return <>{who} changed the settings of {g}</>
    case 'group_deleted': return <>{who} deleted {g}</>
    case 'group_restored': return <>{who} restored {g}</>
    case 'group_converted': return <>{who} converted {g} to {d.currency}</>
    case 'member_added': return <>{who} added {d.person} to {g}</>
    case 'member_removed': return d.self ? <>{who} left {g}</> : <>{who} removed {d.person} from {g}</>
    case 'member_joined': return <>{who} joined {g}</>
    case 'friend_added': return <>{who} added a friend: {d.person}</>
    case 'friend_removed': return <>{who} removed {d.person} from friends</>
    case 'friend_joined': return <>{who} joined Tally</>
    default: return <>{who} made a change</>
  }
}

export function ActivityPage() {
  const { state, person, name, group, call } = useApp(), { attempt } = useFeedback()
  const [seen] = useState(() => Number(localStorage.getItem(`${SEEN}:${state.me}`) ?? 0))
  useEffect(() => { localStorage.setItem(`${SEEN}:${state.me}`, String(state.version)) }, [state.version, state.me])
  const expenses = useMemo(() => new Map(state.expenses.map(e => [e.id, e])), [state.expenses])
  return <Page title="Activity">
    {!state.activity.length && <Empty title="Nothing has happened yet"><p>Changes by you and your friends will show up here.</p></Empty>}
    {[...groupBy(state.activity, a => dayLabel(a.created_at))].map(([day, list]) => <section key={day}><h3 className="month">{day}</h3><ul className="list">{list.map(a => {
      const e = a.expense_id ? expenses.get(a.expense_id) : undefined, to = e ? `/expenses/${e.id}` : group(a.group_id) ? `/groups/${a.group_id}` : null
      const mine = e?.parties.find(p => p.person === state.me), net = (mine?.paid ?? 0) - (mine?.owed ?? 0)
      const inner = <><Avatar person={person(a.actor_id)} /><span className="grow"><span>{describe(a, name)}</span>
        {a.kind.startsWith('expense') && e && !e.deleted_at && !e.is_payment && net !== 0 && <small className={net > 0 ? 'pos' : 'neg'}>{net > 0 ? 'You get back' : 'You owe'} {format(Math.abs(net), e.currency)}</small>}
        <small className="muted">{ago(a.created_at)}</small></span>{a.id > seen && a.actor_id !== state.me && <span className="dot" role="img" aria-label="New" />}</>
      const deletedGroup = a.kind === 'group_deleted' && !group(a.group_id)
      return <li key={a.id} className="row">{to ? <Link className="item grow" to={to}>{inner}</Link> : <div className="item static grow">{inner}</div>}
        {a.kind === 'expense_deleted' && e?.deleted_at && <button className="btn small-btn" onClick={() => attempt(() => call('restore_expense', { p_expense: e.id }), 'Restored')}>Restore</button>}
        {deletedGroup && <button className="btn small-btn" onClick={() => attempt(() => call('restore_group', { p_group: a.group_id }), 'Group restored')}>Restore</button>}</li>
    })}</ul></section>)}
  </Page>
}

// ───────── search ─────────

export function SearchPage() {
  const { ledger, group, state, person } = useApp(), [q, setQ] = useState('')
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const index = useMemo(() => ledger.expenses.map(e => ({ e, text: [e.is_payment ? 'payment' : e.description, e.notes, e.is_payment ? '' : category(e.category).label, group(e.group_id)?.name, toInput(e.amount, e.currency), e.currency, e.date,
    ...e.parties.map(p => person(p.person)?.name), ...state.comments.filter(c => c.expense_id === e.id).map(c => c.body)].join(' ').toLowerCase() })), [ledger, group, person, state.comments])
  const hits = words.length ? index.filter(x => words.every(w => x.text.includes(w))).map(x => x.e) : ledger.expenses
  return <Page title="All expenses" back={true}><input type="search" autoFocus aria-label="Search expenses" placeholder="Description, person, group, amount" value={q} onChange={e => setQ(e.target.value)} />
    <p className="muted small" role="status">{hits.length} {words.length ? hits.length === 1 ? 'result' : 'results' : hits.length === 1 ? 'expense or payment' : 'expenses and payments'}</p><ExpenseList expenses={hits} showGroup /></Page>
}

export function InsightsPage() {
  const { ledger, state } = useApp()
  return <Page title="Insights"><Insights expenses={ledger.expenses.filter(e => e.parties.some(p => p.person === state.me))} /></Page>
}

// ───────── account ─────────

export function AccountPage() {
  const { me, state, ledger, name, group, call } = useApp(), { signOut } = useAuth(), { attempt, confirm, toast } = useFeedback()
  const [form, setForm] = useState({ name: me.name, currency: me.currency }), [password, setPassword] = useState('')
  const people = [me.id, ...new Set(ledger.expenses.flatMap(e => e.parties.map(p => p.person)).filter(p => p !== me.id))]
  return <Page title="Account" back="/groups">
    <form className="card stack form" onSubmit={e => { e.preventDefault(); attempt(() => call('update_profile', { p_name: form.name, p_currency: form.currency }), 'Saved') }}>
      <Field label="Name" id="aname"><input id="aname" required maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="Email"><p>{me.email}</p></Field>
      <Field label="Default currency" id="acur" hint="Used for new expenses outside groups and for estimated totals."><CurrencySelect id="acur" value={form.currency} onChange={currency => setForm({ ...form, currency })} /></Field>
      <button className="btn primary" disabled={!form.name.trim() || (form.name === me.name && form.currency === me.currency)}>Save changes</button>
    </form>
    <form className="card stack form" onSubmit={async e => { e.preventDefault(); if (await attempt(async () => { const { error } = await supabase.auth.updateUser({ password }); if (error) throw error }, 'Password changed')) setPassword('') }}>
      <input type="hidden" autoComplete="username" value={me.email ?? ''} readOnly />
      <Field label="New password" id="apass" hint="At least 8 characters"><input id="apass" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></Field>
      <button className="btn" disabled={password.length < 8}>Change password</button>
    </form>
    <section className="card stack"><h2>Your data</h2>
      <button className="btn" disabled={!ledger.expenses.length} onClick={() => download('tally-expenses.csv', toCsv(ledger.expenses, people, id => id === me.id ? me.name : name(id), id => group(id)?.name ?? ''))}><Download size={18} /> Export all expenses (CSV)</button>
      <button className="btn" onClick={() => {
        // Invite links are left out: a backup may be shared, and they give access.
        const { groups, people, ...rest } = state
        download('tally-backup.json', JSON.stringify({ ...rest, groups: groups.map(({ invite_token: _, ...g }) => g), people: people.map(({ invite_token: _, ...p }) => p) }, null, 2), 'application/json')
      }}><Download size={18} /> Download a full backup (JSON)</button></section>
    <section className="stack danger-zone"><button className="btn" onClick={signOut}>Sign out</button>
      <button className="btn danger" onClick={async () => { if (await confirm({ title: 'Delete your account?', body: 'You lose access for good. Friends keep the expenses you shared, under your name only.', action: 'Delete account', danger: true })) {
        const { error } = await supabase.rpc('delete_account'); if (error) toast(error.message, true); else signOut() } }}>Delete account</button></section>
    <p className="muted small">Exchange rates by <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a>, updated daily.</p>
  </Page>
}
