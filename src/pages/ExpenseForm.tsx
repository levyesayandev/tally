import { useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronDown, Plus, TriangleAlert, X } from 'lucide-react'
import { CATEGORIES, category as byCategory, guessCategory } from '../lib/categories'
import { today } from '../lib/dates'
import { groupBy } from '../lib/groupBy'
import { allocate, format, parseMoney, toInput } from '../lib/money'
import { convert } from '../lib/rates'
import { portions, receiptSum, separate, type Extra, type Receipt } from '../lib/receipt'
import { computeSplit } from '../lib/split'
import type { Expense, Id, Item, SplitType } from '../lib/types'
import type { Spoken } from '../lib/voice'
import { useApp } from '../store'
import { ScanButton, VoiceButton } from '../ui/Capture'
import { Avatar, CategoryTile, CurrencySelect, Empty, Field, Modal, Page, useFeedback } from '../ui/ui'
import { SettleForm } from './Settle'

const TYPES: { id: SplitType; label: string; hint: string }[] = [
  { id: 'equal', label: 'Equally', hint: 'Untick anyone who isn’t part of this.' },
  { id: 'exact', label: 'Amounts', hint: 'Enter exactly what each person owes.' },
  { id: 'percent', label: 'Percent', hint: 'Enter each person’s percentage.' },
  { id: 'shares', label: 'Shares', hint: 'For example 2 shares for a couple and 1 for a single person.' },
  { id: 'adjust', label: 'Plus/minus', hint: 'Split equally, then add or take off a little for someone.' },
  { id: 'items', label: 'By item', hint: 'List what was bought and who had it. Tax and tip are shared in proportion.' },
]

export function EditExpensePage() {
  const { id } = useParams(), { state } = useApp(), e = state.expenses.find(x => x.id === id)
  if (!e || e.deleted_at) return <Page title="Edit" back={true}><Empty title="This expense isn’t available" /></Page>
  return e.is_payment ? <SettleForm key={e.id} old={e} /> : <ExpenseForm key={e.id} old={e} />
}

export function ExpenseForm({ old }: { old?: Expense }) {
  const { me, friends, state, group, person, name, short, call, rates, offline } = useApp(), { attempt } = useFeedback(), navigate = useNavigate()
  const [params] = useSearchParams()
  const id = useRef(old?.id ?? crypto.randomUUID()).current
  const initialGroup = old ? old.group_id : group(params.get('group'))?.id ?? null
  const [groupId, setGroupId] = useState<Id | null>(initialGroup)
  const [withFriends, setWithFriends] = useState<Id[]>(() => old ? old.parties.map(p => p.person).filter(p => p !== me.id) : friends.some(f => f.id === params.get('friend')) ? [params.get('friend')!] : [])
  const [description, setDescription] = useState(old?.description ?? '')
  const [currency, setCurrency] = useState(old?.currency ?? group(initialGroup)?.currency ?? me.currency)
  const [amountText, setAmountText] = useState(old ? toInput(old.amount, old.currency) : '')
  const [cat, setCat] = useState(old?.category ?? null as string | null)
  const [date, setDate] = useState(old?.date ?? today()), [notes, setNotes] = useState(old?.notes ?? '')
  const [original, setOriginal] = useState(old?.original_amount ? { amount: old.original_amount, currency: old.original_currency! } : null)
  const [busy, setBusy] = useState(false), [tried, setTried] = useState(false)
  const [open, setOpen] = useState(Boolean(old && (old.split_type !== 'equal' || old.parties.filter(p => p.paid > 0).length > 1))), [picking, setPicking] = useState(false)

  // People already on the expense stay available even if they have left the group.
  const people = useMemo(() => {
    const base = groupId ? group(groupId)?.members ?? [] : [me.id, ...withFriends]
    const list = [...new Set([...base, ...(old && old.group_id === groupId ? old.parties.map(p => p.person) : [])])]
    return list.sort((a, b) => Number(b === me.id) - Number(a === me.id))
  }, [groupId, withFriends, group, me.id, old])

  const oldPayers = old?.parties.filter(p => p.paid > 0) ?? []
  const [payer, setPayer] = useState<Id | 'many'>(oldPayers.length > 1 ? 'many' : oldPayers[0]?.person ?? me.id)
  const [paidText, setPaidText] = useState<Record<Id, string>>(() => Object.fromEntries(oldPayers.length > 1 ? oldPayers.map(p => [p.person, toInput(p.paid, old!.currency)]) : []))
  const [type, setType] = useState<SplitType>(old?.split_type ?? 'equal')
  const [values, setValues] = useState<Record<Id, string>>(() => old?.split?.values ?? (old?.split_type === 'exact' ? Object.fromEntries(old.parties.filter(p => p.owed).map(p => [p.person, toInput(p.owed, old.currency)])) : {}))
  const [out, setOut] = useState<Id[]>(() => {
    if (!old || (old.split_type !== 'equal' && old.split_type !== 'adjust')) return []
    // Members who joined later must not slip into an old split.
    return [...new Set([...(old.split?.out ?? []), ...people.filter(p => !old.parties.some(x => x.person === p && (x.owed > 0 || old.split_type === 'adjust')))])]
  })
  const [items, setItems] = useState<Item[]>(old?.split?.items ?? [{ name: '', amount: '', people: [] }])

  const [extras, setExtras] = useState<Extra[] | null>(null) // set once a receipt has been read
  const [unsure, setUnsure] = useState('')

  const amount = parseMoney(amountText, currency) ?? 0
  const activePayer = payer === 'many' || people.includes(payer) ? payer : me.id
  const split = computeSplit(type, amount, currency, people, { values, items, out })
  const category = cat ?? guessCategory(description)

  const paid: Record<Id, number> = {}
  let payerError = ''
  if (activePayer === 'many') {
    for (const p of people) { const v = paidText[p]?.trim() ? parseMoney(paidText[p], currency) : 0; if (v === null || v < 0) payerError = 'One of the paid amounts is not valid.'; else if (v) paid[p] = v }
    const left = amount - Object.values(paid).reduce((a, b) => a + b, 0)
    if (!payerError && left) payerError = `Payers: ${format(Math.abs(left), currency)} ${left > 0 ? 'missing' : 'too much'}`
  } else if (amount) paid[activePayer] = amount

  const problem = !description.trim() ? 'Add a description.' : amount <= 0 ? 'Enter an amount.' : !groupId && !withFriends.length ? 'Choose a group or a friend.' : payerError || split.error || ''

  // One-tap choices for the most common case: two people.
  const other = people.length === 2 ? people.find(p => p !== me.id) : undefined
  const quick = other ? [
    { label: 'You paid, split equally', payer: me.id, full: null }, { label: `${name(other)} owes you all of it`, payer: me.id, full: other },
    { label: `${name(other)} paid, split equally`, payer: other, full: null }, { label: `You owe ${name(other)} all of it`, payer: other, full: me.id },
  ] : []
  const isQuick = (q: typeof quick[number]) => activePayer === q.payer && type === 'equal' && (q.full ? out.length === 1 && !out.includes(q.full) : !out.some(p => people.includes(p)))

  const home = group(groupId)?.currency ?? me.currency
  const converted = currency !== home && amount > 0 ? convert(amount, currency, home, rates) : null
  function applyConversion() {
    if (!converted) return
    setOriginal(original ?? { amount, currency })
    if (activePayer === 'many' && !payerError) { const parts = allocate(converted, people.map(p => paid[p] ?? 0)); setPaidText(Object.fromEntries(people.map((p, i) => [p, parts[i] ? toInput(parts[i], home) : '']))) }
    if (split.owed && ['exact', 'adjust', 'items'].includes(type)) {
      const parts = allocate(converted, people.map(p => split.owed[p] ?? 0))
      setValues(Object.fromEntries(people.map((p, i) => [p, parts[i] ? toInput(parts[i], home) : '']))); setType('exact')
    }
    setAmountText(toInput(converted, home)); setCurrency(home); setExtras(null)
  }

  function changeType(t: SplitType) {
    if (t === type) return
    setValues(t === 'shares' ? Object.fromEntries(people.map(p => [p, '1'])) : {})
    setType(t); setOut([])
    if (t === 'items') setItems([{ name: '', amount: '', people }])
  }

  function fromVoice(s: Spoken) {
    const g = group(s.group ?? groupId), named = [...new Set([...s.people, ...[s.payer, s.full].filter((p): p is Id => Boolean(p) && p !== me.id)])]
    // Someone from outside the group was named: then it isn't this group's expense, unless the group was named too.
    const target = g && (s.group || named.every(p => g.members.includes(p))) ? g : undefined, members = target?.members ?? [me.id, ...named]
    setGroupId(target?.id ?? null)
    if (!target && named.length) setWithFriends(named)
    const missing = named.filter(p => !members.includes(p))
    setUnsure([s.unclear.length ? `I’m not sure who “${s.unclear.join('” and “')}” is. Choose them below.` : '', missing.length ? `${missing.map(name).join(' and ')} isn’t in ${target!.name}.` : '', s.amount ? '' : 'I didn’t catch the amount.'].filter(Boolean).join(' '))
    setCurrency(s.currency ?? target?.currency ?? (groupId && !target ? me.currency : currency)); setOriginal(null)
    if (s.amount) setAmountText(s.amount)
    if (s.description) { setDescription(s.description); setCat(null) }
    if (s.date) setDate(s.date)
    setPayer(s.payer && members.includes(s.payer) ? s.payer : me.id)
    setType('equal'); setValues({}); setExtras(null)
    const sharing = s.full ? [s.full] : s.people.length ? [me.id, ...named] : members
    setOut(members.filter(p => !sharing.includes(p)))
  }

  function fromReceipt(r: Receipt) {
    setCurrency(r.currency); setAmountText(toInput(r.total, r.currency)); setOriginal(null)
    if (r.description && !description.trim()) setDescription(r.description)
    if (r.date) setDate(r.date)
    if (activePayer === 'many') { setPayer(me.id); setPaidText({}) }
    setType('items'); setValues({}); setOut([]); setItems(r.items); setExtras(r.extras); setUnsure(''); setOpen(true)
  }
  const unmarked = items.filter(i => i.amount.trim() && !i.people.some(p => people.includes(p))).length
  const gap = extras && type === 'items' ? amount - receiptSum(items, extras, currency) : 0

  async function submit(e: FormEvent) {
    e.preventDefault(); setTried(true)
    if (problem || !split.owed) return
    setBusy(true)
    const owed = split.owed, involved = people.filter(p => paid[p] || owed[p] || (type === 'adjust' && !out.includes(p)))
    const ok = await attempt(() => call('save_expense', { p: {
      id, group_id: groupId, description, amount, currency, category, date, notes, is_payment: false, split_type: type,
      split: type === 'percent' || type === 'shares' ? { values } : type === 'adjust' ? { values, out } : type === 'items' ? { items: items.filter(i => i.amount.trim()) } : null,
      original_amount: original?.amount ?? null, original_currency: original?.currency ?? null,
      parties: involved.map(p => ({ person: p, paid: paid[p] ?? 0, owed: owed[p] ?? 0 })),
    } }), old ? 'Saved' : 'Expense added')
    if (ok) { if (history.state?.idx > 0) navigate(-1); else navigate(groupId ? `/groups/${groupId}` : '/groups') } else setBusy(false)
  }

  // The usual case fits in one line. Anything unfinished or unusual opens by itself.
  const showHow = open || (amount > 0 && Boolean(payerError || split.error))
  const payerName = activePayer === 'many' ? 'Several people' : name(activePayer), included = people.filter(p => !out.includes(p)), full = type === 'equal' && included.length === 1 ? included[0] : null
  const summary = full && full !== activePayer ? `${payerName} paid, ${full === me.id ? 'you owe' : `${name(full)} owes`} all of it` : `${payerName} paid, split ${{ equal: included.length < people.length ? `equally between ${included.length}` : 'equally', exact: 'by amounts', percent: 'by percent', shares: 'by shares', adjust: 'with adjustments', items: 'by item' }[type]}`
  const mine = split.owed?.[me.id] ?? 0, each = people.length < 2 ? 'Choose who shares it above' : amount && split.owed ? type === 'equal' && included.length > 1 ? `${amount % included.length ? 'About ' : ''}${format(split.owed[included.at(-1)!] ?? 0, currency)} each` : `Your share is ${format(mine, currency)}` : 'Tap to change who paid or how it’s split'

  const net = split.owed && !payerError ? (paid[me.id] ?? 0) - (split.owed[me.id] ?? 0) : 0
  const setItem = (i: number, change: Partial<Item>) => setItems(items.map((x, k) => k === i ? { ...x, ...change } : x))
  const toggle = (list: Id[], p: Id) => list.includes(p) ? list.filter(x => x !== p) : [...list, p]

  return <Page title={old ? 'Edit expense' : 'Add an expense'} back={true}><form onSubmit={submit} className="stack form" noValidate>
    <div className="capture">{!old && <VoiceButton currency={currency} onFill={fromVoice} />}<ScanButton currency={currency} onRead={fromReceipt} /></div>
    {unsure && <p className="notice" role="status">{unsure}</p>}
    <Field label="With" id="where"><select id="where" value={groupId ?? ''} onChange={e => {
      const g = e.target.value || null; setGroupId(g); setOut([]); if (type === 'items') setItems(items.map(i => ({ ...i, people: [] }))); else if (type !== 'equal') { setValues({}); setType('equal') }
      if (!old && !amountText) setCurrency(group(g)?.currency ?? me.currency)
    }}><option value="">Friends, outside any group</option>{state.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
    {!groupId && (friends.length ? <div className="chips" role="group" aria-label="Friends">{friends.map(f => <button type="button" key={f.id} className="chip" aria-pressed={withFriends.includes(f.id)} onClick={() => setWithFriends(toggle(withFriends, f.id))}><Avatar person={f} size={24} />{f.name}</button>)}</div>
      : <p className="notice">Add a friend or a group first, so there’s someone to split with.</p>)}

    <div className="amount-card card">
      <div><input aria-label="Amount" className="money" autoFocus={!old} inputMode="decimal" autoComplete="off" placeholder="0.00" value={amountText} onChange={e => { setAmountText(e.target.value); setOriginal(null) }} onBlur={() => { if (amount && /\d\s*[+-]/.test(amountText)) setAmountText(toInput(amount, currency)) }} />
        <CurrencySelect compact value={currency} onChange={c => { setCurrency(c); setOriginal(null) }} /></div>
      <div><button type="button" className="cat-btn" aria-label={`Category: ${byCategory(category).label}. Change`} onClick={() => setPicking(true)}><CategoryTile r={byCategory(category)} size={44} /></button>
        <input aria-label="Description" className="what" maxLength={200} placeholder="What was it for?" value={description} onChange={e => setDescription(e.target.value)} /></div>
    </div>
    {converted ? <button type="button" className="link" onClick={applyConversion}>Convert to {home} (about {format(converted, home)} today)</button> : null}
    {original && <p className="muted small">Converted from {format(original.amount, original.currency)}</p>}

    <section className="card how"><button type="button" className="disclose" aria-expanded={showHow} onClick={() => setOpen(!open)}><span className="grow"><b>{summary}</b><small className="muted">{each}</small></span><ChevronDown className="chevron" size={20} aria-hidden /></button>
    {showHow && <div className="how-body">
    {quick.length > 0 && <div className="quick" role="group" aria-label="Common splits">{quick.map(q => <button type="button" key={q.label} aria-pressed={isQuick(q)} onClick={() => { setPayer(q.payer); setType('equal'); setValues({}); setOut(q.full ? people.filter(p => p !== q.full) : []) }}>{q.label}</button>)}</div>}

    <Field label="Paid by" id="payer"><select id="payer" value={activePayer} onChange={e => setPayer(e.target.value)}>{people.map(p => <option key={p} value={p}>{name(p)}</option>)}{people.length > 1 && <option value="many">More than one person</option>}</select></Field>
    {activePayer === 'many' && <ul className="split">{people.map(p => <li key={p}><Avatar person={person(p)} size={30} /><span className="grow clip">{name(p)}</span><input aria-label={`Paid by ${name(p)}`} inputMode="decimal" placeholder="0.00" value={paidText[p] ?? ''} onChange={e => setPaidText({ ...paidText, [p]: e.target.value })} /></li>)}</ul>}

    <Field label="Split" hint={TYPES.find(t => t.id === type)!.hint}><div className="segments six" role="group" aria-label="How to split">{TYPES.map(t => <button type="button" key={t.id} aria-pressed={type === t.id} onClick={() => changeType(t.id)}>{t.label}</button>)}</div></Field>

    {type === 'items' ? <div className="stack">
      {extras && unmarked > 0 && people.length > 1 && <div className="notice row"><span className="grow">{unmarked === 1 ? '1 item' : `${unmarked} items`} left to mark</span><button type="button" className="link" onClick={() => setItems(items.map(i => i.people.some(p => people.includes(p)) ? i : { ...i, people }))}>Everyone shares {unmarked === 1 ? 'it' : 'them'}</button></div>}
      {items.map((item, i) => <div className="item-card" key={i}>
        <div className="row"><input aria-label="Item" placeholder="Item" value={item.name} onChange={e => setItem(i, { name: e.target.value })} /><input className="short" aria-label="Price" inputMode="decimal" placeholder="0.00" value={item.amount} onChange={e => setItem(i, { amount: e.target.value })} />
          <button type="button" className="icon-btn" aria-label="Remove item" disabled={items.length < 2} onClick={() => setItems(items.filter((_, k) => k !== i))}><X /></button></div>
        <div className="chips">{people.map(p => <button type="button" key={p} className="chip mini" aria-pressed={item.people.includes(p)} onClick={() => setItem(i, { people: toggle(item.people, p) })}>{short(p)}</button>)}
          {people.length > 2 && <button type="button" className="chip mini" aria-pressed={people.every(p => item.people.includes(p))} onClick={() => setItem(i, { people: people.every(p => item.people.includes(p)) ? [] : people })}>Everyone</button>}
          {portions(item) > 1 && separate(item, currency).length > 1 && <button type="button" className="link small" onClick={() => setItems(items.flatMap((x, k) => k === i ? separate(x, currency) : [x]))}>Separate the {portions(item)}</button>}</div></div>)}
      <button type="button" className="btn" onClick={() => setItems([...items, { name: '', amount: '', people }])}><Plus size={18} /> Add item</button>
      {extras && <dl className="facts sums"><div><dt>Items</dt><dd>{format(receiptSum(items, [], currency), currency)}</dd></div>{extras.map((x, i) => <div key={i}><dt>{x.name}</dt><dd>{x.amount < 0 ? '−' : ''}{format(Math.abs(x.amount), currency)}</dd></div>)}<div><dt>Total</dt><dd>{format(amount, currency)}</dd></div></dl>}
      {gap !== 0 && <p className="notice warn row"><TriangleAlert size={20} aria-hidden /><span>The items and fees come to {format(amount - gap, currency)}, not {format(amount, currency)}. Check the prices against the receipt. If you leave it, the {format(Math.abs(gap), currency)} difference is shared in proportion.</span></p>}</div> : null}

    <ul className="split">{people.map(p => {
      const included = !out.includes(p), checkbox = type === 'equal' || type === 'adjust'
      return <li key={p}>
        {checkbox ? <label className="grow row"><input type="checkbox" checked={included} onChange={() => setOut(toggle(out, p))} /><Avatar person={person(p)} size={30} /><span className="clip">{name(p)}</span></label>
          : <span className="grow row"><Avatar person={person(p)} size={30} /><span className="clip">{name(p)}</span></span>}
        {type !== 'exact' && <span className="muted">{split.owed?.[p] ? format(split.owed[p], currency) : included && amount ? '' : '–'}</span>}
        {type !== 'equal' && type !== 'items' && included && <span className="suffix"><input aria-label={`${TYPES.find(t => t.id === type)!.label} for ${name(p)}`} inputMode={type === 'adjust' ? 'text' : 'decimal'} placeholder={type === 'shares' || type === 'percent' ? '0' : '0.00'} value={values[p] ?? ''} onChange={e => setValues({ ...values, [p]: e.target.value })} />{type === 'percent' && '%'}</span>}
      </li>
    })}</ul>
    {split.note && <p className="muted small">{split.note}</p>}
    </div>}</section>

    <div className="two">
      <Field label="Category" id="cat"><button type="button" id="cat" className="btn pick-cat" onClick={() => setPicking(true)}><span className="clip">{byCategory(category).label}</span></button></Field>
      <Field label="Date" id="date"><input id="date" type="date" required value={date} onChange={e => e.target.value && setDate(e.target.value)} /></Field>
    </div>
    <Field label="Notes (optional)" id="notes"><textarea id="notes" rows={2} maxLength={5000} value={notes} onChange={e => setNotes(e.target.value)} /></Field>

    <div className="submit-bar">
      <p role="status" className={problem && (tried || amount > 0 && description) ? 'error' : 'muted'}>{problem ? (tried || (amount > 0 && description) ? problem : '') : net ? <>You {net > 0 ? 'get back' : 'owe'} <b className={net > 0 ? 'pos' : 'neg'}>{format(Math.abs(net), currency)}</b></> : 'This doesn’t change your balance.'}</p>
      <button className="btn primary" disabled={busy || offline}>{offline ? 'You’re offline' : busy ? 'Saving…' : 'Save'}</button>
    </div>
    {picking && <Modal title="Category" onClose={() => setPicking(false)}>{[...groupBy(CATEGORIES, c => c.section)].map(([section, list]) => <section key={section}><h3 className="muted">{section}</h3>
      <div className="cat-grid">{list.map(c => <button type="button" key={c.id} aria-pressed={c.id === category} onClick={() => { setCat(c.id); setPicking(false) }}><CategoryTile r={c} size={46} />{c.label}</button>)}</div></section>)}</Modal>}
  </form></Page>
}
