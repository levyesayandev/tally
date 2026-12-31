// Stands in for Google Gemini on this computer, so the app can be tried without a key.
// It doesn't look at the picture and always "reads" the same receipt. It "understands" only the sentences below.
import http from 'node:http'

const receipt = {
  is_receipt: true, merchant: 'Trattoria Nonna', date: '2026-12-19', currency: 'EUR',
  items: [{ name: 'Margherita', quantity: 1, price: 11.5 }, { name: 'Tagliatelle al ragù', quantity: 1, price: 14 }, { name: 'House wine 0.5 l', quantity: 1, price: 12 }, { name: 'Tiramisù', quantity: 2, price: 13 }, { name: 'Sparkling water', quantity: 3, price: 9 }],
  extras: [{ name: 'Service 10%', amount: 5.95 }], total: 65.45,
}
const said = { description: 'Dinner', amount: 60, currency: 'EUR', date: null, paid: [{ person: 1, amount: null }], split: 'equal', shares: [], items: [], unclear: [] }
const sentences = {
  'Amounts for each': { ...said, split: 'amounts', shares: [{ person: 2, value: 25 }, { person: 3, value: 15 }, { person: 1, value: null }] },
  'Only two of us': { ...said, description: 'Taxi', shares: [{ person: 1, value: null }, { person: 2, value: null }] },
  'Two payers': { ...said, paid: [{ person: 1, amount: 40 }, { person: 2, amount: 20 }], split: 'percent', shares: [{ person: 1, value: 50 }, { person: 2, value: 50 }] },
  'Things we had': { ...said, amount: 33, split: 'items', items: [{ name: 'Pizza', price: 12, people: [2] }, { name: 'Wine', price: 18, people: [1, 2] }] },
  'Does not add up': { ...said, split: 'amounts', shares: [{ person: 2, value: 20 }], unclear: ['Zed'] },
}
/** Google refuses formats like this for real: "too many states for serving". */
const refuses = schema => /"(?:max|min)(?:Items|imum|Length)"/.test(JSON.stringify(schema))

export const fakeGemini = port => http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk
  const send = (status, x) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(x))
  const ask = JSON.parse(body), image = Buffer.from(ask.input?.find(x => x.type === 'image')?.data ?? '', 'base64').toString('latin1')
  if (req.url !== '/v1beta/interactions' || req.headers['x-goog-api-key'] !== 'local' || ask.store !== false) return send(400, { error: { code: 'bad_request', message: 'Unexpected request' } })
  const strict = Boolean(ask.response_format?.schema)
  if (strict && (refuses(ask.response_format.schema) || image.endsWith('STATES'))) return send(400, { error: { code: 'invalid_request', message: 'The specified schema produces a constraint that has too many states for serving.' } })
  // The tests put one of these words after the end of the picture.
  if (image.endsWith('BUSY')) return send(429, { error: { code: 'too_many_requests', message: 'Quota exceeded' } })
  if (!image) {
    const answer = sentences[JSON.parse(ask.input[0].text.split('What was said:\n')[1].split('\n')[0])]
    return answer ? send(200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(answer) }] }] }) : send(503, { error: { code: 'unavailable', message: 'Overloaded' } })
  }
  const text = !strict ? `\`\`\`json\n${JSON.stringify(receipt)}\n\`\`\`` : image.endsWith('CAT') ? JSON.stringify({ is_receipt: false, merchant: null, date: null, currency: null, items: [], extras: [], total: null }) : image.endsWith('CUT') ? '{"is_receipt": tr' : JSON.stringify(receipt)
  setTimeout(() => send(200, { object: 'interaction', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] }), 600)
}).listen(port, '127.0.0.1')
