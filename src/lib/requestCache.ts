interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  updatedAt: number;
}

const memoryCache = new Map<string, CacheEntry<any>>();
const inFlightRequests = new Map<string, Promise<any>>();

/**
 * Peek a cached entry synchronously.
 * Returns null if missing; otherwise includes `fresh` so callers can
 * render stale data immediately and revalidate in the background.
 */
export function getCached<T>(key: string): { value: T; fresh: boolean; updatedAt: number } | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  return {
    value: entry.value as T,
    fresh: Date.now() < entry.expiresAt,
    updatedAt: entry.updatedAt,
  };
}

export function setCached<T>(key: string, value: T, ttlMs: number): void {
  const now = Date.now();
  memoryCache.set(key, {
    value,
    expiresAt: now + ttlMs,
    updatedAt: now,
  });
}

/**
 * Deduplicate identical concurrent in-flight requests and optionally serve fresh
 * cached responses. Only caches when `shouldCache(value)` returns true.
 */
export async function fetchDeduped<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: {
    ttlMs?: number;
    force?: boolean;
    shouldCache?: (value: T) => boolean;
  } = {}
): Promise<T> {
  const { ttlMs = 30_000, force = false, shouldCache = () => true } = options;

  if (!force && ttlMs > 0) {
    const hit = getCached<T>(key);
    if (hit && hit.fresh) {
      return hit.value;
    }
  }

  const existing = inFlightRequests.get(key);
  if (existing && !force) {
    return existing as Promise<T>;
  }

  let settledRef: Promise<T> | undefined;
  const promise = (async () => {
    try {
      const value = await fetcher();
      if (ttlMs > 0 && shouldCache(value)) {
        setCached(key, value, ttlMs);
      }
      return value;
    } finally {
      if (settledRef && inFlightRequests.get(key) === settledRef) {
        inFlightRequests.delete(key);
      }
    }
  })();
  settledRef = promise;

  inFlightRequests.set(key, promise);
  return promise;
}

export function invalidateCachePrefix(prefix: string): void {
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
  for (const key of Array.from(inFlightRequests.keys())) {
    if (key.startsWith(prefix)) {
      inFlightRequests.delete(key);
    }
  }
}

export function clearAllCache(): void {
  memoryCache.clear();
  inFlightRequests.clear();
}
