import { useEffect, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react'
import { axis, type Bucket } from '../lib/analytics'
import { SECTIONS } from '../lib/categories'
import { compact, format } from '../lib/money'

const still = () => document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches

/** Lets a total glide to its new value when something is checked or unchecked. */
export function useGlide(target: number) {
  const [shown, setShown] = useState(target), current = useRef(target)
  useEffect(() => {
    const from = current.current, start = performance.now()
    const set = (v: number) => { current.current = v; setShown(v) }
    if (from === target) return
    if (still()) return set(target)
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / 380)
      set(t === 1 ? target : Math.round(from + (target - from) * (1 - (1 - t) ** 3)))
      if (t < 1) frame = requestAnimationFrame(step)
    })
    // Frames stop in a hidden tab. The right number must still end up on screen.
    const end = setTimeout(() => { cancelAnimationFrame(frame); set(target) }, 600)
    return () => { cancelAnimationFrame(frame); clearTimeout(end) }
  }, [target])
  return shown
}

/** A checkbox that can also be half-checked. */
export function Check({ some, ...rest }: { some?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current!.indeterminate = Boolean(some) }, [some, rest.checked])
  return <input ref={ref} type="checkbox" {...rest} />
}

/** Spending over time. Each bar is split by section; pointing at, tapping or focusing one shows its details. */
export function Trend({ bars, currency, label }: { bars: Bucket[]; currency: string; label: string }) {
  const [at, setAt] = useState<number | null>(null), plot = useRef<HTMLDivElement>(null)
  const ticks = axis(Math.max(...bars.map(b => b.total))), max = ticks.at(-1)! || 1, every = Math.ceil(bars.length / 7)
  const active = at === null ? null : bars[at], place = at === null ? 0 : (at + .5) / bars.length * 100
  const move = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!by) return
    e.preventDefault()
    const next = Math.max(0, Math.min(bars.length - 1, (at ?? 0) + by))
    plot.current!.querySelectorAll('button')[next].focus()
  }
  return <div className="trend" role="group" aria-label={label}>
    <div className="trend-y" aria-hidden>{ticks.map(t => <span key={t} style={{ bottom: `${t / max * 100}%` }}>{compact(t, currency)}</span>)}</div>
    <div className="trend-plot" ref={plot} onPointerLeave={() => setAt(null)} onKeyDown={move}>
      {ticks.map(t => <i key={t} className="grid-line" style={{ bottom: `${t / max * 100}%` }} />)}
      <div className="trend-bars">{bars.map((b, i) => <button type="button" key={b.from} className={at === i ? 'on' : ''} tabIndex={i === (at ?? 0) ? 0 : -1} aria-label={`${b.long}: ${format(b.total, currency)}`}
        onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)}>
        <span className="trend-stack" style={{ height: `${b.total / max * 100}%` }}>{SECTIONS.map(s => b.parts[s.name] ? <span key={s.name} style={{ flexGrow: b.parts[s.name], background: s.color }} /> : null)}</span>
      </button>)}</div>
      {active && <div className="tip" style={{ left: `${place}%`, translate: `-${place}%` }}><b>{format(active.total, currency)}</b><small>{active.long}</small>
        {SECTIONS.map(s => active.parts[s.name] ? <span key={s.name}><i style={{ background: s.color }} /><b>{format(active.parts[s.name], currency)}</b> {s.name}</span> : null)}</div>}
    </div>
    <div className="trend-x" aria-hidden>{bars.map((b, i) => <span key={b.from}>{i % every === 0 && <small>{b.label}</small>}</span>)}</div>
  </div>
}

/** Small bars without axes, for a card that links to the full chart. The last one is the current month. */
export function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values, 1)
  return <span className="spark" aria-hidden>{values.map((v, i) => <i key={i} style={{ height: `${Math.max(4, v / max * 100)}%` }} />)}</span>
}
