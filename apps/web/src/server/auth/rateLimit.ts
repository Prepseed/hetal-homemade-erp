/** Per-process sliding window. Enough for one instance; move to the database before running several. */
const store = globalThis as unknown as { hetalHits?: Map<string, number[]> };

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const hits = (store.hetalHits ??= new Map<string, number[]>());
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
  return recent.length <= max;
}

export function forgetHits(key: string): void {
  store.hetalHits?.delete(key);
}

/** Whether `max` have been counted in the window, without counting this one. */
export function tooMany(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  return (store.hetalHits?.get(key) ?? []).filter((t) => now - t < windowMs).length >= max;
}
