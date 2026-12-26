/**
 * App PIN Lock service.
 * - Stores ONLY random-salted WebCrypto SHA-256 hashes (never plaintext PINs).
 * - Never logs or displays PIN values.
 * - Manages per-account rate limiting with growing delay after 5 failed attempts.
 */

const APP_PIN_HASHES_KEY = 'amelina_app_pin_hashes_v1';
const APP_PIN_RATE_LIMIT_KEY = 'amelina_app_pin_rate_v1';

export const PIN_MAX_ATTEMPTS_BEFORE_DELAY = 5;
export const PIN_BASE_DELAY_SECONDS = 30;
export const PIN_MAX_DELAY_SECONDS = 900; // 15 minutes cap
export const BACKGROUND_LOCK_THRESHOLD_MS = 5000; // 5 seconds

export type AppPinSource = 'custom' | 'login_fallback';

interface StoredPinHash {
  salt: string;
  hash: string;
  source?: AppPinSource;
  updatedAt: string;
}

interface StoredRateLimit {
  failedAttempts: number;
  lockedUntil: number; // epoch ms (0 if not delayed)
  backoffLevel: number; // 0 = next delay 30s, 1 = 60s, 2 = 120s, ...
}

function readJsonMap<T>(storageKey: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, T>;
  } catch {
    return {};
  }
}

function writeJsonMap<T>(storageKey: string, map: Record<string, T>): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function generateRandomSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function computeSaltedPinHash(pin: string, salt: string): Promise<string> {
  const cleanPin = pin.trim();
  const payload = `app_pin_v1:${salt}:${cleanPin}`;
  const encoded = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqualHex(a: string, b: string): boolean {
  const aa = a.toLowerCase();
  const bb = b.toLowerCase();
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i += 1) {
    diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  }
  return diff === 0;
}

export function hasLocalAppPin(accountKey: string): boolean {
  if (!accountKey) return false;
  const map = readJsonMap<StoredPinHash>(APP_PIN_HASHES_KEY);
  const entry = map[accountKey];
  return Boolean(entry && typeof entry.salt === 'string' && typeof entry.hash === 'string' && entry.hash.length > 0);
}

/**
 * Returns true only when the user explicitly created/changed a local app PIN
 * (source === 'custom'). Legacy entries without a source field or auto-captured
 * login fallback hashes return false so backend PIN verification remains intact.
 */
export function hasExplicitAppPin(accountKey: string): boolean {
  if (!accountKey) return false;
  const map = readJsonMap<StoredPinHash>(APP_PIN_HASHES_KEY);
  const entry = map[accountKey];
  return Boolean(
    entry &&
      typeof entry.salt === 'string' &&
      typeof entry.hash === 'string' &&
      entry.hash.length > 0 &&
      entry.source === 'custom'
  );
}

export async function setLocalAppPin(
  accountKey: string,
  pin: string,
  source: AppPinSource = 'custom'
): Promise<void> {
  const cleanPin = pin.trim();
  if (!accountKey || !/^\d{4}$/.test(cleanPin)) return;
  const salt = generateRandomSaltHex(16);
  const hash = await computeSaltedPinHash(cleanPin, salt);
  const map = readJsonMap<StoredPinHash>(APP_PIN_HASHES_KEY);
  map[accountKey] = {
    salt,
    hash,
    source,
    updatedAt: new Date().toISOString(),
  };
  writeJsonMap(APP_PIN_HASHES_KEY, map);
}

export async function verifyLocalAppPin(accountKey: string, pin: string): Promise<boolean> {
  const cleanPin = pin.trim();
  if (!accountKey || !/^\d{4}$/.test(cleanPin)) return false;
  const map = readJsonMap<StoredPinHash>(APP_PIN_HASHES_KEY);
  const entry = map[accountKey];
  if (!entry || !entry.salt || !entry.hash) return false;
  const computed = await computeSaltedPinHash(cleanPin, entry.salt);
  return constantTimeEqualHex(computed, entry.hash);
}

export function removeLocalAppPin(accountKey: string): void {
  if (!accountKey) return;
  const hashes = readJsonMap<StoredPinHash>(APP_PIN_HASHES_KEY);
  if (accountKey in hashes) {
    delete hashes[accountKey];
    writeJsonMap(APP_PIN_HASHES_KEY, hashes);
  }
  clearRateLimit(accountKey);
}

export function getRateLimitStatus(accountKey: string): {
  failedAttempts: number;
  lockedUntil: number;
  remainingSeconds: number;
  attemptsLeftBeforeDelay: number;
} {
  if (!accountKey) {
    return {
      failedAttempts: 0,
      lockedUntil: 0,
      remainingSeconds: 0,
      attemptsLeftBeforeDelay: PIN_MAX_ATTEMPTS_BEFORE_DELAY,
    };
  }
  const map = readJsonMap<StoredRateLimit>(APP_PIN_RATE_LIMIT_KEY);
  const entry = map[accountKey];
  if (!entry) {
    return {
      failedAttempts: 0,
      lockedUntil: 0,
      remainingSeconds: 0,
      attemptsLeftBeforeDelay: PIN_MAX_ATTEMPTS_BEFORE_DELAY,
    };
  }
  const now = Date.now();
  const remainingMs = entry.lockedUntil > now ? entry.lockedUntil - now : 0;
  const remainingSeconds = remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  const attemptsLeftBeforeDelay = Math.max(0, PIN_MAX_ATTEMPTS_BEFORE_DELAY - (entry.failedAttempts % PIN_MAX_ATTEMPTS_BEFORE_DELAY));
  return {
    failedAttempts: entry.failedAttempts,
    lockedUntil: remainingMs > 0 ? entry.lockedUntil : 0,
    remainingSeconds,
    attemptsLeftBeforeDelay: remainingSeconds > 0 ? 0 : attemptsLeftBeforeDelay,
  };
}

export function recordFailedPinAttempt(
  accountKey: string,
  serverLockedUntilIso?: string
): {
  failedAttempts: number;
  lockedUntil: number;
  remainingSeconds: number;
  attemptsLeftBeforeDelay: number;
  justDelayed: boolean;
} {
  const map = readJsonMap<StoredRateLimit>(APP_PIN_RATE_LIMIT_KEY);
  const prev: StoredRateLimit = map[accountKey] || {
    failedAttempts: 0,
    lockedUntil: 0,
    backoffLevel: 0,
  };

  const now = Date.now();
  const nextFailed = prev.failedAttempts + 1;
  let nextLockedUntil = prev.lockedUntil > now ? prev.lockedUntil : 0;
  let nextBackoff = prev.backoffLevel;
  let justDelayed = false;

  if (serverLockedUntilIso) {
    const serverMs = Date.parse(serverLockedUntilIso);
    if (Number.isFinite(serverMs) && serverMs > now) {
      nextLockedUntil = Math.max(nextLockedUntil, serverMs);
      justDelayed = true;
    }
  }

  if (nextFailed >= PIN_MAX_ATTEMPTS_BEFORE_DELAY && nextFailed % PIN_MAX_ATTEMPTS_BEFORE_DELAY === 0) {
    const delaySeconds = Math.min(
      PIN_MAX_DELAY_SECONDS,
      PIN_BASE_DELAY_SECONDS * Math.pow(2, prev.backoffLevel)
    );
    nextLockedUntil = Math.max(nextLockedUntil, now + delaySeconds * 1000);
    nextBackoff = prev.backoffLevel + 1;
    justDelayed = true;
  }

  map[accountKey] = {
    failedAttempts: nextFailed,
    lockedUntil: nextLockedUntil,
    backoffLevel: nextBackoff,
  };
  writeJsonMap(APP_PIN_RATE_LIMIT_KEY, map);

  const remainingSeconds = nextLockedUntil > now ? Math.ceil((nextLockedUntil - now) / 1000) : 0;
  const attemptsLeftBeforeDelay =
    remainingSeconds > 0
      ? 0
      : Math.max(0, PIN_MAX_ATTEMPTS_BEFORE_DELAY - (nextFailed % PIN_MAX_ATTEMPTS_BEFORE_DELAY));

  return {
    failedAttempts: nextFailed,
    lockedUntil: nextLockedUntil,
    remainingSeconds,
    attemptsLeftBeforeDelay,
    justDelayed,
  };
}

export function clearRateLimit(accountKey: string): void {
  if (!accountKey) return;
  const map = readJsonMap<StoredRateLimit>(APP_PIN_RATE_LIMIT_KEY);
  if (accountKey in map) {
    delete map[accountKey];
    writeJsonMap(APP_PIN_RATE_LIMIT_KEY, map);
  }
}
