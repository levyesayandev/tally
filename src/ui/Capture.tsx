import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Camera, Image as Picture, Mic } from 'lucide-react'
import { today } from '../lib/dates'
import { shrink, toReceipt, type Receipt } from '../lib/receipt'
import { fromSimple, toUnderstood, type Understood } from '../lib/speech'
import { supabase } from '../lib/supabase'
import type { Id } from '../lib/types'
import { parseSpoken } from '../lib/voice'
import { friendlyError, useApp } from '../store'
import { Modal, useFeedback } from './ui'

/** Asks one of the server functions. Its own words explain what went wrong. */
async function ask(name: string, body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const { data, error } = await supabase.functions.invoke(name, { body, signal })
  if (error) throw new Error((await (error.context as Response | undefined)?.json?.().catch(() => null))?.error ?? (error.name === 'FunctionsFetchError' ? 'network' : 'That didn’t work right now. Try again in a moment.'))
  return data
}

// ───────── by voice ─────────

interface Recogniser extends EventTarget { lang: string; interimResults: boolean; start(): void; abort(): void; stop(): void }
const recogniser = () => { const w = window as unknown as Record<string, (new () => Recogniser) | undefined>; return w.SpeechRecognition ?? w.webkitSpeechRecognition }
const KEYBOARD = 'Tap the text box and use the microphone on your keyboard, or type.'

interface VoiceProps { people: Id[]; groupId: Id | null; currency: string; onFill(u: Understood, simple: boolean): void }
export function VoiceButton({ disabled, onFill, ...rest }: VoiceProps & { disabled: boolean }) {
  const [open, setOpen] = useState(false)
  return <><button type="button" className="btn" disabled={disabled} onClick={() => setOpen(true)}><Mic size={19} /> Speak</button>
    {open && <Speak {...rest} onClose={() => setOpen(false)} onFill={(u, simple) => { setOpen(false); onFill(u, simple) }} />}</>
}

function Speak({ people, groupId, currency, onFill, onClose }: VoiceProps & { onClose(): void }) {
  const { me, person, group, short } = useApp()
  const Recognition = useMemo(recogniser, [])
  const [text, setText] = useState(''), [listening, setListening] = useState(false), [note, setNote] = useState(Recognition ? '' : KEYBOARD)
  const current = useRef<Recogniser | null>(null), [busy, setBusy] = useState(false), stop = useRef<AbortController | null>(null)

  function listen() {
    if (!Recognition) return
    current.current?.abort()
    const r = new Recognition(); let heard = false
    current.current = r
    const mine = (f: (e: Event) => void) => (e: Event) => { if (current.current === r) f(e) }
    r.lang = /^en/i.test(navigator.language) ? navigator.language : 'en-US'; r.interimResults = true
    r.addEventListener('result', mine(e => { heard = true; setText([...(e as unknown as { results: Iterable<{ 0: { transcript: string } }> }).results].map(x => x[0].transcript).join(' ').replace(/\s+/g, ' ').trim()) }))
    r.addEventListener('error', mine(e => {
      const why = (e as unknown as { error: string }).error; if (why === 'aborted') return
      setListening(false); heard = true
      setNote(why === 'no-speech' ? 'I didn’t hear anything. Try again, or type.' : why === 'network' ? `Listening needs a connection. ${KEYBOARD}` : `Listening isn’t available here, or the microphone is blocked. ${KEYBOARD}`)
    }))
    r.addEventListener('end', mine(() => { setListening(false); if (!heard) setNote(`I didn’t catch that. Try again. ${KEYBOARD}`) }))
    setText(''); setNote(''); setListening(true)
    try { r.start() } catch { setListening(false); setNote(KEYBOARD) }
  }
  useEffect(() => { listen(); return () => { const r = current.current; current.current = null; r?.abort(); stop.current?.abort() } }, [])

  async function understand() {
    const r = current.current; current.current = null; r?.abort(); setListening(false); setNote(''); setBusy(true)
    const control = stop.current = new AbortController(), timer = setTimeout(() => control.abort('slow'), 30_000)
    // Only a first name and an initial leave the app, unless two people would look the same.
    const full = (p: Id) => person(p)?.name ?? '?', brief = people.map(p => p === me.id ? me.name.trim().split(/\s+/)[0] : short(p)), names = people.map((p, i) => brief.indexOf(brief[i]) !== brief.lastIndexOf(brief[i]) ? full(p) : brief[i])
    let read: Understood | null = null
    try { read = toUnderstood(await ask('read-speech', { text, people: names, currency, today: today() }, control.signal), people, currency, today()) } catch { /* the simple reading below takes over */ }
    clearTimeout(timer)
    if (control.signal.aborted && control.signal.reason !== 'slow') return // closed in the meantime
    const g = group(groupId)
    onFill(read ?? fromSimple(parseSpoken(text, { me: me.id, currency, today: today(), groups: g ? [g] : [], people: people.map(p => ({ id: p, name: full(p) })) }), people, me.id), !read)
  }
  const others = people.filter(p => p !== me.id).map(p => (person(p)?.name ?? '').split(' ')[0]), example = `Dinner 60, I paid. ${others[0] ?? 'Ben'} owes 25${others[1] ? `, ${others[1]} 15` : ''} and the rest is mine`
  return <Modal title="Say the expense" onClose={onClose}>
    {Recognition && <button type="button" disabled={busy} className={listening ? 'mic on' : 'mic'} aria-label={listening ? 'Stop listening' : 'Speak again'} onClick={() => listening ? current.current?.stop() : listen()}><Mic size={30} /></button>}
    <p className="center" role="status">{busy ? 'Working out who owes what…' : listening ? 'Listening…' : note || (text ? 'Check the words, then fill in the form.' : '')}</p>
    <textarea aria-label="What you said" rows={4} maxLength={1000} disabled={busy} placeholder={example} value={text} onChange={e => { const r = current.current; current.current = null; r?.abort(); setListening(false); setNote(''); setText(e.target.value) }} />
    <button type="button" className="btn primary wide" disabled={busy || !text.trim()} aria-busy={busy} onClick={understand}>{busy ? <><span className="spinner" aria-hidden /> One moment…</> : 'Fill in the form'}</button>
    <p className="muted small">Speak English. Your words and the first names here are sent to Google to be understood. Google may use them to improve its products, and people there may see them. Your browser may also send the recording to its maker.</p>
  </Modal>
}

// ───────── from a photo ─────────

/** Phones and tablets. A computer would only show the same file window twice. */
const handheld = () => matchMedia('(pointer: coarse)').matches
export function ScanButton({ onRead, currency, disabled }: { onRead(r: Receipt): void; currency: string; disabled: boolean }) {
  const { offline } = useApp(), { toast } = useFeedback()
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false)
  const album = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null), stop = useRef<AbortController | null>(null)
  const latest = useRef(onRead); latest.current = onRead // the form may have changed while the photo was being read
  useEffect(() => () => stop.current?.abort(), [])

  async function read(file: File) {
    const control = stop.current = new AbortController()
    setBusy(true)
    try {
      const image = await shrink(file)
      const data = await ask('read-receipt', { image }, control.signal)
      if (control.signal.aborted) return
      const receipt = toReceipt(data, currency, today())
      if (!receipt) throw new Error('No items were found. Try a sharper photo, with the whole receipt in view.')
      latest.current(receipt)
      toast(`${receipt.items.length === 1 ? '1 item' : `${receipt.items.length} items`} found. Mark who had what.`)
    } catch (e) { if (!control.signal.aborted) toast(friendlyError(e), true) } finally { if (stop.current === control) setBusy(false) }
  }
  const choose = (from: typeof album) => { setAsking(false); from.current!.value = ''; from.current!.click() }
  const picked = (e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) read(f) }
  return <>
    <button type="button" className="btn" disabled={disabled || busy || offline} aria-busy={busy} onClick={() => setAsking(true)}>{busy ? <><span className="spinner" aria-hidden /> Reading…</> : <><Camera size={19} /> Scan receipt</>}</button>
    <input ref={album} type="file" accept="image/*" hidden aria-label="Photo of the receipt" onChange={picked} />
    {/* Without "capture", many Android phones only offer the gallery. */}
    <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="New photo of the receipt" onChange={picked} />
    {busy && <span className="sr" role="status">Reading the receipt. This takes a few seconds.</span>}
    {asking && <Modal title="Scan a receipt" onClose={() => setAsking(false)}>
      <p>Get the whole receipt in the picture. Tally lists the items, and you mark who had what.</p>
      {handheld() && <button type="button" className="btn primary wide" onClick={() => choose(camera)}><Camera size={19} /> Take a photo</button>}
      <button type="button" className={handheld() ? 'btn wide' : 'btn primary wide'} onClick={() => choose(album)}><Picture size={19} /> Choose a picture</button>
      <p className="muted small">The photo is sent to Google to be read. Google may use it to improve its products, and people there may see it. Leave out anything personal, such as a name or card number. Tally doesn’t keep the photo.</p>
    </Modal>}
  </>
}
