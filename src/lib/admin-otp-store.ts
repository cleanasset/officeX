import crypto from 'crypto';
import { fetchDbFromCloud, persistDbToCloud } from '@/lib/cloud-db-sync';
import { timingSafeEqualStr } from '@/lib/password-utils';

interface AdminOtpRecord {
  codeHash: string;
  expiresAt: number;
  attempts: number;
  createdAt: number;
}

const TTL_MS = 10 * 60 * 1000;
const COOLDOWN_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;

function keyFor(email: string): string {
  const clean = email.trim().toLowerCase();
  const digest = crypto.createHash('sha256').update(clean).digest('hex').slice(0, 24);
  return `admin_otp_${digest}`;
}

function hashCode(email: string, code: string): string {
  return crypto
    .createHash('sha256')
    .update(`${email.trim().toLowerCase()}:${code.trim()}`)
    .digest('hex');
}

export async function generateAdminOtp(email: string): Promise<{
  code: string;
  cooldownRemaining?: number;
  error?: string;
}> {
  const kvKey = keyFor(email);
  const existing = (await fetchDbFromCloud(kvKey)) as AdminOtpRecord | null;
  const now = Date.now();

  if (existing && now - existing.createdAt < COOLDOWN_MS) {
    const remaining = Math.ceil((COOLDOWN_MS - (now - existing.createdAt)) / 1000);
    return {
      code: '',
      cooldownRemaining: remaining,
      error: `Please wait ${remaining} seconds before requesting a new verification code.`,
    };
  }

  const code = crypto.randomInt(100000, 1000000).toString();
  const record: AdminOtpRecord = {
    codeHash: hashCode(email, code),
    expiresAt: now + TTL_MS,
    attempts: 0,
    createdAt: now,
  };
  await persistDbToCloud(record, kvKey);
  return { code };
}

export async function verifyAdminOtp(email: string, userCode: string): Promise<{
  valid: boolean;
  error?: string;
}> {
  const kvKey = keyFor(email);
  const existing = (await fetchDbFromCloud(kvKey)) as AdminOtpRecord | null;
  const now = Date.now();

  if (!existing || !existing.codeHash) {
    return { valid: false, error: 'No active verification code found. Please request a new code.' };
  }

  if (now > existing.expiresAt) {
    await persistDbToCloud({}, kvKey);
    return { valid: false, error: 'Verification code has expired. Please request a new one.' };
  }

  if (existing.attempts >= MAX_ATTEMPTS) {
    await persistDbToCloud({}, kvKey);
    return { valid: false, error: 'Too many failed attempts. Please request a new verification code.' };
  }

  const expected = hashCode(email, userCode);
  if (!timingSafeEqualStr(existing.codeHash, expected)) {
    const nextAttempts = existing.attempts + 1;
    await persistDbToCloud(
      nextAttempts >= MAX_ATTEMPTS ? {} : { ...existing, attempts: nextAttempts },
      kvKey
    );
    const remaining = Math.max(0, MAX_ATTEMPTS - nextAttempts);
    return {
      valid: false,
      error: remaining > 0
        ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : 'Too many failed attempts. Please request a new verification code.',
    };
  }

  // Consume code on success
  await persistDbToCloud({}, kvKey);
  return { valid: true };
}
