import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronDown, Download, RotateCcw } from 'lucide-react'
import {
  addMonths, byCategory, byPerson, change, comparable, daysIn, NOTHING, onlyCategory, PERIODS, resolvePeriod, setCategory, stepFor, sum, timeline, toEntries, toggleExpense, within,
  type CategoryRow, type Entry, type LeftOut, type Measure, type PeriodId, type Range,
} from '../lib/analytics'
import { category, SECTIONS, sectionColor } from '../lib/categories'
import { download, toCsv } from '../lib/csv'
import { shortDate, today } from '../lib/dates'
import { groupBy } from '../lib/groupBy'
import { format } from '../lib/money'
import { convert } from '../lib/rates'
import type { Expense, Group } from '../lib/types'
import { useApp } from '../store'
import { Check, Trend, useGlide } from './charts'
import { Avatar, CategoryTile, Empty, GroupIcon } from './ui'

interface Choices { period: PeriodId | null; custom: Range; measure: Measure; currency: string; group: string; out: LeftOut }
/** Every currency, added up in one at today's rates. */
const ALL = '*'

/** Remembers the choices on this device, for each person and each group. */
function useChoices(key: string, initial: Choices) {
  const [value, setValue] = useState<Choices>(() => { try { return { ...initial, ...JSON.parse(localStorage.getItem(key) ?? '{}') } } catch { return initial } })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(value)) }, [key, value])
  return [value, (part: Partial<Choices>) => setValue(v => ({ ...v, ...part }))] as const
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** Totals and charts over whatever is checked. In a group it starts with everyone's spending, elsewhere with my share. */
export function Insights({ expenses: scope, inGroup }: { expenses: Expense[]; inGroup?: Group }) {
  const { me, group, rates, name, person, state } = useApp(), now = today()
  const [c, choose] = useChoices(`tally-insights:${me.id}:${inGroup?.id ?? 'all'}`, {
    period: null, custom: { from: addMonths(now, -1), to: now }, measure: inGroup ? 'total' : 'share', currency: '', group: '', out: NOTHING,
  })
  const [view, setView] = useState<'categories' | 'expenses'>('categories'), [table, setTable] = useState(false)
  const groupIds = useMemo(() => [...new Set(scope.map(e => e.group_id ?? 'none'))], [scope])
  const groupFilter = !inGroup && groupIds.includes(c.group) ? c.group : ''
  const all = useMemo(() => groupFilter ? scope.filter(e => (e.group_id ?? 'none') === groupFilter) : scope, [scope, groupFilter])
  const spending = useMemo(() => all.filter(e => !e.is_payment), [all])

  if (!scope.some(e => !e.is_payment)) return <Empty title="Nothing to show yet"><p>Totals and charts appear here after the first expense.</p></Empty>

  // Which currency the numbers are in.
  const codes = [...groupBy(spending, e => e.currency)].sort((a, b) => b[1].length - a[1].length).map(x => x[0]), own = inGroup?.currency ?? me.currency
  const canAdd = codes.length > 1 && codes.every(x => convert(1e6, x, own, rates) !== null)
  const picked = c.currency === ALL ? canAdd && ALL : codes.includes(c.currency) && c.currency
  const choice = picked || (canAdd ? ALL : codes.includes(own) ? own : codes[0] ?? own)
  const currency = choice === ALL ? own : choice, using = choice === ALL ? rates : null
  const money = (v: number) => format(v, currency)

  const period = c.period ?? (spending.some(e => e.date.startsWith(now.slice(0, 7))) ? 'month' : 'all')
  const { range, previous, versus } = resolvePeriod(period, now, c.custom, all.map(e => e.date))
  const every = toEntries(spending, me.id, c.measure, currency, using, c.out)
  const entries = every.filter(within(range)), before = comparable(every, range, previous, c.out) ? every.filter(within(previous)) : []
  const counted = entries.filter(x => x.counted), total = sum(counted), full = sum(entries), left = entries.length - counted.length
  const earlier = sum(before.filter(x => x.counted)), diff = change(total, earlier)
  const rows = byCategory(entries, before)

  // An average only over days that have passed and that this list covers.
  const first = every.reduce((d, x) => x.e.date < d ? x.e.date : d, now), last = entries.reduce((d, x) => x.e.date > d ? x.e.date : d, now)
  const span = daysIn({ from: range.from > first ? range.from : first, to: range.to < last ? range.to : last }), monthly = span > 92
  const average = total && span > 0 ? Math.round(monthly ? total / (span / 30.44) : total / span) : 0
  const largest = counted.reduce<Entry | null>((m, x) => !m || x.value > m.value ? x : m, null)

  const people = byPerson(toEntries(spending, me.id, 'total', currency, using, c.out).filter(within(range)), currency, using)
  const groups = !inGroup && !groupFilter ? [...groupBy(counted, x => x.e.group_id ?? 'none')].map(([id, list]) => ({ id, v: sum(list) })).sort((a, b) => b.v - a.v) : []
  const moves = earlier ? rows.map(r => ({ r, by: r.counted - r.before })).concat(byCategory(before, []).filter(b => b.counted && !rows.some(r => r.c === b.c)).map(r => ({ r: { ...r, counted: 0, before: r.counted }, by: -r.counted })))
    .filter(x => x.by).sort((a, b) => Math.abs(b.by) - Math.abs(a.by)).slice(0, 4) : []
  const paid = all.filter(e => e.is_payment && within(range)({ e }) && (using || e.currency === currency))
  const payments = (side: 'paid' | 'owed') => paid.reduce((s, e) => s + (convert(e.parties.find(p => p.person === me.id)?.[side] ?? 0, e.currency, currency, using) ?? 0), 0)
  const made = payments('paid'), received = payments('owed')

  const step = stepFor(range), bars = timeline(entries, range), groupName = (id: string) => id === 'none' ? 'Outside groups' : group(id)?.name ?? 'Group'
  const toggle = (e: Expense) => choose({ out: toggleExpense(e, c.out, spending) })
  const measures: [Measure, string][] = [['share', 'My share'], ['paid', 'I paid'], ['total', inGroup ? 'Whole group' : 'Full cost']]
  const subject = { share: 'Your share', paid: 'You paid', total: inGroup ? 'Group spending' : 'Full cost' }[c.measure]
  const periodName = PERIODS.find(p => p.id === period)!.label

  const save = () => {
    const list = counted.map(x => x.e), ids = [me.id, ...new Set(list.flatMap(e => e.parties.map(p => p.person)).filter(p => p !== me.id))]
    download(`${inGroup?.name ?? 'Tally'} ${range.from} to ${range.to}.csv`, toCsv(list, ids, id => id === me.id ? me.name : name(id), id => group(id)?.name ?? ''))
  }

  return <div className={inGroup ? 'insights' : 'insights wide'}>
    <div className="filters">
      <select aria-label="Period" value={period} onChange={e => choose({ period: e.target.value as PeriodId })}>{PERIODS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
      {!inGroup && groupIds.length > 1 && <select aria-label="Group" value={groupFilter} onChange={e => choose({ group: e.target.value })}><option value="">All groups</option>{state.groups.filter(g => groupIds.includes(g.id)).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}{groupIds.includes('none') && <option value="none">Outside groups</option>}</select>}
      {codes.length > 1 && <select aria-label="Currency" value={choice} onChange={e => choose({ currency: e.target.value })}>{canAdd && <option value={ALL}>All, in {own}</option>}{codes.map(x => <option key={x} value={x}>Only {x}</option>)}</select>}
      {period === 'custom' && <div className="two custom"><label><span>From</span><input type="date" value={c.custom.from} onChange={e => e.target.value && choose({ custom: { ...c.custom, from: e.target.value } })} /></label>
        <label><span>To</span><input type="date" value={c.custom.to} onChange={e => e.target.value && choose({ custom: { ...c.custom, to: e.target.value } })} /></label></div>}
    </div>

    <section className={inGroup ? 'card total-card in-hero' : 'hero in-hero'}>
      <div className="segments" role="group" aria-label="What to count">{measures.map(([m, l]) => <button key={m} aria-pressed={c.measure === m} onClick={() => choose({ measure: m })}>{l}</button>)}</div>
      <div className="hero-main" role="status"><small>{subject}, {period === 'custom' ? `${shortDate(range.from)} to ${shortDate(range.to)}` : periodName.toLowerCase()}</small>
        <Total value={total} money={money} />
        {left > 0 ? <p>of {money(full)} in total. {plural(left, 'expense')} left out.</p> : diff !== null ? <Delta diff={diff}>than {versus}</Delta> : null}</div>
      {left > 0 && <div className="row wrap hero-note"><button className={inGroup ? 'btn' : 'btn glass'} onClick={() => choose({ out: NOTHING })}><RotateCcw size={16} aria-hidden /> Count everything</button>{diff !== null && <Delta diff={diff}>than {versus}</Delta>}</div>}
      <dl className="stats"><div><dt>{monthly ? 'Average a month' : 'Average a day'}</dt><dd>{money(average)}</dd></div><div><dt>Expenses</dt><dd>{counted.length.toLocaleString('en-US')}</dd></div>
        <div><dt>Largest</dt><dd>{largest ? <Link to={`/expenses/${largest.e.id}`} aria-label={`${largest.e.description}, ${money(largest.value)}`}>{money(largest.value)}</Link> : '–'}</dd></div></dl>
      {using && <p className="fine">Estimated at today’s rates by <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a></p>}
    </section>

    {!entries.length ? <section className="card in-trend"><Empty title="Nothing here for this period"><p>Choose a longer period, or another view above.</p>{period !== 'all' && <button className="btn" onClick={() => choose({ period: 'all' })}>Show all time</button>}</Empty></section> : <>
      <section className="card in-trend">
        <div className="card-head"><h2>Spending by {step}</h2><button className="link" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button></div>
        {table ? <table><thead><tr><th>{step[0].toUpperCase() + step.slice(1)}</th><th>{subject}</th></tr></thead><tbody>{bars.filter(b => b.total).reverse().map(b => <tr key={b.from}><td>{b.long}</td><td>{money(b.total)}</td></tr>)}</tbody></table>
          : <Trend bars={bars} currency={currency} label={`Spending by ${step}`} />}
      </section>

      <section className="card in-pick">
        <div className="pick-head"><div className="card-head"><h2>What counts</h2><button className="link" disabled={!left} onClick={() => choose({ out: NOTHING })}>All</button><button className="link" disabled={!counted.length} onClick={() => choose({ out: onlyCategory(null) })}>None</button></div>
          <p><b>{money(total)}</b> <span className="muted">of {money(full)}</span></p></div>
        <ShareBar entries={counted} total={total} />
        <div className="segments" role="group" aria-label="List"><button aria-pressed={view === 'categories'} onClick={() => setView('categories')}>Categories</button><button aria-pressed={view === 'expenses'} onClick={() => setView('expenses')}>Single expenses</button></div>
        {view === 'categories'
          ? <ul className="cats">{rows.map(r => <CategoryItem key={r.c.id} r={r} total={total} max={rows[0].total} money={money} onCheck={on => choose({ out: setCategory(r.c.id, on, c.out, spending) })} onOnly={() => choose({ out: onlyCategory(r.c.id) })} onToggle={toggle} />)}</ul>
          : <PickList entries={entries} money={money} onToggle={toggle} sortable />}
        <button className="btn wide" disabled={!counted.length} onClick={save}><Download size={17} aria-hidden /> Export what’s checked (CSV)</button>
      </section>

      {moves.length > 0 && <section className="card in-moves"><h2>Biggest changes</h2><p className="muted small">Compared with {versus}</p><ul className="moves">{moves.map(({ r, by }) => <li key={r.c.id}><CategoryTile r={r.c} /><span className="grow"><b>{r.c.label}</b><small className="muted">{money(r.before)} before, {money(r.counted)} now</small></span>
        <b className="row move">{by > 0 ? <ArrowUp size={16} aria-label="Up" /> : <ArrowDown size={16} aria-label="Down" />}{money(Math.abs(by))}</b></li>)}</ul></section>}

      {groups.length > 1 && <section className="card in-people"><h2>By group</h2><ul className="cats">{groups.map(({ id, v }) => <li key={id}><button className="group-bar" onClick={() => choose({ group: id })}><GroupIcon type={group(id)?.type ?? 'other'} size={36} /><span className="grow"><span className="row"><b className="clip grow">{groupName(id)}</b><b>{money(v)}</b></span>
        <span className="track"><span style={{ width: `${v / groups[0].v * 100}%` }} /></span></span></button></li>)}</ul></section>}

      {people.length > 1 && (inGroup || groupFilter) && <section className="card in-people"><h2>By person</h2><ul className="people">{people.map(p => <PersonBars key={p.person} label={name(p.person)} avatar={<Avatar person={person(p.person)} />} paid={p.paid} owed={p.owed} max={Math.max(...people.flatMap(x => [x.paid, x.owed]))} money={money} />)}</ul></section>}

      {made + received > 0 && <section className="card in-pay"><h2>Payments to settle up</h2><p className="muted small">Not part of spending</p><dl className="stats"><div><dt>You paid back</dt><dd>{money(made)}</dd></div><div><dt>You received</dt><dd>{money(received)}</dd></div></dl></section>}
    </>}
  </div>
}

function Total({ value, money }: { value: number; money(v: number): string }) {
  const shown = useGlide(value)
  return <><strong className="figure" aria-hidden>{money(shown)}</strong><span className="sr">{money(value)}</span></>
}

const Delta = ({ diff, children }: { diff: number; children: ReactNode }) =>
  <p className="delta">{diff > 0 ? <ArrowUp size={16} aria-hidden /> : diff < 0 ? <ArrowDown size={16} aria-hidden /> : null}<span><b>{diff ? `${Math.abs(diff).toLocaleString('en-US')}% ${diff > 0 ? 'more' : 'less'}` : 'No different'}</b> {children}</span></p>

/** Parts of the whole by section, with the colours used across the app. */
function ShareBar({ entries, total }: { entries: Entry[]; total: number }) {
  const bySection = groupBy(entries, x => category(x.e.category).section), parts = SECTIONS.map(s => ({ ...s, v: sum(bySection.get(s.name) ?? []) })).filter(s => s.v)
  if (!parts.length) return <p className="muted">Nothing is checked, so the total is zero.</p>
  return <div className="share"><div className="share-bar" aria-hidden>{parts.map(s => <span key={s.name} style={{ flexGrow: s.v, background: s.color }} />)}</div>
    <ul className="legend">{parts.map(s => <li key={s.name}><i style={{ background: s.color }} />{s.name} <span className="muted">{percent(s.v, total)}</span></li>)}</ul></div>
}
const percent = (v: number, total: number) => { const p = total ? v / total * 100 : 0; return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%` }

function CategoryItem({ r, total, max, money, onCheck, onOnly, onToggle }: { r: CategoryRow; total: number; max: number; money(v: number): string; onCheck(on: boolean): void; onOnly(): void; onToggle(e: Expense): void }) {
  const [open, setOpen] = useState(false), off = r.state === 'off'
  return <li className={off ? 'cat off' : 'cat'}><div className="cat-row">
    <label className="hit"><Check checked={r.state === 'on'} some={r.state === 'some'} onChange={() => onCheck(r.state !== 'on')} aria-label={`Count ${r.c.label}`} /></label>
    <button className="cat-open" aria-expanded={open} onClick={() => setOpen(!open)}><CategoryTile r={r.c} />
      <span className="grow"><span className="row"><b className="clip grow">{r.c.label}</b><b>{money(off ? r.total : r.counted)}</b></span>
        <span className="track" style={{ '--s': sectionColor(r.c.section) } as React.CSSProperties}><span style={{ width: `${(off ? 0 : r.counted) / max * 100}%` }} /></span>
        <small className="muted row"><span className="grow">{plural(r.entries.length, 'expense')}{r.state === 'some' && `, ${r.entries.filter(x => x.counted).length} counted`}</span>{off ? 'Left out' : percent(r.counted, total)}</small></span>
      <ChevronDown className="chevron" size={18} aria-hidden /></button></div>
    {open && <div className="cat-body"><button className="link" onClick={onOnly}>Count only {r.c.label.toLowerCase()}</button><PickList entries={r.entries} money={money} onToggle={onToggle} /></div>}
  </li>
}

/** Expenses with a checkbox each. */
function PickList({ entries, money, onToggle, sortable }: { entries: Entry[]; money(v: number): string; onToggle(e: Expense): void; sortable?: boolean }) {
  const { group } = useApp(), [limit, setLimit] = useState(sortable ? 25 : 10), [sort, setSort] = useState<'value' | 'date'>('value')
  const list = [...entries].sort((a, b) => sort === 'value' ? b.value - a.value || b.e.date.localeCompare(a.e.date) : b.e.date.localeCompare(a.e.date) || b.value - a.value)
  return <>
    {sortable && <label className="sort"><span className="muted">Sort by</span><select value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="value">Largest first</option><option value="date">Newest first</option></select></label>}
    <ul className="picks">{list.slice(0, limit).map(({ e, value, counted }) => <li key={e.id} className={counted ? '' : 'off'}>
      <label><Check checked={counted} onChange={() => onToggle(e)} />{sortable && <CategoryTile r={category(e.category)} size={34} />}
        <span className="grow"><b className="clip">{e.description}</b><small className="muted clip">{shortDate(e.date)}{e.group_id && group(e.group_id) ? ` · ${group(e.group_id)!.name}` : ''}</small></span><b>{money(value)}</b></label>
      <Link className="icon-btn" to={`/expenses/${e.id}`} aria-label={`Open ${e.description}`}><ArrowUpRight size={18} /></Link></li>)}</ul>
    {list.length > limit && <button className="btn wide" onClick={() => setLimit(limit + 50)}>Show {Math.min(50, list.length - limit)} more</button>}
  </>
}

function PersonBars({ label, avatar, paid, owed, max, money }: { label: string; avatar: ReactNode; paid: number; owed: number; max: number; money(v: number): string }) {
  const bar = (text: string, v: number, kind: string) => <span className="duo"><small>{text}</small><span className="track"><span className={kind} style={{ width: `${max ? v / max * 100 : 0}%` }} /></span><small><b>{money(v)}</b></small></span>
  return <li>{avatar}<span className="grow"><b className="clip">{label}</b>{bar('Paid', paid, 'paid')}{bar('Share', owed, 'owed')}</span></li>
}
