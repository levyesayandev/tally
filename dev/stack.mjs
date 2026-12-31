// Starts the local backend and a small gateway on :54321 that looks like a Supabase URL.
import { execFileSync, spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import http from 'node:http'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fakeGemini } from './fake-gemini.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const compose = (...a) => execFileSync('docker', ['compose', '-f', `${here}docker-compose.yml`, ...a], { stdio: ['pipe', 'inherit', 'inherit'] })
const sleep = ms => new Promise(r => setTimeout(r, ms))

compose('up', '-d')
for (let i = 0; ; i++) {
  if (await fetch('http://127.0.0.1:54323/health').then(r => r.ok, () => false)) break
  if (i > 120) throw new Error('The auth server did not start. See: docker logs tally-dev-auth-1')
  await sleep(500)
}
const sql = (input, ...args) => execFileSync('docker', ['exec', '-i', '-e', 'PGOPTIONS=-c client_min_messages=warning', 'tally-dev-db-1',
  'psql', '-qAt', '-U', 'hosted_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', ...args], { input, stdio: ['pipe', 'pipe', 'inherit'] }).toString()
sql('create schema if not exists dev; create table if not exists dev.applied (name text primary key)')
const applied = sql('select name from dev.applied').split('\n'), folder = `${here}../supabase/migrations/`
for (const f of readdirSync(folder).filter(f => f.endsWith('.sql') && !applied.includes(f)).sort()) {
  sql(`${readFileSync(folder + f)}\ninsert into dev.applied values ('${f}');`, '--single-transaction')
  console.log(`Applied ${f}`)
}

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'anon', iss: 'local', exp: 4102444800 })}`
const key = `${body}.${createHmac('sha256', 'local-development-secret-with-at-least-32-characters').update(body).digest('base64url')}`

// The functions run in Deno, as they do at Supabase. Without a key of your own, or with STAND_IN=1, they talk to a stand-in for Gemini.
const secrets = `${here}../supabase/functions/.env`, real = !process.env.STAND_IN && existsSync(secrets) && /^\s*GEMINI_API_KEY\s*=\s*[^\s#]/m.test(readFileSync(secrets, 'utf8'))
if (!real) fakeGemini(54326)
const functions = { 'read-receipt': 54325, 'read-speech': 54327 }
const running = Object.entries(functions).map(([name, port]) => spawn('deno', ['run', '--no-prompt', '--allow-net', '--allow-env', ...real ? [`--env-file=${secrets}`] : [], `${here}../supabase/functions/${name}/index.ts`], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`, SUPABASE_URL: 'http://127.0.0.1:54321', ...real ? {} : { GEMINI_API_KEY: 'local', GEMINI_URL: 'http://127.0.0.1:54326' } },
}))
running[0].on('error', () => console.log('Deno is not installed, so speaking and scanning receipts are off. Everything else works.'))
running[1].on('error', () => {})
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit())
process.on('exit', () => running.forEach(f => f.kill()))

const routes = { ...Object.fromEntries(Object.entries(functions).map(([name, port]) => [`/functions/v1/${name}`, port])), '/auth/v1': 54323, '/rest/v1': 54324 }
http.createServer((req, res) => {
  const cors = {
    'access-control-allow-origin': '*', 'access-control-allow-methods': '*',
    'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*', 'access-control-expose-headers': '*',
  }
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
  const prefix = Object.keys(routes).find(p => req.url.startsWith(p))
  if (!prefix) return res.writeHead(404, cors).end()
  const up = http.request({ host: '127.0.0.1', port: routes[prefix], method: req.method, path: req.url.slice(prefix.length) || '/', headers: req.headers }, r => {
    const headers = Object.fromEntries(Object.entries(r.headers).filter(([k]) => !k.startsWith('access-control')))
    res.writeHead(r.statusCode, { ...headers, ...cors }); r.pipe(res)
  })
  up.on('error', () => res.writeHead(502, cors).end('{"message":"Local backend is not running"}'))
  req.pipe(up)
}).listen(54321, '127.0.0.1', () => console.log(`Local backend ready. Speech and receipts are read by ${real ? 'Gemini, with your key' : 'a stand-in with fixed answers'}.\nVITE_SUPABASE_URL=http://localhost:54321\nVITE_SUPABASE_KEY=${key}`))
