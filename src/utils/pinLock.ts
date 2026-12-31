const PIN_STORAGE_KEY = 'klipfoto_history_pin';

interface StoredPinPayload {
  salt: string;
  hash: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPinWithSalt(pin: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}:klipfoto_v1`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function readStoredPin(): StoredPinPayload | null {
  try {
    const raw = localStorage.getItem(PIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPinPayload>;
    if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string' && parsed.hash.length >= 32) {
      return {salt: parsed.salt, hash: parsed.hash};
    }
  } catch {
    // ignore malformed entry
  }
  return null;
}

export function hasHistoryPin(): boolean {
  return readStoredPin() !== null;
}

export async function setHistoryPin(pin: string): Promise<boolean> {
  if (!/^\d{4}$/.test(pin)) return false;
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const hash = await hashPinWithSalt(pin, salt);
  try {
    localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify({salt, hash} satisfies StoredPinPayload));
    return true;
  } catch {
    return false;
  }
}

export async function verifyHistoryPin(pin: string): Promise<boolean> {
  if (!/^\d{4}$/.test(pin)) return false;
  const stored = readStoredPin();
  if (!stored) return true;
  const candidate = await hashPinWithSalt(pin, stored.salt);
  return candidate === stored.hash;
}

export function clearHistoryPin(): void {
  try {
    localStorage.removeItem(PIN_STORAGE_KEY);
  } catch {
    // ignore
  }
}
