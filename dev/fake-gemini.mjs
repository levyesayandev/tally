// Stands in for Google Gemini on this computer, so receipts can be tried without a key.
// It doesn't look at the picture and always "reads" the same receipt.
import http from 'node:http'

const receipt = {
  is_receipt: true, merchant: 'Trattoria Nonna', date: '2026-12-19', currency: 'EUR',
  items: [{ name: 'Margherita', quantity: 1, price: 11.5 }, { name: 'Tagliatelle al ragù', quantity: 1, price: 14 }, { name: 'House wine 0.5 l', quantity: 1, price: 12 }, { name: 'Tiramisù', quantity: 2, price: 13 }, { name: 'Sparkling water', quantity: 3, price: 9 }],
  extras: [{ name: 'Service 10%', amount: 5.95 }], total: 65.45,
}
export const fakeGemini = port => http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk
  const send = (status, x) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(x))
  const ask = JSON.parse(body), image = Buffer.from(ask.input?.find(x => x.type === 'image')?.data ?? '', 'base64').toString('latin1')
  if (req.url !== '/v1beta/interactions' || req.headers['x-goog-api-key'] !== 'local' || ask.store !== false || !ask.response_format?.schema) return send(400, { error: { code: 'bad_request', message: 'Unexpected request' } })
  // The tests put one of these words after the end of the picture.
  if (image.endsWith('BUSY')) return send(429, { error: { code: 'too_many_requests', message: 'Quota exceeded' } })
  const text = image.endsWith('CAT') ? JSON.stringify({ is_receipt: false, merchant: null, date: null, currency: null, items: [], extras: [], total: null }) : image.endsWith('CUT') ? '{"is_receipt": tr' : JSON.stringify(receipt)
  setTimeout(() => send(200, { object: 'interaction', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] }), 600)
}).listen(port, '127.0.0.1')
