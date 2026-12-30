import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { HashRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { Bell, ChartPie, House, Plus, Users } from 'lucide-react'
import { ago } from './lib/dates'
import { configured, supabase } from './lib/supabase'
import { AuthProvider, DataProvider, useApp, useAuth } from './store'
import { Avatar, FeedbackProvider, GroupIcon } from './ui/ui'
import { AuthPage, Logo, NewPassword, Pine, type Invite } from './pages/Auth'
import { InvitePage, PENDING } from './pages/Invite'
import { DirectPage, GroupPage, GroupSettingsPage, GroupsPage, NewGroupPage } from './pages/Groups'
import { FriendPage, FriendsPage, NewFriendPage } from './pages/Friends'
import { EditExpensePage, ExpenseForm } from './pages/ExpenseForm'
import { SettleForm } from './pages/Settle'
import { ExpensePage } from './pages/Expense'
import { AccountPage, ActivityPage, InsightsPage, SearchPage, useUnread } from './pages/More'

/** New pages open at the top; going back returns to where you were. */
function useScrollMemory() {
  const { key, pathname } = useLocation(), type = useNavigationType(), saved = useRef(new Map<string, number>()), last = useRef(pathname)
  useLayoutEffect(() => {
    history.scrollRestoration = 'manual'
    if (type === 'POP') scrollTo(0, saved.current.get(key) ?? 0)
    else if (last.current !== pathname) scrollTo(0, 0)
    last.current = pathname
    const save = () => { saved.current.set(key, scrollY) }
    addEventListener('scroll', save, { passive: true })
    return () => removeEventListener('scroll', save)
  }, [key, pathname, type])
}

function Shell({ children }: { children: ReactNode }) {
  const { offline, savedAt, state, me } = useApp(), unread = useUnread(), { pathname } = useLocation(), navigate = useNavigate()
  useScrollMemory()
  // Adding from a group or friend starts with them already chosen.
  const [, kind, id] = pathname.match(/^\/(groups|friends)\/([0-9a-f-]{36})/) ?? []
  const add = `/expenses/new${id ? `?${kind === 'groups' ? 'group' : 'friend'}=${id}` : ''}`
  const inForm = /^\/(expenses\/new|settle|invite|groups\/new|friends\/new)|\/edit$/.test(pathname)
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || inForm || document.querySelector('dialog[open]') || (e.target as HTMLElement).closest('input, select, textarea')) return
      if (e.key === 'n') { e.preventDefault(); navigate(add) } else if (e.key === '/') { e.preventDefault(); navigate('/search') }
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  }, [add, inForm, navigate])
  const tab = (to: string, label: string, Icon: typeof Users, badge = 0, end = false) => <NavLink to={to} end={end}><span className="nav-icon"><Icon aria-hidden />{badge > 0 && <span className="badge">{badge > 99 ? '99+' : badge}<span className="sr"> new</span></span>}</span>{label}</NavLink>
  return <div className={inForm ? 'shell in-form' : 'shell'}>
    <nav className="nav" aria-label="Main"><Link to="/groups" className="brand"><Logo /></Link>
      {tab('/groups', 'Home', House, 0, true)}{tab('/insights', 'Insights', ChartPie)}<Link to={add} className="add" aria-label="Add an expense"><Plus aria-hidden /><span>Add expense</span><kbd aria-hidden>N</kbd></Link>{tab('/friends', 'Friends', Users)}{tab('/activity', 'Activity', Bell, unread)}
      <div className="side groups">{state.groups.length > 0 && <p>Groups</p>}{state.groups.slice(0, 7).map(g => <NavLink key={g.id} to={`/groups/${g.id}`}><GroupIcon type={g.type} size={30} /><span className="clip">{g.name}</span></NavLink>)}</div>
      <div className="side"><NavLink to="/account"><Avatar person={me} size={30} /><span className="clip">{me.name}</span></NavLink></div></nav>
    <main className={/^\/(groups|insights)$/.test(pathname) ? 'content wide' : 'content'}>{offline && <p className="offline" role="status">You’re offline. Showing what was saved {savedAt ? ago(new Date(savedAt).toISOString()) : 'earlier'}.</p>}<div className="page" key={pathname}>{children}</div></main>
  </div>
}

function SignedIn() {
  const pending = localStorage.getItem(PENDING), { pathname } = useLocation()
  if (pending && !pathname.startsWith('/invite/')) return <Navigate to={`/invite/${pending}`} replace />
  return <Shell><Routes>
    <Route path="/groups" element={<GroupsPage />} /><Route path="/groups/new" element={<NewGroupPage />} />
    <Route path="/groups/:id" element={<GroupPage />} /><Route path="/groups/:id/settings" element={<GroupSettingsPage />} />
    <Route path="/direct" element={<DirectPage />} />
    <Route path="/friends" element={<FriendsPage />} /><Route path="/friends/new" element={<NewFriendPage />} /><Route path="/friends/:id" element={<FriendPage />} />
    <Route path="/expenses/new" element={<ExpenseForm />} /><Route path="/expenses/:id" element={<ExpensePage />} /><Route path="/expenses/:id/edit" element={<EditExpensePage />} />
    <Route path="/settle" element={<SettleForm />} /><Route path="/activity" element={<ActivityPage />} /><Route path="/search" element={<SearchPage />} />
    <Route path="/insights" element={<InsightsPage />} /><Route path="/charts" element={<Navigate to="/insights" replace />} /><Route path="/account" element={<AccountPage />} /><Route path="/invite/:token" element={<InvitePage />} />
    <Route path="*" element={<Navigate to="/groups" replace />} />
  </Routes></Shell>
}

function Root() {
  const { userId, loading, recovering } = useAuth(), { pathname } = useLocation()
  const token = pathname.match(/^\/invite\/([0-9a-f-]{36})$/)?.[1]
  const [invite, setInvite] = useState<Invite | null>(null)
  useEffect(() => {
    if (loading || userId || !token) return
    localStorage.setItem(PENDING, token) // survives an email confirmation in another tab
    supabase.rpc('preview_invite', { p_token: token }).then(({ data }) => setInvite(data as Invite | null))
  }, [token, userId, loading])

  if (loading) return <Pine><Logo /></Pine>
  if (!userId) return <AuthPage invite={invite} />
  if (recovering) return <NewPassword />
  return <DataProvider key={userId} userId={userId} fallback={(error, retry) => error ? <Pine><Logo /><p className="error">{error}</p><button className="btn" onClick={retry}>Try again</button></Pine>
    : <main className="bones" aria-busy="true"><span className="sr" role="status">Loading your expenses</span>{[190, 96, 220, 160].map(h => <i key={h} style={{ height: h }} />)}</main>}><SignedIn /></DataProvider>
}

const Setup = () => <Pine><Logo /><h1>One step left</h1><div className="card stack"><p>This copy isn’t connected to a database yet.</p><p>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_KEY</code>, then build again. The README walks through it.</p></div></Pine>

/** Shows a way out instead of a blank page if something unexpected breaks. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <Pine><Logo /><h1>Something went wrong</h1><p>Your saved expenses are safe. Reload the page to continue.</p>
      <button className="btn primary" onClick={() => { location.hash = '#/groups'; location.reload() }}>Reload</button></Pine>
  }
}

export function App() {
  if (!configured) return <Setup />
  return <ErrorBoundary><HashRouter><FeedbackProvider><AuthProvider><Root /></AuthProvider></FeedbackProvider></HashRouter></ErrorBoundary>
}
