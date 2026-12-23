import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_KEY as string | undefined

export const configured = Boolean(url && key)
// PKCE puts sign-in codes in ?code=, which leaves the #/route part of the address alone.
export const supabase = createClient(url || 'http://localhost', key || 'missing', { auth: { flowType: 'pkce' } })

/** Address of the app itself, without any route. */
export const appUrl = () => location.origin + location.pathname
export const inviteUrl = (token: string) => `${appUrl()}#/invite/${token}`
