import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Empty, Page, useFeedback } from '../ui/ui'
import { friendlyError, useApp } from '../store'
import type { Invite } from './Auth'

export const PENDING = 'tally-invite'

export function InvitePage() {
  const { token } = useParams(), { call, me } = useApp(), { attempt } = useFeedback(), navigate = useNavigate()
  const [invite, setInvite] = useState<Invite | null | undefined>(), [error, setError] = useState('')
  const [claim, setClaim] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    localStorage.removeItem(PENDING)
    supabase.rpc('preview_invite', { p_token: token }).then(({ data, error }) => { if (error) setError(friendlyError(error)); setInvite(data as Invite | null) })
  }, [token])

  if (error) return <Page title="Invite" back="/groups"><p className="error">{error}</p></Page>
  if (invite === undefined) return <Page title="Invite"><p className="muted pad">Opening invite…</p></Page>
  if (!invite) return <Page title="Invite" back="/groups"><Empty title="This link no longer works"><p>It may have been used already or replaced. Ask your friend for a new one.</p></Empty></Page>
  if (invite.own) return <Page title="Invite" back="/friends"><Empty title={`This link is for ${invite.name}`}><p>Send it to them. When they open it and sign in, your shared expenses will appear on their side.</p></Empty></Page>
  if (invite.member) return <Page title={invite.name} back="/groups"><Empty title="You’re already in this group"><Link className="btn primary" to={`/groups/${invite.group_id}`}>Open the group</Link></Empty></Page>

  const accept = async () => {
    setBusy(true)
    let group: string | null = null
    if (await attempt(async () => { group = await call('accept_invite', { p_token: token, p_claim: claim || null }) })) navigate(group ? `/groups/${group}` : '/friends', { replace: true })
    else setBusy(false)
  }
  return <Page title={invite.kind === 'group' ? `Join “${invite.name}”` : `Connect with ${invite.inviter ?? 'your friend'}`} back="/groups">
    <div className="card stack">
      <p>{invite.kind === 'group' ? `${invite.inviter ?? 'A friend'} invited you to this group. You’ll see all its expenses.`
        : `${invite.inviter ?? 'Your friend'} added you as “${invite.name}”. Any expenses already shared with that name will move to your account.`}</p>
      {invite.placeholders?.length ? <fieldset className="choices"><legend>Are you already listed?</legend>
        {invite.placeholders.map(p => <label key={p.id}><input type="radio" name="claim" checked={claim === p.id} onChange={() => setClaim(p.id)} />Yes, I’m {p.name}</label>)}
        <label><input type="radio" name="claim" checked={!claim} onChange={() => setClaim('')} />No, add me as {me.name}</label>
      </fieldset> : null}
      <button className="btn primary wide" disabled={busy} onClick={accept}>{invite.kind === 'group' ? 'Join group' : 'Accept'}</button>
    </div>
  </Page>
}
