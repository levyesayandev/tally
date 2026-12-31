// What the functions that use Google Gemini have in common. They exist so that the AI key stays on
// the server. Nothing that is sent to them is stored.
//
// Needs one secret: GEMINI_API_KEY. Optional: GEMINI_MODEL.

const cors = {
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
}
export const reply = (status: number, body: unknown) => Response.json(body, { status, headers: cors })
/** An answer that explains what went wrong, in words for people. */
export class Fail extends Error { constructor(readonly status: number, message: string) { super(message) } }

/** Checks the sign-in and counts this use towards the daily allowance, as the user. */
async function allow(req: Request, sorry: string) {
  const authorization = req.headers.get('authorization'), apikey = req.headers.get('apikey')
  if (!authorization || !apikey) throw new Fail(401, 'Please sign in again.')
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/use_receipt_read`, {
    method: 'POST', headers: { authorization, apikey, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10_000),
  })
  const body = await r.json().catch(() => null)
  if (r.ok) return
  if (body?.code === 'P0001') throw new Fail(429, body.message) // written for people, in the database function
  if (r.status === 401 || r.status === 403) throw new Fail(401, 'Please sign in again.')
  console.error('Allowance check failed', r.status, body?.code)
  throw new Fail(502, sorry)
}

export interface Question { prompt: string; schema: unknown; image?: string }
interface Answer { status?: string; steps?: { type: string; content?: { type: string; text?: string }[] }[] }

async function ask({ prompt, schema, image }: Question, key: string, sorry: string, seconds: number): Promise<unknown> {
  const until = Date.now() + seconds * 1000
  const send = (strict: boolean) => fetch(`${Deno.env.get('GEMINI_URL') ?? 'https://generativelanguage.googleapis.com'}/v1beta/interactions`, {
    method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json', 'api-revision': '2026-05-20' }, signal: AbortSignal.timeout(Math.max(1000, until - Date.now())),
    body: JSON.stringify({
      model: Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite', store: false,
      input: [{ type: 'text', text: strict ? prompt : `${prompt}\n\nAnswer with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(schema)}` }, ...image ? [{ type: 'image', data: image, mime_type: 'image/jpeg' }] : []],
      ...strict ? { response_format: { type: 'text', mime_type: 'application/json', schema }, generation_config: { thinking_level: 'low' } } : {},
    }),
  })
  let r = await send(true)
  for (let i = 0; !r.ok && i < 2; i++) {
    // The status and Google's own message help to find the cause. The key and what was sent are not logged.
    console.error('Gemini said', r.status, (await r.text()).slice(0, 500))
    // Google refuses some answer formats that look fine on paper. Then ask for the same thing in words.
    if (r.status === 400 && i === 0) r = await send(false)
    else if (r.status >= 500 && i === 0) { await new Promise(ok => setTimeout(ok, 1200)); r = await send(true) }
    else break
  }
  if (r.status === 429 || r.status === 503) throw new Fail(429, 'The free AI service is busy or used up for now. Try again later, or type it in.')
  if (!r.ok) throw new Fail(502, sorry)
  const answer: Answer = await r.json()
  const text = (answer.steps ?? []).filter(s => s.type === 'model_output').flatMap(s => s.content ?? []).filter(c => c.type === 'text').map(c => c.text ?? '').join('')
  try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) } catch {
    console.error('Gemini answer not usable', answer.status, text.length)
    return null
  }
}

interface Job {
  name: string; maxBody: number; tooLarge: string
  /** Shown when something outside of the person's control fails. */
  sorry: string
  seconds: number
  /** Turns the request into a question, or throws a Fail. */
  question(body: Record<string, unknown>): Question
  /** Checks the answer, which is null when it could not be read. */
  finish(answer: Record<string, unknown> | null): unknown
}
export const serve = (job: Job) => Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  try {
    if (req.method !== 'POST') throw new Fail(405, 'Use POST.')
    if (Number(req.headers.get('content-length') ?? 0) > job.maxBody) throw new Fail(413, job.tooLarge)
    const text = await req.text()
    if (text.length > job.maxBody) throw new Fail(413, job.tooLarge)
    let body: unknown
    try { body = JSON.parse(text) } catch { /* the question reports what is missing */ }
    const question = job.question(body && typeof body === 'object' ? body as Record<string, unknown> : {})
    const key = Deno.env.get('GEMINI_API_KEY')
    if (!key) throw new Fail(503, 'This is not set up yet.')
    await allow(req, job.sorry)
    const answer = await ask(question, key, job.sorry, job.seconds)
    return reply(200, job.finish(answer && typeof answer === 'object' ? answer as Record<string, unknown> : null))
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { error: e.message })
    console.error(`${job.name} failed`, e instanceof Error ? `${e.name}: ${e.message}` : 'unknown')
    return reply(502, { error: job.sorry })
  }
})
