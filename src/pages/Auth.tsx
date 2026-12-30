import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { appUrl, supabase } from '../lib/supabase'
import { Field, useFeedback } from '../ui/ui'
import { friendlyError, useAuth } from '../store'

export interface Invite { kind: 'friend' | 'group'; name: string; inviter: string | null; own?: boolean; member?: boolean; group_id?: string; placeholders?: { id: string; name: string }[] }

export const Logo = () => <span className="logo"><svg viewBox="100 130 312 252" width="34" height="28" aria-hidden><g strokeWidth="32" strokeLinecap="round" fill="none"><path stroke="currentColor" d="M166 156v200M226 156v200M286 156v200M346 156v200" /><path stroke="var(--slash)" d="M122 316 390 196" /></g></svg>Tally</span>

/** Full-screen background for everything outside the signed-in app. */
export const Pine = ({ children }: { children: ReactNode }) => <div className="auth-bg"><main className="auth">{children}</main></div>

export function AuthPage({ invite }: { invite: Invite | null }) {
  const [mode, setMode] = useState<'in' | 'up' | 'forgot'>('in')
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [info, setInfo] = useState('')
  useEffect(() => { if (invite) { setMode('up'); if (invite.kind === 'friend') setName(n => n || invite.name) } }, [invite])
  const go = (m: typeof mode) => { setMode(m); setError(''); setInfo('') }

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setInfo('')
    try {
      if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl() })
        if (error) throw error
        setInfo('If that address has an account, a reset link is on its way. Open it in this same browser.')
      } else if (mode === 'up') {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { name: name.trim() }, emailRedirectTo: appUrl() } })
        if (error) throw error
        if (!data.session) setInfo('Almost done. Open the link we sent to your email, then come back and sign in.')
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      }
    } catch (e) { setError(/invalid login/i.test((e as Error).message) ? 'That email and password don’t match.' : friendlyError(e)) } finally { setBusy(false) }
  }

  return <Pine>
    <Logo />
    {invite ? <h1>{invite.inviter ?? 'A friend'} invited you to {invite.kind === 'group' ? `“${invite.name}”` : 'share expenses'}</h1>
      : <h1>{mode === 'up' ? 'Create your account' : mode === 'forgot' ? 'Reset your password' : 'Share expenses, stay even'}</h1>}
    <form onSubmit={submit} className="card stack">
      {mode === 'up' && <Field label="Your name" id="name"><input id="name" autoComplete="name" required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></Field>}
      <Field label="Email" id="email"><input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></Field>
      {mode !== 'forgot' && <Field label="Password" id="password" hint={mode === 'up' ? 'At least 8 characters' : undefined}>
        <input id="password" type="password" autoComplete={mode === 'up' ? 'new-password' : 'current-password'} required minLength={mode === 'up' ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} /></Field>}
      {error && <p className="error" role="alert">{error}</p>}{info && <p className="notice" role="status">{info}</p>}
      <button className="btn primary wide" disabled={busy}>{busy ? 'One moment…' : mode === 'up' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}</button>
      {mode === 'in' && <button type="button" className="link" onClick={() => go('forgot')}>Forgot password?</button>}
    </form>
    <p>{mode === 'in' ? <>New here? <button className="link" onClick={() => go('up')}>Create an account</button></> : <>Already have an account? <button className="link" onClick={() => go('in')}>Sign in</button></>}</p>
  </Pine>
}

export function NewPassword() {
  const { doneRecovering } = useAuth(), { attempt } = useFeedback()
  const [password, setPassword] = useState('')
  return <Pine><Logo /><h1>Choose a new password</h1>
    <form className="card stack" onSubmit={async e => {
      e.preventDefault()
      if (await attempt(async () => { const { error } = await supabase.auth.updateUser({ password }); if (error) throw error }, 'Password changed')) doneRecovering()
    }}>
      <Field label="New password" id="new" hint="At least 8 characters"><input id="new" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></Field>
      <button className="btn primary wide">Save password</button>
    </form></Pine>
}
