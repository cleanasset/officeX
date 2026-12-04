/**
 * Password Hashing & Verification Utilities
 * Uses bcryptjs for portable password hashing (pure JS, works on Vercel/Edge).
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;

export const SENTINEL_PASSWORD_HASHES = new Set([
  'SUPABASE_AUTH_MANAGED',
  'INVITED_DELEGATION',
  'GOOGLE_OAUTH_MANAGED',
]);

/**
 * Returns true when `storedHash` is a placeholder marker rather than a bcrypt hash.
 */
export function isSentinelPasswordHash(storedHash?: string | null): boolean {
  if (!storedHash || typeof storedHash !== 'string') return true;
  const trimmed = storedHash.trim();
  if (!trimmed) return true;
  if (SENTINEL_PASSWORD_HASHES.has(trimmed)) return true;
  return !isBcryptHash(trimmed);
}

/**
 * Hash a plain-text password using bcrypt with 12 salt rounds.
 */
export async function hashPassword(plainText: string): Promise<string> {
  return bcrypt.hash(plainText, SALT_ROUNDS);
}

/**
 * Compare a plain-text password strictly against a stored bcrypt hash.
 * Non-bcrypt or sentinel placeholder strings always fail verification.
 */
export async function verifyPassword(plainText: string, storedHash: string): Promise<boolean> {
  if (!plainText || plainText.length > 128 || !storedHash || !isBcryptHash(storedHash)) {
    return false;
  }
  return bcrypt.compare(plainText, storedHash);
}

/**
 * Constant-time string equality check for sensitive secrets (e.g. env tokens).
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Check if a stored hash is already bcrypt-hashed.
 */
export function isBcryptHash(hash: string): boolean {
  return hash.startsWith('$2a$') || hash.startsWith('$2b$') || hash.startsWith('$2y$');
}

/**
 * Validate password strength (minimum 8 chars, at least 1 uppercase, 1 lowercase, 1 digit).
 */
export function validatePasswordStrength(password: string): { valid: boolean; message?: string } {
  if (!password || password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (Buffer.byteLength(password, 'utf8') > 128) {
    return { valid: false, message: 'Password must not exceed 128 bytes.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one lowercase letter.' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one digit.' };
  }
  return { valid: true };
}
