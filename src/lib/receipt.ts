// Turns what the receipt reader found into the "By item" split, and prepares photos for it.
import { allocate, CURRENCIES, decimals, parseMoney, toInput } from './money'
import type { Item } from './types'

export interface Extra { name: string; amount: number }
export interface Receipt { description: string; date: string | null; currency: string; total: number; items: Item[]; extras: Extra[] }

const words = (x: unknown, max: number) => typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** Checks every field, because a reader can be wrong in any of them. Null when there is nothing to split. */
export function toReceipt(answer: unknown, home: string, today: string): Receipt | null {
  const a = (answer ?? {}) as Record<string, unknown>, list = (x: unknown) => (Array.isArray(x) ? x : []).filter(i => i && typeof i === 'object') as Record<string, unknown>[]
  const code = words(a.currency, 3).toUpperCase(), currency = CURRENCIES.includes(code) ? code : home
  const minor = (x: unknown) => { const n = typeof x === 'number' && Number.isFinite(x) ? Math.round(Number((x * 10 ** decimals(currency)).toPrecision(15))) : 0; return Number.isSafeInteger(n) ? n : 0 }
  const items: Item[] = [], extras: Extra[] = []
  for (const x of list(a.items).slice(0, 150)) {
    const amount = minor(x.price), count = Math.round(Number(x.quantity)), name = words(x.name, 80).replace(count > 1 ? new RegExp(`^${count}\\s?[x×*]\\s+(?=\\p{L})`, 'iu') : /^1\s?[x×*]\s+(?=\p{L})/iu, '') || 'Item' // the quantity is added below
    if (amount > 0) items.push({ name: count > 1 && count < 100 && Math.abs(Number(x.quantity) - count) < 1e-6 ? `${count} × ${name}` : name, amount: toInput(amount, currency), people: [] })
    else if (amount < 0) extras.push({ name, amount }) // a refund or coupon printed among the items
  }
  for (const x of list(a.extras).slice(0, 20)) { const amount = minor(x.amount); if (amount) extras.push({ name: words(x.name, 40) || (amount < 0 ? 'Discount' : 'Fee'), amount }) }
  const sum = items.reduce((t, i) => t + parseMoney(i.amount, currency)!, 0) + extras.reduce((t, x) => t + x.amount, 0), total = minor(a.total) > 0 ? minor(a.total) : sum
  if (!items.length || total <= 0) return null
  const date = words(a.date, 10), oldest = `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && date <= today && date > oldest // a misread year is worse than today's date
  return { description: words(a.merchant, 80), date: valid ? date : null, currency, total, items, extras }
}

/** How many portions a line such as "3 × Beer" has, when they can be given to different people. */
export const portions = (item: Item) => { const n = Number(item.name.match(/^(\d{1,2}) × \S/)?.[1] ?? 1); return n > 1 && n <= 20 ? n : 1 }

/** "3 × Beer, 9.00" becomes three lines of 3.00. */
export function separate(item: Item, currency: string): Item[] {
  const n = portions(item), amount = parseMoney(item.amount, currency)
  if (n < 2 || !amount || amount < n) return [item]
  return allocate(amount, Array(n).fill(1)).map(x => ({ ...item, name: item.name.replace(/^\d+ × /, ''), amount: toInput(x, currency) }))
}

/** What the items and extras come to, to compare with the total. */
export const receiptSum = (items: Item[], extras: Extra[], currency: string) =>
  items.reduce((t, i) => t + (parseMoney(i.amount, currency) ?? 0), 0) + extras.reduce((t, x) => t + x.amount, 0)

async function load(file: File): Promise<CanvasImageSource & { width: number; height: number }> {
  const url = URL.createObjectURL(file)
  try { const img = new Image(); img.src = url; await img.decode(); return img } // browsers turn it upright by themselves
  finally { setTimeout(() => URL.revokeObjectURL(url), 10_000) }
}

/** Shrinks a photo to what is needed for reading it, as base64 JPEG. Redrawing also drops the hidden data, such as where it was taken. */
export async function shrink(file: File): Promise<string> {
  let img
  try { img = await load(file) } catch { throw new Error('This picture can’t be opened here. Try a JPEG or PNG.') }
  const scale = Math.min(1, 3200 / Math.max(img.width, img.height), Math.sqrt(4e6 / (img.width * img.height)))
  const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale))
  const pen = canvas.getContext('2d')!; pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); pen.imageSmoothingQuality = 'high'; pen.drawImage(img, 0, 0, canvas.width, canvas.height)
  for (const quality of [.85, .6]) { const data = canvas.toDataURL('image/jpeg', quality).split(',')[1] ?? ''; if (data.length < 3_500_000) { if (!data) break; return data } }
  throw new Error('This picture is too large. Try taking it again from closer.')
}
