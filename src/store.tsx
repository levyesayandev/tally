import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { del, get, set } from 'idb-keyval'
import { buildLedger, type Ledger } from './lib/balances'
import { loadRates, type Rates } from './lib/rates'
import { supabase } from './lib/supabase'
import type { Group, Id, Person, State } from './lib/types'

const USER = 'tally-user'
const POLL_MS = 20_000

// ───────── who is signed in ─────────

interface Auth { userId: string | null; loading: boolean; recovering: boolean; doneRecovering(): void; signOut(): Promise<void> }
const AuthContext = createContext<Auth>(null!)
export const useAuth = () => useContext(AuthContext)

export function AuthProvider({ children }: { children: ReactNode }) {
  // The last user is remembered separately, so the app can open offline
  // even when the sign-in token has expired and can't be renewed yet.
  const [userId, setUser] = useState<string | null>(() => localStorage.getItem(USER))
  const [loading, setLoading] = useState(!userId)
  const [recovering, setRecovering] = useState(false)

  useEffect(() => {
    const signedIn = (id: string | null) => {
      if (id) localStorage.setItem(USER, id); else localStorage.removeItem(USER)
      setUser(id); setLoading(false)
    }
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
      if (session) signedIn(session.user.id)
      else if (event === 'SIGNED_OUT') signedIn(null)
    })
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (session) signedIn(session.user.id)
      else if (error?.name === 'AuthRetryableFetchError') setLoading(false) // no connection: keep the remembered user
      else signedIn(null)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const signOut = useCallback(async () => {
    const id = localStorage.getItem(USER)
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    localStorage.removeItem(USER)
    if (id) await del(`state:${id}`).catch(() => {})
    setUser(null)
  }, [])

  const value = useMemo(() => ({ userId, loading, recovering, doneRecovering: () => setRecovering(false), signOut }), [userId, loading, recovering, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// ───────── shared data ─────────

export interface App {
  state: State; ledger: Ledger; me: Person; rates: Rates | null
  offline: boolean; savedAt: number | null
  person(id: Id | null | undefined): Person | undefined
  /** "You" for myself, otherwise their name. */
  name(id: Id | null | undefined): string
  /** "Cara M.", for rows where an amount has to stay visible. */
  short(id: Id | null | undefined): string
  group(id: Id | null | undefined): Group | undefined
  /** Friends plus everyone I share a group with. */
  friends: Person[]
  /** Runs a database function and then reloads the data. */
  call<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>
}
const AppContext = createContext<App>(null!)
export const useApp = () => useContext(AppContext)

const NETWORK = /fetch|network|load failed|timed? ?out|connection/i

export function friendlyError(e: unknown): string {
  const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e)
  if (NETWORK.test(message)) return 'Could not reach the server. Check your connection and try again.'
  if (/check constraint|invalid input syntax|not-null/.test(message)) return 'Some of the details are not valid. Please check them and try again.'
  return message
}

export function DataProvider({ userId, children, fallback }: { userId: string; children: ReactNode; fallback(error: string | null, retry: () => void): ReactNode }) {
  const { signOut } = useAuth()
  const [data, setData] = useState<{ state: State; savedAt: number } | null>(null)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [error, setError] = useState<string | null>(null)
  const [rates, setRates] = useState<Rates | null>(null)
  const version = useRef(-1)
  const latestRequest = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++latestRequest.current
    const { data: state, error } = await supabase.rpc('get_state')
    if (request !== latestRequest.current) return // a newer request will deliver fresher data
    if (error) {
      if (/sign in again/.test(error.message)) return signOut()
      setOffline(NETWORK.test(error.message)); setError(friendlyError(error))
      return
    }
    const next = { state: state as State, savedAt: Date.now() }
    version.current = next.state.version
    setData(next); setError(null); setOffline(false)
    set(`state:${userId}`, next).catch(() => {}) // private browsing may refuse; the app still works
  }, [userId, signOut])

  useEffect(() => {
    let stopped = false
    // Show the saved copy at once, then replace it with fresh data.
    get<{ state: State; savedAt: number }>(`state:${userId}`).catch(() => undefined).then(saved => { if (saved && !stopped) setData(d => d ?? saved) })
    refresh()
    loadRates().then(r => { if (!stopped) setRates(r) })

    const check = async () => {
      if (document.hidden) return
      const { data: latest, error } = await supabase.rpc('latest_change')
      if (stopped) return
      if (error) { if (NETWORK.test(error.message)) setOffline(true); return }
      setOffline(false)
      if (Number(latest) !== version.current) refresh()
    }
    const wentOffline = () => setOffline(true)
    const timer = setInterval(check, POLL_MS)
    document.addEventListener('visibilitychange', check)
    addEventListener('online', check); addEventListener('offline', wentOffline)
    return () => {
      stopped = true; clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      removeEventListener('online', check); removeEventListener('offline', wentOffline)
    }
  }, [userId, refresh])

  const call = useCallback(async <T,>(fn: string, args?: Record<string, unknown>): Promise<T> => {
    const { data, error } = await supabase.rpc(fn, args)
    if (error) throw new Error(friendlyError(error))
    await refresh()
    return data as T
  }, [refresh])

  const value = useMemo<App | null>(() => {
    if (!data) return null
    const { state } = data
    const people = new Map(state.people.map(p => [p.id, p])), groups = new Map(state.groups.map(g => [g.id, g]))
    const friendIds = new Set([...state.friends, ...state.groups.flatMap(g => g.members)]); friendIds.delete(state.me)
    const name = (id: Id | null | undefined) => id === state.me ? 'You' : people.get(id ?? '')?.name ?? 'Someone'
    return {
      state, ledger: buildLedger(state), me: people.get(state.me)!, rates, offline, savedAt: data.savedAt, call,
      person: id => people.get(id ?? ''),
      name,
      short: id => { const [first, ...rest] = name(id).trim().split(/\s+/); return rest.length ? `${first} ${[...rest.at(-1)!][0]}.` : first },
      group: id => groups.get(id ?? ''),
      friends: [...friendIds].map(id => people.get(id)!).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)),
    }
  }, [data, rates, offline, call])

  if (!value) return fallback(error, refresh)
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
