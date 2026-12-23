/** Like Map.groupBy, which older phones don't have yet. */
export function groupBy<T, K>(list: T[], key: (x: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const x of list) { const k = key(x), g = out.get(k); if (g) g.push(x); else out.set(k, [x]) }
  return out
}
