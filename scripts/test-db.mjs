// Tests the database functions through the real API, as several signed-in users.
// Only runs against the local stack: `npm run db:start` first.
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const env = Object.fromEntries(readFileSync(new URL('../.env.local', import.meta.url), 'utf8').trim().split('\n').map(l => l.split(/=(.*)/s)))
const url = env.VITE_SUPABASE_URL
assert.match(url, /^http:\/\/localhost:/, 'These tests create users, so they only run against a local backend.')
const client = () => createClient(url, env.VITE_SUPABASE_KEY, { auth: { persistSession: false } })
const run = uuid().slice(0, 8)

async function user(name) {
  const c = client(), email = `${name.toLowerCase()}-${uuid().slice(0, 8)}@example.test`
  const { error } = await c.auth.signUp({ email, password: uuid(), options: { data: { name } } })
  if (error) throw error
  const call = async (fn, args) => { const r = await c.rpc(fn, args); if (r.error) throw new Error(r.error.message); return r.data }
  const state = () => call('get_state')
  return { c, email, call, state, id: (await state()).me, name }
}
const fails = (promise, pattern) => assert.rejects(promise, e => { assert.match(e.message, pattern); return true })
const expense = (parties, over = {}) => ({
  id: uuid(), group_id: null, description: 'Dinner', amount: parties.reduce((s, p) => s + p[1], 0), currency: 'USD', date: '2026-01-02',
  split_type: 'equal', split: null, parties: parties.map(([person, paid, owed]) => ({ person, paid, owed })), ...over,
})
const tests = []
const test = (name, fn) => tests.push([name, fn])

test('signing up creates a person with the right name', async () => {
  const a = await user('Ann'); const s = await a.state()
  assert.equal(s.people.find(p => p.id === s.me).name, 'Ann'); assert.equal(s.expenses.length, 0)
})

test('tables are closed, signed in or not', async () => {
  const a = await user('Ann')
  const tables = { people: 'id', friendships: 'person_id', groups: 'id', group_members: 'person_id', expenses: 'id', expense_parties: 'person_id', comments: 'id', activity: 'actor_id', receipt_reads: 'person_id' }
  for (const c of [a.c, client()]) for (const [t, col] of Object.entries(tables)) {
    for (const q of [c.from(t).select(col), c.from(t).insert({ [col]: uuid() }), c.from(t).update({ [col]: uuid() }).neq(col, uuid()), c.from(t).delete().neq(col, uuid())])
      assert.match((await q).error?.message ?? 'no error', /permission denied/, t)
  }
})

test('signed-out visitors can only preview invites', async () => {
  const anon = client()
  for (const [fn, args] of [['get_state', {}], ['latest_change', {}], ['save_expense', { p: {} }], ['delete_account', {}], ['use_receipt_read', {}], ['accept_invite', { p_token: uuid() }]])
    assert.match((await anon.rpc(fn, args)).error.message, /permission denied/, fn)
  assert.equal((await anon.rpc('preview_invite', { p_token: uuid() })).data, null)
  const a = await user('Ann')
  assert.ok((await a.c.rpc('merge_people', { p_from: a.id, p_into: a.id })).error)
  assert.ok((await a.c.schema('app').rpc('merge_people', { p_from: a.id, p_into: a.id })).error)
})

test('friends: by email, as placeholders, and renaming', async () => {
  const [a, b] = await Promise.all([user('Ann'), user('Bob')])
  assert.equal(await a.call('add_friend', { p_name: '', p_email: b.email.toUpperCase() }), b.id)
  assert.deepEqual((await b.state()).friends, [a.id])
  await fails(a.call('add_friend', { p_name: 'Me', p_email: a.email }), /your own email/)
  await fails(a.call('add_friend', { p_name: ' ', p_email: null }), /enter a name/)
  const c = await a.call('add_friend', { p_name: 'Cat', p_email: `cat-${run}@example.test` })
  assert.equal(await a.call('add_friend', { p_name: 'Cat again', p_email: `cat-${run}@example.test` }), c)
  await a.call('update_friend', { p_person: c, p_name: 'Catherine' })
  assert.equal((await a.state()).people.find(p => p.id === c).name, 'Catherine')
  await fails(a.call('update_friend', { p_person: b.id, p_name: 'Hacked' }), /own account/)
  await fails(b.call('update_friend', { p_person: c, p_name: 'Hacked' }), /not your friend/)
  assert.ok(!(await b.state()).people.some(p => p.id === c), "Bob should not see Ann's other friends")
})

test('expenses: add, edit, history, delete, restore, comments', async () => {
  const [a, b] = await Promise.all([user('Ann'), user('Bob')])
  await a.call('add_friend', { p_name: '', p_email: b.email })
  const e = expense([[a.id, 1000, 500], [b.id, 0, 500]])
  const before = await b.call('latest_change')
  await a.call('save_expense', { p: e })
  assert.ok(await b.call('latest_change') > before, 'Bob is told about the change')
  let s = await b.state(); assert.equal(s.expenses.length, 1); assert.equal(s.expenses[0].created_by, a.id)
  // Saving the same id again (a retry after a lost connection) must not duplicate it.
  await a.call('save_expense', { p: e }); assert.equal((await a.state()).expenses.length, 1)
  await b.call('save_expense', { p: { ...expense([[a.id, 2000, 500], [b.id, 0, 1500]]), id: e.id, description: 'Lunch' } })
  s = await a.state(); assert.equal(s.expenses[0].amount, 2000); assert.equal(s.expenses[0].updated_by, b.id)
  assert.deepEqual(s.activity[0].data.changes.map(c => c.field).sort(), ['amount', 'description'])
  await b.call('add_comment', { p_expense: e.id, p_body: 'Thanks!' })
  s = await a.state(); assert.equal(s.comments[0].body, 'Thanks!')
  await fails(a.call('delete_comment', { p_comment: s.comments[0].id }), /own comments/)
  await b.call('delete_comment', { p_comment: s.comments[0].id }); assert.equal((await a.state()).comments.length, 0)
  await a.call('delete_expense', { p_expense: e.id }); assert.ok((await b.state()).expenses[0].deleted_at)
  await fails(a.call('save_expense', { p: e }), /deleted/)
  await b.call('restore_expense', { p_expense: e.id }); assert.equal((await a.state()).expenses[0].deleted_at, null)
})

test('expenses that do not add up are refused', async () => {
  const a = await user('Ann'); const b = await a.call('add_friend', { p_name: 'Bob' })
  const save = p => a.call('save_expense', { p })
  await fails(save(expense([[a.id, 1000, 500], [b, 0, 499]])), /do not add up/)
  await fails(save(expense([[a.id, 1000, 500], [b, 0, 500]], { amount: 900 })), /do not add up/)
  await fails(save(expense([], { amount: 5 })), /do not add up/)
  await fails(save(expense([[a.id, 1000, 1100], [b, 0, -100]])), /check constraint/)
  await fails(save(expense([[a.id, 0, 0]])), /check constraint/)
  await fails(save(expense([[a.id, 500, 0], [a.id, 500, 1000]])), /./)
  await fails(save(expense([[a.id, 1000, 1000]], { is_payment: true })), /one person to one other/)
  await fails(save(expense([[a.id, 500, 500], [b, 500, 500]], { is_payment: true })), /one person to one other/)
  await save(expense([[a.id, 1000, 0], [b, 0, 1000]], { is_payment: true, description: 'Payment' }))
  assert.equal((await a.state()).activity[0].data.to, 'Bob')
})

test("strangers cannot see or touch other people's data", async () => {
  const [a, m] = await Promise.all([user('Ann'), user('Mallory')])
  const b = await a.call('add_friend', { p_name: 'Bob' }); const g = uuid()
  await a.call('save_group', { p: { id: g, name: 'Home', type: 'home', currency: 'USD', members: [b] } })
  const e = expense([[a.id, 1000, 500], [b, 0, 500]]), ge = { ...e, id: uuid(), group_id: g }
  await a.call('save_expense', { p: e }); await a.call('save_expense', { p: ge })
  for (const id of [e.id, ge.id]) {
    await fails(m.call('save_expense', { p: { ...expense([[m.id, 100, 100]]), id } }), /access/)
    for (const [fn, args] of [['delete_expense', {}], ['restore_expense', {}], ['add_comment', { p_body: 'hi' }]]) await fails(m.call(fn, { p_expense: id, ...args }), /access/)
  }
  await fails(m.call('save_expense', { p: expense([[m.id, 100, 50], [a.id, 0, 50]]) }), /friends list/)
  await fails(m.call('save_expense', { p: expense([[m.id, 100, 50], [m.id, 0, 50]], { group_id: g }) }), /not a member/)
  await fails(m.call('save_expense', { p: expense([[a.id, 100, 100]]) }), /part of an expense/)
  await fails(m.call('save_group', { p: { id: g, name: 'Mine', type: 'home', currency: 'USD', simplify: true } }), /not a member/)
  await fails(m.call('save_group', { p: { id: uuid(), name: 'X', type: 'home', currency: 'USD', members: [a.id] } }), /own friends/)
  for (const [fn, args] of [['add_member', { p_person: m.id }], ['remove_member', { p_person: a.id }], ['delete_group', {}], ['restore_group', {}], ['reset_group_invite', {}], ['convert_group', { p_currency: 'EUR', p_expenses: [] }]])
    await fails(m.call(fn, { p_group: g, ...args }), /not a member/)
  const s = await m.state(); assert.equal(s.people.length, 1); assert.equal(s.expenses.length + s.groups.length + s.activity.length, 0)
})

test('accepting a friend invite moves the history over', async () => {
  const a = await user('Ann'); const p = await a.call('add_friend', { p_name: 'Bobby' }); const g = uuid()
  await a.call('save_group', { p: { id: g, name: 'Trip', type: 'trip', currency: 'USD', members: [p] } })
  await a.call('save_expense', { p: expense([[a.id, 1000, 400], [p, 0, 600]], { group_id: g, split_type: 'percent', split: { values: { [a.id]: '40', [p]: '60' } } }) })
  const token = (await a.state()).people.find(x => x.id === p).invite_token
  const seen = (await client().rpc('preview_invite', { p_token: token })).data
  assert.equal(seen.name, 'Bobby'); assert.equal(seen.inviter, 'Ann')
  await fails(a.call('accept_invite', { p_token: token }), /for your friend/)
  const b = await user('Bob'); await b.call('accept_invite', { p_token: token })
  const s = await a.state()
  assert.ok(!s.people.some(x => x.id === p)); assert.ok(s.friends.includes(b.id)); assert.ok(s.groups[0].members.includes(b.id))
  assert.equal(s.expenses[0].parties.find(x => x.person === b.id).owed, 600)
  assert.equal(s.expenses[0].split.values[b.id], '60')
  assert.equal((await b.state()).groups.length, 1)
  const c = await user('Cat'); await fails(c.call('accept_invite', { p_token: token }), /no longer valid/)
})

test('group link: join as yourself or as someone already listed', async () => {
  const [a, b, c] = await Promise.all([user('Ann'), user('Bob'), user('Cat')])
  const p = await a.call('add_friend', { p_name: 'Bobby' }); const g = uuid()
  await a.call('save_group', { p: { id: g, name: 'Trip', type: 'trip', currency: 'USD', members: [p] } })
  await a.call('save_expense', { p: expense([[p, 1000, 500], [a.id, 0, 500]], { group_id: g }) })
  const token = (await a.state()).groups[0].invite_token
  const seen = await b.call('preview_invite', { p_token: token })
  assert.deepEqual(seen.placeholders.map(x => x.name), ['Bobby']); assert.equal(seen.member, false)
  await fails(b.call('accept_invite', { p_token: token, p_claim: a.id }), /no longer available/)
  await b.call('accept_invite', { p_token: token, p_claim: p }); await c.call('accept_invite', { p_token: token })
  const s = await c.state(); assert.equal(s.groups[0].members.length, 3)
  assert.equal(s.expenses[0].parties.find(x => x.person === b.id).paid, 1000)
  await fails(c.call('accept_invite', { p_token: token }), /already in/)
  await a.call('reset_group_invite', { p_group: g })
  const d = await user('Dan'); await fails(d.call('accept_invite', { p_token: token }), /no longer valid/)
})

test('merging when both are already on the same expense keeps totals right', async () => {
  const [a, b] = await Promise.all([user('Ann'), user('Bob')])
  await a.call('add_friend', { p_name: '', p_email: b.email }); const p = await a.call('add_friend', { p_name: 'Bobby' })
  await a.call('save_expense', { p: expense([[a.id, 900, 300], [b.id, 0, 300], [p, 0, 300]], { split: { values: { [p]: '1' } } }) })
  await b.call('accept_invite', { p_token: (await a.state()).people.find(x => x.id === p).invite_token })
  const e = (await b.state()).expenses[0]
  assert.equal(e.parties.length, 2); assert.equal(e.parties.find(x => x.person === b.id).owed, 600); assert.equal(e.split_type, 'exact'); assert.equal(e.split, null)
})

test('leaving, deleting and restoring groups', async () => {
  const [a, b] = await Promise.all([user('Ann'), user('Bob')]); await a.call('add_friend', { p_name: '', p_email: b.email }); const g = uuid()
  await a.call('save_group', { p: { id: g, name: 'Trip', type: 'trip', currency: 'USD', members: [b.id] } })
  const e = expense([[a.id, 1000, 500], [b.id, 0, 500]], { group_id: g }); await a.call('save_expense', { p: e })
  await fails(b.call('remove_member', { p_group: g, p_person: b.id }), /settled/)
  await b.call('save_expense', { p: expense([[b.id, 500, 0], [a.id, 0, 500]], { group_id: g, is_payment: true, description: 'Payment' }) })
  await b.call('remove_member', { p_group: g, p_person: b.id })
  assert.equal((await b.state()).groups.length, 0)
  assert.ok((await a.state()).people.some(p => p.id === b.id), 'former members still have a name on old expenses')
  await a.call('save_expense', { p: { ...e, description: 'Edited later' } })
  await fails(a.call('save_expense', { p: { ...e, id: uuid() } }), /Not everyone/)
  await a.call('add_member', { p_group: g, p_person: b.id }); await b.call('delete_group', { p_group: g })
  let s = await a.state(); assert.equal(s.groups.length + s.expenses.length, 0); assert.equal(s.activity[0].kind, 'group_deleted')
  await a.call('restore_group', { p_group: g }); s = await b.state(); assert.equal(s.groups.length, 1); assert.equal(s.expenses.length, 2)
})

test('converting a group is all or nothing', async () => {
  const a = await user('Ann'); const b = await a.call('add_friend', { p_name: 'Bob' }); const g = uuid()
  await a.call('save_group', { p: { id: g, name: 'Trip', type: 'trip', currency: 'USD', members: [b] } })
  const e = expense([[a.id, 1000, 500], [b, 0, 500]], { group_id: g }); await a.call('save_expense', { p: e })
  const row = { id: e.id, from_amount: 1000, from_currency: 'USD', amount: 900, parties: [{ person: a.id, paid: 900, owed: 450 }, { person: b, paid: 0, owed: 450 }] }
  const go = x => a.call('convert_group', { p_group: g, p_currency: 'EUR', p_expenses: x })
  await fails(go([{ ...row, from_amount: 999 }]), /just changed/)
  await fails(go([{ ...row, parties: row.parties.slice(0, 1) }]), /do not add up/)
  await fails(go([row, row]), /just changed/)
  assert.equal((await a.state()).expenses[0].currency, 'USD')
  await go([row]); const s = await a.state()
  assert.deepEqual([s.expenses[0].amount, s.expenses[0].currency, s.expenses[0].original_amount, s.groups[0].currency], [900, 'EUR', 1000, 'EUR'])
})

test('deleting an account keeps the shared history for others', async () => {
  const [a, b] = await Promise.all([user('Ann'), user('Bob')]); await a.call('add_friend', { p_name: '', p_email: b.email })
  await b.call('save_expense', { p: expense([[a.id, 1000, 500], [b.id, 0, 500]]) }); await b.call('add_comment', { p_expense: (await b.state()).expenses[0].id, p_body: 'bye' })
  await b.call('delete_account')
  const s = await a.state(), p = s.people.find(x => x.id === b.id)
  assert.equal(p.registered, false); assert.equal(p.email, null); assert.equal(s.expenses.length, 1); assert.equal(s.comments.length, 1)
  assert.ok((await b.c.rpc('get_state')).error, 'the old session no longer works')
})

// A tiny JPEG start. The stand-in for Gemini looks for a word at the end of it.
const photo = (word = '') => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70]), Buffer.from(word)]).toString('base64')
const scan = async (c, body, fn = 'read-receipt') => { const { data, error } = await c.functions.invoke(fn, { body }); return error ? [error.context.status, (await error.context.json()).error] : [200, data] }

test('receipts: read for signed-in people only, with clear errors', async () => {
  const a = await user('Ann')
  const [status, data] = await scan(a.c, { image: photo() })
  assert.equal(status, 200); assert.equal(data.items.length, 5); assert.equal(data.total, 65.45)
  assert.equal((await scan(client(), { image: photo() }))[0], 401)
  for (const [body, want, pattern] of [[{ image: photo('CAT') }, 422, /look like a receipt/], [{ image: photo('BUSY') }, 429, /busy or used up/], [{ image: photo('CUT') }, 502, /sharper photo/],
    [{ image: 'hello' }, 400, /Send a photo/], [{}, 400, /Send a photo/], [{ image: '/9j/' + 'A'.repeat(4_100_000) }, 413, /too large/]]) {
    const [s, message] = await scan(a.c, body); assert.equal(s, want, message); assert.match(message, pattern)
  }
  const forged = await fetch(`${url}/functions/v1/read-receipt`, { method: 'POST', headers: { apikey: env.VITE_SUPABASE_KEY, authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.x' }, body: JSON.stringify({ image: photo() }) })
  assert.equal(forged.status, 401)
})

test('receipts: still read when Google refuses the answer format', async () => {
  const a = await user('Ann'), [status, data] = await scan(a.c, { image: photo('STATES') })
  assert.equal(status, 200); assert.equal(data.items.length, 5)
})

test('speech: understood for signed-in people only, with clear errors', async () => {
  const a = await user('Ann'), said = { text: 'Amounts for each', people: ['Ann', 'Ben', 'Cara'], currency: 'EUR', today: '2026-12-31' }, say = (body, c = a.c) => scan(c, body, 'read-speech')
  const [status, data] = await say(said)
  assert.equal(status, 200); assert.equal(data.split, 'amounts'); assert.equal(data.shares.length, 3)
  assert.equal((await say(said, client()))[0], 401)
  for (const [body, want] of [[{ ...said, text: ' ' }, 400], [{ ...said, text: 'x'.repeat(1001) }, 400], [{ ...said, people: [] }, 400], [{ ...said, people: ['Ann', 7] }, 400], [{ ...said, today: 'soon' }, 400], [{ ...said, text: 'x'.repeat(21_000) }, 413], [{ ...said, text: 'Unknown words' }, 429]])
    assert.equal((await say(body))[0], want)
})

test('receipts and speech: a daily limit for each person', async () => {
  const [a, b] = await Promise.all([user('Ann'), user('Bob')])
  const tries = await Promise.all(Array.from({ length: 62 }, () => a.c.rpc('use_receipt_read')))
  assert.equal(tries.filter(t => t.error).length, 2); assert.match(tries.find(t => t.error).error.message, /a lot today/)
  assert.deepEqual((await scan(a.c, { image: photo() }))[0], 429)
  assert.equal((await b.c.rpc('use_receipt_read')).error, null)
})

const results = await Promise.all(tests.map(([name, fn]) => fn().then(() => [name], e => [name, e])))
for (const [name, e] of results) console.log(e ? `✗ ${name}\n    ${e.stack.split('\n').slice(0, 14).join('\n    ')}` : `✓ ${name}`)
const failed = results.filter(r => r[1]).length
console.log(`\n${results.length - failed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
