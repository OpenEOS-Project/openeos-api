import { randomInt } from 'crypto';

/** Ohne leicht verwechselbare Zeichen (0/o, 1/i/l). */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const GENERATED_LENGTH = 12;

export const PROMO_CODE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{6,38})[a-z0-9]$/;

export function generatePromoCode(): string {
  return Array.from(
    { length: GENERATED_LENGTH },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join('');
}

/** Code in gespeicherter Form; alles, was keiner sein kann, ist `null`. */
export function normalizePromoCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toLowerCase();
  return PROMO_CODE_PATTERN.test(code) ? code : null;
}
