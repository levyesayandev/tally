import { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Mic } from 'lucide-react'
import { today } from '../lib/dates'
import { format, parseMoney } from '../lib/money'
import { shrink, toReceipt, type Receipt } from '../lib/receipt'
import { supabase } from '../lib/supabase'
import { parseSpoken, type Spoken } from '../lib/voice'
import { friendlyError, useApp } from '../store'
import { Modal, useFeedback } from './ui'

// ───────── by voice ─────────

interface Recogniser extends EventTarget { lang: string; interimResults: boolean; start(): void; abort(): void; stop(): void }
const recogniser = () => { const w = window as unknown as Record<string, (new () => Recogniser) | undefined>; return w.SpeechRecognition ?? w.webkitSpeechRecognition }
const KEYBOARD = 'Tap the text box and use the microphone on your keyboard, or type.'

export function VoiceButton({ onFill, currency }: { onFill(s: Spoken): void; currency: string }) {
  const [open, setOpen] = useState(false)
  return <><button type="button" className="btn" onClick={() => setOpen(true)}><Mic size={19} /> Speak</button>
    {open && <Speak currency={currency} onClose={() => setOpen(false)} onFill={s => { setOpen(false); onFill(s) }} />}</>
}

function Speak({ onFill, onClose, currency }: { onFill(s: Spoken): void; onClose(): void; currency: string }) {
  const { me, friends, state, name } = useApp()
  const Recognition = useMemo(recogniser, [])
  const [text, setText] = useState(''), [listening, setListening] = useState(false), [note, setNote] = useState(Recognition ? '' : KEYBOARD)
  const current = useRef<Recogniser | null>(null)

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
  useEffect(() => { listen(); return () => { const r = current.current; current.current = null; r?.abort() } }, [])

  const spoken = useMemo(() => parseSpoken(text, { me: me.id, currency, today: today(), groups: state.groups, people: [me, ...friends] }), [text, me, currency, state.groups, friends])
  const amount = spoken.amount ? parseMoney(spoken.amount, spoken.currency ?? currency) : null
  const facts: [string, string][] = [
    ['Amount', amount ? format(amount, spoken.currency ?? currency) : ''], ['For', spoken.description],
    ['With', [spoken.group && state.groups.find(g => g.id === spoken.group)?.name, ...spoken.people.map(name)].filter(Boolean).join(', ')],
    ['Paid by', spoken.payer ? name(spoken.payer) : ''], ['Owes all of it', spoken.full ? name(spoken.full) : ''], ['Date', spoken.date ?? ''],
  ]
  return <Modal title="Say the expense" onClose={onClose}>
    {Recognition && <button type="button" className={listening ? 'mic on' : 'mic'} aria-label={listening ? 'Stop listening' : 'Speak again'} onClick={() => listening ? current.current?.stop() : listen()}><Mic size={30} /></button>}
    <p className="center" role="status">{listening ? 'Listening…' : note || (text ? 'Check it, then fill in the form.' : '')}</p>
    <textarea aria-label="What you said" rows={3} maxLength={500} placeholder="Dinner 45 dollars with Ben, I paid" value={text} onChange={e => { const r = current.current; current.current = null; r?.abort(); setListening(false); setNote(''); setText(e.target.value) }} />
    {text.trim() && <dl className="facts">{facts.filter(f => f[1]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    <button type="button" className="btn primary wide" disabled={!amount && !spoken.description} onClick={() => onFill(spoken)}>Fill in the form</button>
    <p className="muted small">Works in English. To turn speech into text, your browser may send the recording to its maker, such as Google or Apple.</p>
  </Modal>
}

// ───────── from a photo ─────────

const AGREED = 'tally-receipt-photos'
export function ScanButton({ onRead, currency }: { onRead(r: Receipt): void; currency: string }) {
  const { offline } = useApp(), { toast } = useFeedback()
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null), stop = useRef<AbortController | null>(null)
  const latest = useRef(onRead); latest.current = onRead // the form may have changed while the photo was being read
  useEffect(() => () => stop.current?.abort(), [])

  async function read(file: File) {
    const control = stop.current = new AbortController()
    setBusy(true)
    try {
      const image = await shrink(file)
      const { data, error } = await supabase.functions.invoke('read-receipt', { body: { image }, signal: control.signal })
      if (control.signal.aborted) return
      if (error) throw new Error((await (error.context as Response | undefined)?.json?.().catch(() => null))?.error ?? (error.name === 'FunctionsFetchError' ? 'network' : 'The receipt could not be read right now. Try again in a moment.'))
      const receipt = toReceipt(data, currency, today())
      if (!receipt) throw new Error('No items were found. Try a sharper photo, with the whole receipt in view.')
      latest.current(receipt)
      toast(`${receipt.items.length === 1 ? '1 item' : `${receipt.items.length} items`} found. Mark who had what.`)
    } catch (e) { if (!control.signal.aborted) toast(friendlyError(e), true) } finally { if (stop.current === control) setBusy(false) }
  }
  const choose = () => { input.current!.value = ''; input.current!.click() }
  return <>
    <button type="button" className="btn" disabled={busy || offline} aria-busy={busy} onClick={() => localStorage.getItem(AGREED) ? choose() : setAsking(true)}>{busy ? <><span className="spinner" aria-hidden /> Reading…</> : <><Camera size={19} /> Scan receipt</>}</button>
    <input ref={input} type="file" accept="image/*" hidden aria-label="Photo of the receipt" onChange={e => { const f = e.target.files?.[0]; if (f) read(f) }} />
    {busy && <span className="sr" role="status">Reading the receipt. This takes a few seconds.</span>}
    {asking && <Modal title="Scan a receipt" onClose={() => setAsking(false)}>
      <p>Take a photo of the whole receipt. Tally lists the items, and you mark who had what.</p>
      <p className="notice">The photo is sent to Google to be read. Google may use it to improve its products, and people there may see it. Leave out anything personal, such as a name or card number. Tally doesn’t keep the photo.</p>
      <button type="button" className="btn primary wide" onClick={() => { localStorage.setItem(AGREED, '1'); setAsking(false); choose() }}>Agree and choose a photo</button>
    </Modal>}
  </>
}
