const pad = (n: number) => String(n).padStart(2, '0')
/** Today in the user's own time zone, as YYYY-MM-DD. */
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
/** Reads YYYY-MM-DD as a local date. `new Date(text)` would shift it a day in some zones. */
export const localDate = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d || 1) }
export const shortDate = (day: string) => localDate(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export const monthLabel = (day: string) => localDate(day.slice(0, 7) + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: s > 300 * 86400 ? 'numeric' : undefined })
}
/** "Today", "Yesterday" or the date, in the user's own time zone. */
export function dayLabel(iso: string) {
  const d = new Date(iso), days = Math.round((localDate(today()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 864e5)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}
