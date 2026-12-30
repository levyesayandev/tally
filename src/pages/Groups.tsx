import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Download, Plus, Search, Settings, UserPlus } from 'lucide-react'
import { addMonths, change, comparable, NOTHING, resolvePeriod, sum, toEntries, within } from '../lib/analytics'
import { today } from '../lib/dates'
import { balanceFor, netByCurrency, totalBalance, type Debt } from '../lib/balances'
import { convertExpense } from '../lib/rates'
import { download, toCsv } from '../lib/csv'
import { format } from '../lib/money'
import { appUrl, inviteUrl } from '../lib/supabase'
import type { Group, GroupType, Id } from '../lib/types'
import { useApp } from '../store'
import { Avatar, Balance, BalanceHero, CurrencySelect, Empty, Field, GROUP_TYPES, GroupIcon, Modal, Page, Switch, useFeedback, useShare } from '../ui/ui'
import { ExpenseList, ExpenseRow } from '../ui/ExpenseList'
import { Spark } from '../ui/charts'
import { Insights } from '../ui/Insights'
import { Logo } from './Auth'

export const settleLink = (d: Debt, group: Id | null) =>
  `/settle?${new URLSearchParams({ ...(group ? { group } : {}), from: d.from, to: d.to, amount: String(d.amount), currency: d.currency })}`

/** My share this month, with the last six months behind it. */
function MonthCard() {
  const { ledger, me, rates } = useApp(), now = today()
  const mine = ledger.expenses.filter(e => !e.is_payment && e.parties.some(p => p.person === me.id && p.owed))
  if (!mine.length) return null
  const only = new Set(mine.map(e => e.currency)), currency = only.size === 1 ? mine[0].currency : me.currency
  const entries = toEntries(mine, me.id, 'share', currency, rates, NOTHING), { range, previous, versus } = resolvePeriod('month', now, { from: now, to: now }, [])
  const total = sum(entries.filter(within(range))), diff = comparable(entries, range, previous, NOTHING) ? change(total, sum(entries.filter(within(previous)))) : null
  const months = Array.from({ length: 6 }, (_, i) => addMonths(now, i - 5).slice(0, 7)).map(m => sum(entries.filter(x => x.e.date.startsWith(m))))
  return <Link to="/insights" className="card month-card at-month"><span className="grow"><small className="muted">Your spending this month{only.size > 1 && (rates ? ', about' : ` in ${currency}`)}</small><strong>{format(total, currency)}</strong>
    <small className="muted">{diff === null ? 'See where it goes' : diff ? `${Math.abs(diff).toLocaleString('en-US')}% ${diff > 0 ? 'more' : 'less'} than ${versus}` : `Same as ${versus}`}</small></span><Spark values={months} /></Link>
}

export function GroupsPage() {
  const { state, ledger, short, me } = useApp()
  const [showSettled, setShowSettled] = useState(false)
  const rows = state.groups.map(g => ({ g, debts: ledger.debts.get(g.id)!, mine: balanceFor(state.me, ledger.debts.get(g.id)!), count: ledger.byGroup.get(g.id)!.length }))
  const quiet = rows.filter(r => r.count && !Object.keys(r.mine).length), active = rows.filter(r => !quiet.includes(r))
  const direct = ledger.byGroup.get('')!, directBalance = balanceFor(state.me, ledger.debts.get('')!), fresh = !rows.length && !direct.length
  // "Cara M. and Dan owe you". The amount stands beside it.
  const who = (debts: Debt[]) => {
    const list = (ids: Id[]) => { const n = [...new Set(ids)].map(short); return n.length > 2 ? `${n[0]} and ${n.length - 1} others` : n.join(' and ') }
    const to = debts.filter(d => d.to === state.me).map(d => d.from), from = debts.filter(d => d.from === state.me).map(d => d.to)
    return <>{to.length > 0 && <small className="muted clip">{list(to)} {new Set(to).size > 1 ? 'owe' : 'owes'} you</small>}{from.length > 0 && <small className="muted clip">You owe {list(from)}</small>}</>
  }
  const row = ({ g, debts, mine, count }: typeof rows[number]) => <li key={g.id}><Link to={`/groups/${g.id}`} className="item">
    <GroupIcon type={g.type} size={46} />
    <span className="grow"><b className="clip">{g.name}</b>
      {who(debts)}{!count && <small className="muted">No expenses yet</small>}
    </span>{count ? <Balance compact amounts={mine} /> : null}
  </Link></li>
  return <Page title={<><span className="only-phone"><Logo /></span><span className="only-desktop">Home</span></>} actions={<Link className="icon-btn" to="/search" aria-label="Search expenses"><Search /></Link>}>
    <div className={fresh ? 'stack' : 'home'}>
      <BalanceHero amounts={totalBalance(ledger, me.id)} />
      <MonthCard />
      {fresh ? <Empty title="Start with a group">
        <p>Make one for a trip, your home, or anything you share. You can also split something directly with a friend.</p>
        <div className="row center"><Link className="btn primary" to="/groups/new">Create a group</Link><Link className="btn" to="/friends/new">Add a friend</Link></div></Empty>
      : <section className="at-groups"><div className="section-head"><h2>Groups</h2><Link className="btn small-btn" to="/groups/new"><Plus size={17} aria-hidden /> New group</Link></div>
        <ul className="list">
          {active.map(row)}
          {direct.length > 0 && <li><Link to="/direct" className="item"><GroupIcon type="other" size={46} /><span className="grow"><b>Outside groups</b>{who(ledger.debts.get('')!)}</span><Balance compact amounts={directBalance} /></Link></li>}
          {showSettled && quiet.map(row)}
        </ul>
        {quiet.length > 0 && <button className="btn wide more" onClick={() => setShowSettled(!showSettled)}>{showSettled ? 'Hide' : 'Show'} {quiet.length} settled {quiet.length === 1 ? 'group' : 'groups'}</button>}</section>}
      {ledger.expenses.length > 0 && <section className="at-recent"><div className="section-head"><h2>Recent expenses</h2><Link className="link" to="/search">See all</Link></div>
        <ul className="list">{ledger.expenses.slice(0, 5).map(e => <ExpenseRow key={e.id} e={e} showGroup />)}</ul></section>}
    </div>
  </Page>
}

export function DirectPage() {
  const { ledger } = useApp()
  return <Page title="Outside groups" back="/groups"><ExpenseList expenses={ledger.byGroup.get('')!} /></Page>
}

export function MemberPicker({ value, onChange, exclude = [] }: { value: Id[]; onChange(v: Id[]): void; exclude?: Id[] }) {
  const { friends, call } = useApp(), { attempt } = useFeedback()
  const [name, setName] = useState('')
  const add = async () => {
    if (!name.trim()) return
    await attempt(async () => { const id = await call<Id>('add_friend', { p_name: name, p_email: null }); onChange([...value, id]); setName('') })
  }
  return <div className="stack">
    <div className="chips">{friends.filter(f => !exclude.includes(f.id)).map(f => <button type="button" key={f.id} className="chip" aria-pressed={value.includes(f.id)}
      onClick={() => onChange(value.includes(f.id) ? value.filter(x => x !== f.id) : [...value, f.id])}><Avatar person={f} size={24} />{f.name}</button>)}</div>
    <div className="row"><input aria-label="Name of someone new" placeholder="Someone new" maxLength={80} value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
      <button type="button" className="btn" disabled={!name.trim()} onClick={add}>Add</button></div>
  </div>
}

function TypePicker({ value, onChange }: { value: GroupType; onChange(t: GroupType): void }) {
  return <div className="chips" role="group" aria-label="Type">{GROUP_TYPES.map(t => <button type="button" key={t.id} className="chip" aria-pressed={value === t.id} onClick={() => onChange(t.id)}><t.icon size={17} />{t.label}</button>)}</div>
}

const simplifyHint = 'Combines debts so the group settles with fewer payments. Nobody’s total changes.'

export function NewGroupPage() {
  const { me, call } = useApp(), { attempt } = useFeedback(), navigate = useNavigate()
  const [id] = useState(() => crypto.randomUUID())
  const [name, setName] = useState(''), [type, setType] = useState<GroupType>('trip'), [currency, setCurrency] = useState(me.currency)
  const [members, setMembers] = useState<Id[]>([]), [simplify, setSimplify] = useState(true), [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true)
    if (await attempt(() => call('save_group', { p: { id, name, type, currency, simplify, members } }))) navigate(`/groups/${id}`, { replace: true })
    else setBusy(false)
  }
  return <Page title="New group" back={true}><form onSubmit={submit} className="stack form">
    <Field label="Name" id="gname"><input id="gname" required autoFocus maxLength={80} placeholder="Summer trip" value={name} onChange={e => setName(e.target.value)} /></Field>
    <Field label="Type"><TypePicker value={type} onChange={setType} /></Field>
    <Field label="Main currency" id="gcur" hint="You can still add expenses in other currencies."><CurrencySelect id="gcur" value={currency} onChange={setCurrency} /></Field>
    <Field label="Who’s in it?" hint="You can also share an invite link once the group exists."><MemberPicker value={members} onChange={setMembers} /></Field>
    <Switch checked={simplify} onChange={setSimplify} label="Simplify debts" hint={simplifyHint} />
    <button className="btn primary wide" disabled={busy || !name.trim()}>Create group</button>
  </form></Page>
}

function Balances({ group, debts }: { group: Group; debts: Debt[] }) {
  const { state, ledger, name, person } = useApp(), share = useShare()
  const net = netByCurrency(ledger.byGroup.get(group.id)!)
  const ids = [...new Set([...group.members, ...Object.values(net).flatMap(Object.keys)])]
  const remind = (d: Debt) => share(`Hi ${name(d.from)}! You owe ${d.to === state.me ? 'me' : name(d.to)} ${format(d.amount, d.currency)} for “${group.name}”.`, appUrl())
  return <>
    {debts.length > 0 && <section><h2>Payments that settle everything</h2><ul className="list">{debts.map((d, i) => <li key={i} className="item static debt">
      <Avatar person={person(d.from)} /><span className="grow">{name(d.from)} {d.from === state.me ? 'owe' : 'owes'} {d.to === state.me ? 'you' : name(d.to)}<b>{format(d.amount, d.currency)}</b></span>
      <span className="row">{d.from !== state.me && <button className="btn small-btn" onClick={() => remind(d)}>Remind</button>}
      <Link className="btn small-btn" to={settleLink(d, group.id)}>Settle</Link></span></li>)}</ul></section>}
    <section><h2>Each person’s balance</h2><ul className="list">{ids.map(id => <li key={id} className="item static"><Avatar person={person(id)} />
      <span className="grow">{name(id)}{!group.members.includes(id) && <small className="muted">No longer in the group</small>}</span>
      <Balance you={id === state.me ? 'you' : 'them'} amounts={Object.fromEntries(Object.entries(net).flatMap(([c, n]) => n[id] ? [[c, n[id]]] : []))} /></li>)}</ul></section>
  </>
}

export function GroupPage() {
  const { id } = useParams(), { group, ledger, state, name } = useApp()
  const [params, setParams] = useSearchParams(), tab = params.get('tab') ?? 'expenses'
  const g = group(id)
  if (!g) return <Page title="Group" back="/groups"><Empty title="This group isn’t available"><p>It was deleted, or you’re no longer a member.</p></Empty></Page>
  const expenses = ledger.byGroup.get(g.id)!, debts = ledger.debts.get(g.id)!, mine = debts.filter(d => d.from === state.me || d.to === state.me)
  const people = [...new Set([...g.members, ...expenses.flatMap(e => e.parties.map(p => p.person))])]
  return <Page title={<><GroupIcon type={g.type} size={36} /><span className="clip">{g.name}</span></>} back="/groups" actions={<Link className="icon-btn" to={`/groups/${g.id}/settings`} aria-label="Group settings"><Settings /></Link>}>
    <BalanceHero amounts={balanceFor(state.me, debts)}>
      {mine.length > 0 && <ul className="breakdown">{mine.map((d, i) => <li key={i}>{d.to === state.me ? <span>{name(d.from)} owes you {mine.length > 1 && <b className="pos">{format(d.amount, d.currency)}</b>}</span> : <span>You owe {name(d.to)} {mine.length > 1 && <b className="neg">{format(d.amount, d.currency)}</b>}</span>}</li>)}</ul>}
      <div className="row wrap">
        <Link className="btn light" to={mine.length > 1 ? `/groups/${g.id}?tab=balances` : mine[0] ? settleLink(mine[0], g.id) : `/settle?group=${g.id}`}>Settle up</Link>
        <Link className="btn glass" to={`/expenses/new?group=${g.id}`}><Plus size={18} aria-hidden /> Add expense</Link>
      </div>
      {g.notes && <p className="notes">{g.notes}</p>}
    </BalanceHero>
    <nav className="segments" aria-label="Group sections">{[['expenses', 'Expenses'], ['balances', 'Balances'], ['totals', 'Insights']].map(([t, l]) =>
      <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setParams(t === 'expenses' ? {} : { tab: t }, { replace: true })}>{l}</button>)}</nav>
    {tab === 'balances' ? <Balances group={g} debts={debts} /> : tab === 'totals' ? <Insights expenses={expenses} inGroup={g} />
      : expenses.length ? <><ExpenseList expenses={expenses} /><button className="btn wide" onClick={() => download(`${g.name}.csv`, toCsv(expenses, people, id => id === state.me ? `${name(id)} (me)` : name(id), () => g.name))}><Download size={17} aria-hidden /> Export this group (CSV)</button></>
      : g.members.length < 2 ? <Empty title="You’re the only one here"><p>Add people or share the group’s invite link.</p><Link className="btn primary" to={`/groups/${g.id}/settings`}><UserPlus size={18} /> Add people</Link></Empty>
      : <Empty title="No expenses yet"><p>Add the first one and everyone’s balance updates by itself.</p></Empty>}
  </Page>
}

export function GroupSettingsPage() {
  const { id } = useParams(), { group } = useApp(), g = group(id)
  return g ? <GroupSettings key={g.id} g={g} /> : <Page title="Group" back="/groups"><Empty title="This group isn’t available" /></Page>
}

function GroupSettings({ g }: { g: Group }) {
  const { state, ledger, person, name, call, rates } = useApp(), { attempt, confirm, toast } = useFeedback(), share = useShare(), navigate = useNavigate()
  const [form, setForm] = useState({ name: g.name, type: g.type, currency: g.currency, simplify: g.simplify, notes: g.notes })
  const [adding, setAdding] = useState(false), [picked, setPicked] = useState<Id[]>([]), [converting, setConverting] = useState(false), [target, setTarget] = useState(g.currency)
  const expenses = ledger.byGroup.get(g.id)!, debts = ledger.debts.get(g.id)!, link = inviteUrl(g.invite_token)
  const dirty = (Object.keys(form) as (keyof typeof form)[]).some(k => form[k] !== g[k])
  const foreign = expenses.filter(e => e.currency !== target)

  const remove = async (p: Id) => {
    const self = p === state.me
    if (debts.some(d => d.from === p || d.to === p)) return toast(self ? 'Settle your balance before leaving the group.' : `Settle ${name(p)}’s balance before removing them.`, true)
    if (await confirm({ title: self ? 'Leave this group?' : `Remove ${name(p)}?`, body: self ? 'You’ll stop seeing its expenses. Someone in the group can add you again.' : 'Old expenses stay as they are.', action: self ? 'Leave' : 'Remove', danger: true })
      && await attempt(() => call('remove_member', { p_group: g.id, p_person: p })) && self) navigate('/groups', { replace: true })
  }
  const convertAll = async () => {
    if (!rates) return toast('Exchange rates are not available right now.', true)
    const list = foreign.map(e => convertExpense(e, target, rates))
    if (list.some(x => !x)) return toast('There is no exchange rate for one of the currencies.', true)
    if (await attempt(() => call('convert_group', { p_group: g.id, p_currency: target, p_expenses: list }), `Converted to ${target}`)) { setConverting(false); setForm(f => ({ ...f, currency: target })) }
  }
  return <Page title="Group settings" back={`/groups/${g.id}`}>
    <form className="stack form" onSubmit={e => { e.preventDefault(); attempt(() => call('save_group', { p: { id: g.id, ...form } }), 'Saved') }}>
      <Field label="Name" id="gname"><input id="gname" required maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="Type"><TypePicker value={form.type} onChange={type => setForm({ ...form, type })} /></Field>
      <Field label="Main currency" id="gcur" hint="Used for new expenses. Existing ones stay as they are."><CurrencySelect id="gcur" value={form.currency} onChange={currency => setForm({ ...form, currency })} /></Field>
      <Field label="Notes for the group" id="gnotes"><textarea id="gnotes" rows={3} maxLength={5000} placeholder="Wi-Fi password, bank details, house rules" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
      <Switch checked={form.simplify} onChange={simplify => setForm({ ...form, simplify })} label="Simplify debts" hint={simplifyHint} />
      <button className="btn primary" disabled={!dirty || !form.name.trim()}>Save changes</button>
    </form>
    <section><div className="row"><h2 className="grow">People</h2><button className="btn" onClick={() => setAdding(true)}><UserPlus size={18} /> Add</button></div>
      <ul className="list">{g.members.map(m => <li key={m} className="item static"><Avatar person={person(m)} /><span className="grow">{name(m)}<small className="muted">{person(m)?.registered ? person(m)?.email : 'Hasn’t joined yet'}</small></span>
        {m !== state.me && <button className="link" onClick={() => remove(m)}>Remove</button>}</li>)}</ul></section>
    <section className="card stack"><h2>Invite link</h2><p>Anyone with this link can join the group and see its expenses.</p><input readOnly aria-label="Invite link" value={link} onFocus={e => e.target.select()} />
      <div className="row wrap"><button className="btn primary" onClick={() => share(`Join “${g.name}” on Tally:`, link)}>Share link</button>
        <button className="btn" onClick={async () => { if (await confirm({ title: 'Replace the invite link?', body: 'The current link will stop working.', action: 'Replace' })) attempt(() => call('reset_group_invite', { p_group: g.id }), 'New link ready') }}>Replace link</button></div></section>
    <section className="stack danger-zone">
      <button className="btn" disabled={!expenses.length} onClick={() => setConverting(true)}>Convert everything to one currency</button>
      <button className="btn" onClick={() => remove(state.me)}>Leave group</button>
      <button className="btn danger" onClick={async () => { if (await confirm({ title: `Delete “${g.name}”?`, body: `This removes the group and its ${expenses.length} expenses for everyone. You can bring it back from Activity.`, action: 'Delete group', danger: true }) && await attempt(() => call('delete_group', { p_group: g.id }), 'Group deleted')) navigate('/groups', { replace: true }) }}>Delete group</button>
    </section>
    {adding && <Modal title="Add people" onClose={() => setAdding(false)}><MemberPicker value={picked} onChange={setPicked} exclude={g.members} />
      <div className="row end"><button className="btn primary" disabled={!picked.length} onClick={async () => { if (await attempt(async () => { for (const p of picked) await call('add_member', { p_group: g.id, p_person: p }) }, 'Added')) { setAdding(false); setPicked([]) } }}>Add to group</button></div></Modal>}
    {converting && <Modal title="Convert to one currency" onClose={() => setConverting(false)}>
      <Field label="Convert to" id="target"><CurrencySelect id="target" value={target} onChange={setTarget} /></Field>
      <p>{foreign.length ? `${foreign.length} ${foreign.length === 1 ? 'expense' : 'expenses'} will change to ${target} at today’s rate, for everyone. This can’t be undone, but each one keeps a note of its original amount.` : `Everything is already in ${target}.`}</p>
      <p className="muted small">Rates by <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a></p>
      <div className="row end"><button className="btn primary" disabled={!foreign.length} onClick={convertAll}>Convert</button></div></Modal>}
  </Page>
}
