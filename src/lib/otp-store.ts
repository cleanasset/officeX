import { normalizeIdentifier } from '@/lib/auth-utils';
import { timingSafeEqualStr } from '@/lib/password-utils';
import crypto from 'crypto';

interface OtpRecord {
  code: string;
  expiresAt: number;
  attempts: number;
  createdAt: number;
}

import fs from "fs";
import path from "path";
import os from "os";

const OTP_DIR = process.env.NODE_ENV === "production" || process.env.VERCEL
  ? path.join(os.tmpdir(), "data")
  : path.join(/*turbopackIgnore: true*/ process.cwd(), "data");
const OTP_FILE = path.join(OTP_DIR, "otps.json");

function readOtpDiskStore(): Map<string, OtpRecord> {
  const map = new Map<string, OtpRecord>();
  try {
    if (fs.existsSync(OTP_FILE)) {
      const content = fs.readFileSync(OTP_FILE, "utf8");
      const parsed = JSON.parse(content);
      for (const [k, v] of Object.entries(parsed)) {
        map.set(k, v as OtpRecord);
      }
    }
  } catch (e) {
    // Graceful fallback
  }
  return map;
}

function writeOtpDiskStore(map: Map<string, OtpRecord>) {
  try {
    if (!fs.existsSync(OTP_DIR)) {
      fs.mkdirSync(OTP_DIR, { recursive: true });
    }
    const obj: Record<string, OtpRecord> = {};
    for (const [k, v] of map.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(OTP_FILE, JSON.stringify(obj, null, 2), "utf8");
  } catch (e) {
    // Graceful fallback
  }
}

// Global OTP map preserved across Next.js API re-evaluations
const globalForOtp = globalThis as unknown as {
  _officexOtpStore?: Map<string, OtpRecord>;
};

const otpStore: Map<string, OtpRecord> =
  globalForOtp._officexOtpStore || readOtpDiskStore();

globalForOtp._officexOtpStore = otpStore;

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds

function scopedOtpKey(identifier: string, purpose: string = 'login'): string {
  const cleanPurpose = (purpose || 'login').trim().toLowerCase();
  return `${cleanPurpose}:${normalizeIdentifier(identifier)}`;
}

export function generateAndStoreOtp(
  identifier: string,
  purpose: string = 'login'
): {
  code: string;
  cooldownRemaining?: number;
  error?: string;
} {
  const storeKey = scopedOtpKey(identifier, purpose);
  const existing = otpStore.get(storeKey);
  const now = Date.now();

  // Enforce 30-second resend cooldown
  if (existing && now - existing.createdAt < RESEND_COOLDOWN_MS) {
    const remaining = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.createdAt)) / 1000);
    return {
      code: "",
      cooldownRemaining: remaining,
      error: `Please wait ${remaining} seconds before requesting a new verification code.`,
    };
  }

  // Generate cryptographically secure random 6-digit numeric OTP
  const code = crypto.randomInt(100000, 1000000).toString();

  otpStore.set(storeKey, {
    code,
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    createdAt: now,
  });
  writeOtpDiskStore(otpStore);

  return { code };
}

export function verifyStoredOtp(
  identifier: string,
  userCode: string,
  consume: boolean = true,
  purpose: string = 'login'
): { valid: boolean; error?: string } {
  const storeKey = scopedOtpKey(identifier, purpose);
  const cleanCode = userCode.trim();
  let existing = otpStore.get(storeKey);

  // If not found in current memory worker, read from disk
  if (!existing) {
    const diskMap = readOtpDiskStore();
    existing = diskMap.get(storeKey);
    if (existing) {
      otpStore.set(storeKey, existing);
    }
  }

  const now = Date.now();

  if (!existing) {
    return {
      valid: false,
      error: "No active verification code found. Please request a new code.",
    };
  }

  if (now > existing.expiresAt) {
    otpStore.delete(storeKey);
    writeOtpDiskStore(otpStore);
    return {
      valid: false,
      error: "Verification code has expired. Please request a new one.",
    };
  }

  if (existing.attempts >= MAX_ATTEMPTS) {
    otpStore.delete(storeKey);
    writeOtpDiskStore(otpStore);
    return {
      valid: false,
      error: "Too many failed attempts. For your security, this code has been invalidated. Please request a new one.",
    };
  }

  if (!timingSafeEqualStr(existing.code, cleanCode)) {
    existing.attempts += 1;
    writeOtpDiskStore(otpStore);
    const remaining = MAX_ATTEMPTS - existing.attempts;
    return {
      valid: false,
      error: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
    };
  }

  // Code is valid!
  if (consume) {
    otpStore.delete(storeKey);
    writeOtpDiskStore(otpStore);
  } else {
    const verifyCount = ((existing as any).verifyCount || 0) + 1;
    (existing as any).verifyCount = verifyCount;
    (existing as any).verified = true;
    if (verifyCount >= 3) {
      otpStore.delete(storeKey);
    }
    writeOtpDiskStore(otpStore);
  }
  return { valid: true };
}

export function isOtpVerified(identifier: string, purpose: string = 'login'): boolean {
  const storeKey = scopedOtpKey(identifier, purpose);
  const existing = otpStore.get(storeKey);
  return Boolean(existing && (existing as any).verified);
}
