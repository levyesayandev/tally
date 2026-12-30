// Fills the local database with sample data and prints nothing secret:
// sign in locally with ann@example.test and the password in dev/seed-login.json.
import { randomUUID as uuid } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
const env = Object.fromEntries(readFileSync(new URL('../.env.local', import.meta.url), 'utf8').trim().split('\n').map(l => l.split(/=(.*)/s)))
if (!/^http:\/\/localhost:/.test(env.VITE_SUPABASE_URL)) throw new Error('Sample data only goes into a local database.')
const password = `local-${uuid()}`
const user = async (name) => {
  const c = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_KEY, { auth: { persistSession: false } }), email = `${name.toLowerCase()}@example.test`
  const { error } = await c.auth.signUp({ email, password, options: { data: { name } } }); if (error) throw error
  const call = async (f, a) => { const r = await c.rpc(f, a); if (r.error) throw new Error(r.error.message); return r.data }
  return { call, email, id: (await call('get_state')).me }
}
const ann = await user('Ann'), ben = await user('Ben')
writeFileSync(new URL('../dev/seed-login.json', import.meta.url), JSON.stringify({ users: [ann.email, ben.email], password }, null, 2))
await ann.call('add_friend', { p_name: '', p_email: ben.email })
const cara = await ann.call('add_friend', { p_name: 'Cara Montgomery-Featherstonehaugh' }), dan = await ann.call('add_friend', { p_name: 'Dan' })
const trip = uuid(), home = uuid()
await ann.call('save_group', { p: { id: trip, name: 'Lisbon with everyone', type: 'trip', currency: 'EUR', simplify: true, members: [ben.id, cara, dan] } })
await ann.call('save_group', { p: { id: home, name: 'Flat 12', type: 'home', currency: 'USD', simplify: false, members: [ben.id] } })
const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10)
const add = (u, g, description, category, amount, currency, ago, payer, who) => {
  const each = Math.floor(amount / who.length), parties = new Map(who.map((p, i) => [p, { person: p, paid: 0, owed: each + (i < amount - each * who.length ? 1 : 0) }]))
  if (!parties.has(payer)) parties.set(payer, { person: payer, paid: 0, owed: 0 }); parties.get(payer).paid = amount
  return u.call('save_expense', { p: { id: uuid(), group_id: g, description, category, amount, currency, date: day(ago), split_type: 'equal', parties: [...parties.values()] } })
}
const all = [ann.id, ben.id, cara, dan], two = [ann.id, ben.id]
await add(ann, trip, 'Apartment in Alfama', 'hotel', 64000, 'EUR', 40, ann.id, all)
await add(ben, trip, 'Seafood dinner', 'dining', 14250, 'EUR', 38, ben.id, all)
await add(ann, trip, 'Tram passes', 'transit', 2720, 'EUR', 38, cara, all)
await add(ann, trip, 'Fado concert', 'entertainment', 9000, 'EUR', 37, dan, [ann.id, dan, cara])
for (let m = 0; m < 9; m++) { await add(ben, home, 'Rent', 'rent', 180000, 'USD', 30 * m + 2, m % 2 ? ben.id : ann.id, two); await add(ann, home, 'Groceries', 'groceries', 6312 + m * 977, 'USD', 30 * m + 6, ann.id, two) }
await add(ben, home, 'Electricity', 'electricity', 8341, 'USD', 12, ben.id, two)
await add(ann, null, 'Birthday present for Dan', 'gifts', 5001, 'USD', 9, ben.id, two)
const small = [['Dinner at Nonna', 'dining', 7450], ['Taxi home', 'taxi', 1890], ['Cinema', 'movies', 2800], ['Fuel', 'fuel', 5230], ['Internet', 'internet', 3999], ['Pharmacy', 'medical', 2315], ['Wine for Friday', 'liquor', 2650], ['Brunch', 'dining', 3820], ['Football pitch', 'sports', 4000], ['Lamp', 'furniture', 6900], ['Sushi', 'dining', 5675], ['Metro cards', 'transit', 2000]]
for (const [i, [description, category, amount]] of [...small, ...small, ...small].entries()) await add(i % 3 ? ann : ben, home, description, category, amount + i * 37, 'USD', i * 3, i % 2 ? ben.id : ann.id, two)
console.log('Sample data ready. Sign-in details: dev/seed-login.json')
