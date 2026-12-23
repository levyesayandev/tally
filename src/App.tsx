import { Component, useEffect, useState, type ReactNode } from 'react'
import { HashRouter, Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { Bell, CircleUser, Plus, User, Users } from 'lucide-react'
import { ago } from './lib/dates'
import { configured, supabase } from './lib/supabase'
import { AuthProvider, DataProvider, useApp, useAuth } from './store'
import { FeedbackProvider } from './ui/ui'
import { AuthPage, Logo, NewPassword, type Invite } from './pages/Auth'
import { InvitePage, PENDING } from './pages/Invite'
import { DirectPage, GroupPage, GroupSettingsPage, GroupsPage, NewGroupPage } from './pages/Groups'
import { FriendPage, FriendsPage, NewFriendPage } from './pages/Friends'
import { EditExpensePage, ExpenseForm } from './pages/ExpenseForm'
import { SettleForm } from './pages/Settle'
import { ExpensePage } from './pages/Expense'
import { AccountPage, ActivityPage, ChartsPage, SearchPage, useUnread } from './pages/More'

function Shell({ children }: { children: ReactNode }) {
  const { offline, savedAt } = useApp(), unread = useUnread(), { pathname } = useLocation()
  useEffect(() => { scrollTo(0, 0) }, [pathname])
  // Adding from a group or friend starts with them already chosen.
  const [, kind, id] = pathname.match(/^\/(groups|friends)\/([0-9a-f-]{36})/) ?? []
  const add = `/expenses/new${id ? `?${kind === 'groups' ? 'group' : 'friend'}=${id}` : ''}`
  const inForm = /^\/(expenses\/new|settle|invite|groups\/new|friends\/new)|\/edit$/.test(pathname)
  const tab = (to: string, label: string, Icon: typeof Users, badge = 0) => <NavLink to={to}><span className="nav-icon"><Icon aria-hidden />{badge > 0 && <span className="badge">{badge > 99 ? '99+' : badge}<span className="sr"> new</span></span>}</span>{label}</NavLink>
  return <div className={inForm ? 'shell in-form' : 'shell'}>
    <nav className="nav" aria-label="Main"><Link to="/groups" className="brand"><Logo /></Link>
      {tab('/groups', 'Groups', Users)}{tab('/friends', 'Friends', User)}<Link to={add} className="add" aria-label="Add an expense"><Plus aria-hidden /><span>Add expense</span></Link>{tab('/activity', 'Activity', Bell, unread)}{tab('/account', 'Account', CircleUser)}</nav>
    <main className="content">{offline && <p className="offline" role="status">You’re offline. Showing what was saved {savedAt ? ago(new Date(savedAt).toISOString()) : 'earlier'}.</p>}{children}</main>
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
    <Route path="/charts" element={<ChartsPage />} /><Route path="/account" element={<AccountPage />} /><Route path="/invite/:token" element={<InvitePage />} />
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

  if (loading) return <main className="auth"><Logo /></main>
  if (!userId) return <AuthPage invite={invite} />
  if (recovering) return <NewPassword />
  return <DataProvider key={userId} userId={userId} fallback={(error, retry) => <main className="auth"><Logo />{error ? <><p className="error">{error}</p><button className="btn" onClick={retry}>Try again</button></> : <p className="muted">Loading your expenses…</p>}</main>}><SignedIn /></DataProvider>
}

const Setup = () => <main className="auth"><Logo /><h1>One step left</h1><div className="card stack"><p>This copy isn’t connected to a database yet.</p><p>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_KEY</code>, then build again. The README walks through it.</p></div></main>

/** Shows a way out instead of a blank page if something unexpected breaks. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <main className="auth"><Logo /><h1>Something went wrong</h1><p>Your saved expenses are safe. Reload the page to continue.</p>
      <button className="btn primary" onClick={() => { location.hash = '#/groups'; location.reload() }}>Reload</button></main>
  }
}

export function App() {
  if (!configured) return <Setup />
  return <ErrorBoundary><HashRouter><FeedbackProvider><AuthProvider><Root /></AuthProvider></FeedbackProvider></HashRouter></ErrorBoundary>
}
