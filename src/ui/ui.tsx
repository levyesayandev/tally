import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, House, Plane, Heart, Users, X } from 'lucide-react'
import type { Amounts } from '../lib/balances'
import { type Category, sectionColor } from '../lib/categories'
import { convert } from '../lib/rates'
import { CURRENCIES, currencyName, format } from '../lib/money'
import type { GroupType, Id, Person } from '../lib/types'
import { friendlyError, useApp } from '../store'

// ───────── people ─────────

const hue = (id: Id) => [152, 24, 205, 330, 48, 265, 180, 0][parseInt(id.slice(-4), 16) % 8 || 0]
export function Avatar({ person, size = 36 }: { person?: Person; size?: number }) {
  const initials = (person?.name ?? '?').split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase()
  return <span className="avatar" aria-hidden style={{ width: size, height: size, fontSize: size * .38, '--hue': hue(person?.id ?? '0000') } as React.CSSProperties}>{initials}</span>
}

export const GROUP_TYPES: { id: GroupType; label: string; icon: typeof House }[] = [
  { id: 'trip', label: 'Trip', icon: Plane }, { id: 'home', label: 'Home', icon: House },
  { id: 'couple', label: 'Couple', icon: Heart }, { id: 'other', label: 'Other', icon: Users },
]
export function GroupIcon({ type, size = 40 }: { type: GroupType; size?: number }) {
  const Icon = GROUP_TYPES.find(t => t.id === type)?.icon ?? Users
  return <span className="tile" style={{ width: size, height: size }} aria-hidden><Icon size={size * .5} /></span>
}

/** Category icon in the colour its section has in the charts. */
export const CategoryTile = ({ r, size = 38 }: { r: Pick<Category, 'icon' | 'section'>; size?: number }) =>
  <span className="tile tinted" aria-hidden style={{ width: size, height: size, '--s': sectionColor(r.section) } as React.CSSProperties}><r.icon size={size * .48} /></span>

// ───────── money ─────────

/** One line per currency, coloured by direction. */
export function Balance({ amounts, you = 'you', compact }: { amounts: Amounts; you?: string; compact?: boolean }) {
  const list = Object.entries(amounts)
  if (!list.length) return <span className="muted balance">settled up</span>
  const label = (v: number) => v > 0 ? (you === 'you' ? 'you are owed' : 'gets back') : (you === 'you' ? 'you owe' : 'owes')
  const groups = [list.filter(([, v]) => v > 0), list.filter(([, v]) => v < 0)].filter(g => g.length)
  return <span className="balance">{groups.map(g => {
    const up = g[0][1] > 0
    return <span key={String(up)} className={up ? 'pos' : 'neg'}>
      {!compact && <small>{label(g[0][1])}</small>}
      <b>{g.map(([c, v]) => format(Math.abs(v), c)).join(' + ')}</b>
    </span>
  })}</span>
}

/** The number a page is about: what someone owes or is owed. Several currencies are added up in the user's own one when rates are available. */
export function BalanceHero({ amounts, up = 'You are owed', down = 'You owe', children }: { amounts: Amounts; up?: string; down?: string; children?: ReactNode }) {
  const { rates, me } = useApp(), list = Object.entries(amounts), one = list.length === 1
  let total: number | null = one ? list[0][1] : 0
  if (!one) for (const [c, v] of list) { const x = convert(Math.abs(v), c, me.currency, rates); total = x === null || total === null ? null : total + (v < 0 ? -x : x) }
  const currency = one ? list[0][0] : me.currency
  return <section className="hero at-hero">
    <div className="hero-main">{!list.length ? <><small>Balance</small><strong className="figure">All settled up</strong></>
      : total === null ? <><small>Balance</small><Balance amounts={amounts} /></>
      : <><small>{total < 0 ? down : up}{!one && ' about'}</small><strong className={`figure ${total < 0 ? 'neg' : 'pos'}`}>{format(Math.abs(total), currency)}</strong></>}</div>
    {!one && total !== null && list.length > 0 && <><ul className="money-chips">{list.map(([c, v]) => <li key={c} className={v > 0 ? 'pos' : 'neg'}>{v > 0 ? '+' : '−'}{format(Math.abs(v), c)}</li>)}</ul><p className="fine">Added up at today’s rates</p></>}
    {children}
  </section>
}

export function CurrencySelect({ value, onChange, id, label = 'Currency', compact }: { value: string; onChange(c: string): void; id?: string; label?: string; compact?: boolean }) {
  const { state, me } = useApp()
  const used = [...new Set([me.currency, ...state.groups.map(g => g.currency), ...state.expenses.slice(0, 200).map(e => e.currency), value])]
  const option = (c: string) => <option key={c} value={c}>{compact ? c : `${c}: ${currencyName(c)}`}</option>
  return <select id={id} aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
    <optgroup label="Used recently">{used.map(option)}</optgroup>
    <optgroup label="All currencies">{CURRENCIES.filter(c => !used.includes(c)).map(option)}</optgroup>
  </select>
}

// ───────── layout ─────────

export function Page({ title, back, actions, children }: { title: ReactNode; back?: string | true; actions?: ReactNode; children: ReactNode }) {
  const navigate = useNavigate()
  const goBack = () => back === true ? (history.state?.idx > 0 ? navigate(-1) : navigate('/groups')) : navigate(back!)
  return <>
    <header className="page-head">
      {back && <button className="icon-btn" onClick={goBack} aria-label="Back"><ArrowLeft /></button>}
      <h1>{title}</h1>
      <div className="row head-actions">{actions}{!back && <Me />}</div>
    </header>
    {children}
  </>
}

/** The way to the account page on a phone. Wider screens have it in the sidebar. */
function Me() {
  const { me } = useApp()
  return <Link to="/account" className="me-link" aria-label="Your account"><Avatar person={me} size={38} /></Link>
}

export function Field({ label, hint, children, id }: { label: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  return <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <small className="muted">{hint}</small>}</div>
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange(v: boolean): void; label: string; hint?: string }) {
  return <label className="switch">
    <span><b>{label}</b>{hint && <small className="muted">{hint}</small>}</span>
    <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />
  </label>
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) =>
  <div className="empty"><h2>{title}</h2>{children}</div>

export function Modal({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal() }, [])
  return <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="modal">
      <header className="row"><h2 className="grow">{title}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X /></button></header>
      {children}
    </div>
  </dialog>
}

// ───────── messages and confirmations ─────────

interface Ask { title: string; body?: string; action: string; danger?: boolean }
interface Feedback {
  toast(message: string, bad?: boolean, undo?: () => void): void
  confirm(ask: Ask): Promise<boolean>
  /** Runs an action, shows any error, and returns whether it worked. */
  attempt(action: () => Promise<unknown>, done?: string, undo?: () => void): Promise<boolean>
}
const FeedbackContext = createContext<Feedback>(null!)
export const useFeedback = () => useContext(FeedbackContext)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<{ text: string; bad?: boolean; undo?: () => void; key: number } | null>(null)
  const [ask, setAsk] = useState<(Ask & { resolve(v: boolean): void }) | null>(null)
  const toast = useCallback((text: string, bad?: boolean, undo?: () => void) => setMessage({ text, bad, undo, key: Date.now() }), [])
  const confirm = useCallback((a: Ask) => new Promise<boolean>(resolve => setAsk({ ...a, resolve })), [])
  const attempt = useCallback(async (action: () => Promise<unknown>, done?: string, undo?: () => void) => {
    try { await action(); if (done) toast(done, false, undo); return true } catch (e) { toast(friendlyError(e), true); return false }
  }, [toast])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), message.bad || message.undo ? 8000 : 3000)
    return () => clearTimeout(t)
  }, [message])
  const answer = (v: boolean) => { ask?.resolve(v); setAsk(null) }
  const [value] = useState({ toast, confirm, attempt })
  return <FeedbackContext.Provider value={value}>
    {children}
    <div className="toasts" role="status" aria-live="polite">{message && <div key={message.key} className={message.bad ? 'toast bad' : 'toast'}>{message.text}{message.undo && <button onClick={() => { message.undo!(); setMessage(null) }}>Undo</button>}</div>}</div>
    {ask && <Modal title={ask.title} onClose={() => answer(false)}>
      {ask.body && <p>{ask.body}</p>}
      <div className="row end">
        <button className="btn" onClick={() => answer(false)}>Cancel</button>
        <button className={ask.danger ? 'btn danger' : 'btn primary'} autoFocus onClick={() => answer(true)}>{ask.action}</button>
      </div>
    </Modal>}
  </FeedbackContext.Provider>
}

/** Opens the phone's share sheet, or copies the text where there isn't one. */
export function useShare() {
  const { toast } = useFeedback()
  return async (text: string, url?: string) => {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ text, url }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
    }
    try { await navigator.clipboard.writeText([text, url].filter(Boolean).join(' ')); toast('Copied. Paste it in any chat.') }
    catch { toast('Could not copy automatically. Please copy the link from the address shown.', true) }
  }
}
