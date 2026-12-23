import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, House, Plane, Heart, Users, X } from 'lucide-react'
import type { Amounts } from '../lib/balances'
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

/** Adds up several currencies in the user's own one, when rates are available. */
export function Estimate({ amounts }: { amounts: Amounts }) {
  const { rates, me } = useApp()
  if (Object.keys(amounts).length < 2) return null
  let total = 0
  for (const [c, v] of Object.entries(amounts)) {
    const x = convert(Math.abs(v), c, me.currency, rates)
    if (x === null) return null
    total += v < 0 ? -x : x
  }
  return <p className="muted small">About {format(Math.abs(total), me.currency)} {total < 0 ? 'to pay' : 'to get back'} in total, at today’s rates</p>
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
      {actions && <div className="row head-actions">{actions}</div>}
    </header>
    {children}
  </>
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
  toast(message: string, bad?: boolean): void
  confirm(ask: Ask): Promise<boolean>
  /** Runs an action, shows any error, and returns whether it worked. */
  attempt(action: () => Promise<unknown>, done?: string): Promise<boolean>
}
const FeedbackContext = createContext<Feedback>(null!)
export const useFeedback = () => useContext(FeedbackContext)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<{ text: string; bad?: boolean; key: number } | null>(null)
  const [ask, setAsk] = useState<(Ask & { resolve(v: boolean): void }) | null>(null)
  const toast = useCallback((text: string, bad?: boolean) => setMessage({ text, bad, key: Date.now() }), [])
  const confirm = useCallback((a: Ask) => new Promise<boolean>(resolve => setAsk({ ...a, resolve })), [])
  const attempt = useCallback(async (action: () => Promise<unknown>, done?: string) => {
    try { await action(); if (done) toast(done); return true } catch (e) { toast(friendlyError(e), true); return false }
  }, [toast])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), message.bad ? 7000 : 3000)
    return () => clearTimeout(t)
  }, [message])
  const answer = (v: boolean) => { ask?.resolve(v); setAsk(null) }
  const [value] = useState({ toast, confirm, attempt })
  return <FeedbackContext.Provider value={value}>
    {children}
    <div className="toasts" role="status" aria-live="polite">{message && <div key={message.key} className={message.bad ? 'toast bad' : 'toast'}>{message.text}</div>}</div>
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
