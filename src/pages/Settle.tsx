import { useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { today } from '../lib/dates'
import { format, parseMoney, toInput } from '../lib/money'
import type { Expense } from '../lib/types'
import { useApp } from '../store'
import { Avatar, CurrencySelect, Field, Page, useFeedback } from '../ui/ui'

/** Records money that changed hands. */
export function SettleForm({ old }: { old?: Expense }) {
  const { me, group, friends, person, name, call, ledger, offline } = useApp(), { attempt } = useFeedback(), navigate = useNavigate(), [params] = useSearchParams()
  const id = useRef(old?.id ?? crypto.randomUUID()).current
  const g = group(old ? old.group_id : params.get('group'))
  const sender = old?.parties.find(p => p.paid > 0)?.person, receiver = old?.parties.find(p => p.owed > 0)?.person
  const people = [...new Set([...(g ? g.members : [me.id, ...friends.map(f => f.id)]), ...(old ? old.parties.map(p => p.person) : [params.get('from') ?? '', params.get('to') ?? '']).filter(p => person(p))])]
  const [from, setFrom] = useState(sender ?? (params.get('from') || me.id))
  const [to, setTo] = useState(receiver ?? (params.get('to') || people.find(p => p !== from) || ''))
  const [currency, setCurrency] = useState(old?.currency ?? params.get('currency') ?? g?.currency ?? me.currency)
  const [text, setText] = useState(old ? toInput(old.amount, old.currency) : Number(params.get('amount')) > 0 ? toInput(Number(params.get('amount')), currency) : '')
  const [date, setDate] = useState(old?.date ?? today()), [notes, setNotes] = useState(old?.notes ?? ''), [busy, setBusy] = useState(false)
  const amount = parseMoney(text, currency) ?? 0
  const debts = (ledger.debts.get(g?.id ?? '') ?? []).filter(d => (d.from === from && d.to === to) || (d.from === to && d.to === from))
  const problem = !to || from === to ? 'Choose two different people.' : !g && from !== me.id && to !== me.id ? 'Outside a group, one of the two has to be you.' : amount <= 0 ? 'Enter an amount.' : ''

  async function submit(e: FormEvent) {
    e.preventDefault(); if (problem) return
    setBusy(true)
    const ok = await attempt(() => call('save_expense', { p: { id, group_id: g?.id ?? null, description: 'Payment', amount, currency, category: 'general', date, notes, is_payment: true, split_type: 'exact', split: null,
      parties: [{ person: from, paid: amount, owed: 0 }, { person: to, paid: 0, owed: amount }] } }), old ? 'Saved' : 'Payment recorded')
    if (ok) { if (history.state?.idx > 0) navigate(-1); else navigate(g ? `/groups/${g.id}` : '/friends') } else setBusy(false)
  }
  const select = (label: string, value: string, set: (v: string) => void) => <div className="party"><Avatar person={person(value)} size={56} />
    <select aria-label={label} value={value} onChange={e => set(e.target.value)}>{people.map(p => <option key={p} value={p}>{name(p)}</option>)}</select></div>
  return <Page title={old ? 'Edit payment' : 'Settle up'} back={true}><form className="stack form" onSubmit={submit}>
    <div className="transfer">{select('Who paid', from, setFrom)}<span className="arrow"><small>paid</small><ArrowRight aria-hidden /></span>{select('Who received it', to, setTo)}</div>
    <div className="amount-row"><Field label="Amount" id="amount"><input id="amount" className="big" inputMode="decimal" autoComplete="off" placeholder="0.00" value={text} onChange={e => setText(e.target.value)} /></Field>
      <Field label="Currency" id="cur"><CurrencySelect id="cur" compact value={currency} onChange={setCurrency} /></Field></div>
    {!old && debts.map((d, i) => <button type="button" key={i} className="link" onClick={() => { setFrom(d.from); setTo(d.to); setCurrency(d.currency); setText(toInput(d.amount, d.currency)) }}>{name(d.from)} {d.from === me.id ? 'owe' : 'owes'} {d.to === me.id ? 'you' : name(d.to)} {format(d.amount, d.currency)}. Use this amount</button>)}
    <Field label="Date" id="date"><input id="date" type="date" required value={date} onChange={e => e.target.value && setDate(e.target.value)} /></Field>
    <Field label="Note (optional)" id="notes"><input id="notes" maxLength={5000} placeholder="Cash, bank transfer" value={notes} onChange={e => setNotes(e.target.value)} /></Field>
    <p className="muted small">{g ? `In “${g.name}”. ` : ''}This only records the payment. No money is sent by this app.</p>
    <div className="submit-bar"><p className="muted">{problem}</p><button className="btn primary" disabled={busy || offline || Boolean(problem)}>{offline ? 'You’re offline' : busy ? 'Saving…' : 'Save payment'}</button></div>
  </form></Page>
}
