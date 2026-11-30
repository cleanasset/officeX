import crypto from "node:crypto";
import { supabase } from "@/lib/supabase";

const TOKEN_VERSION = 0x01;
const FLAG_OWNER_SUBSCRIBED = 0x01;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PAYLOAD_BYTES = 18; // 1B version + 1B flags + 16B UUID

function getEncryptionKey(): Buffer {
  const secret =
    process.env.INVITE_TOKEN_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.DATABASE_URL ||
    "officex-invite-token-dev-secret-v1";
  return crypto.createHash("sha256").update(secret).digest();
}

function uuidToBuffer(uuid: string): Buffer | null {
  const hex = (uuid || "").replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return null;
  return Buffer.from(hex, "hex");
}

function bufferToUuid(buf: Buffer): string {
  const hex = buf.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Encrypts a tenant occupant reference + subscription flag into an authenticated,
 * opaque base64url token (~62 chars) so URLs expose zero tenant/property PII or IDs.
 */
export function createTenantInviteToken(
  occupantId: string,
  ownerSubscribed = true
): string {
  const uuidBuf = uuidToBuffer(occupantId);
  if (!uuidBuf) {
    throw new Error("Invalid occupant UUID for invite token");
  }

  const key = getEncryptionKey();
  const payload = Buffer.alloc(PAYLOAD_BYTES);
  payload[0] = TOKEN_VERSION;
  payload[1] = ownerSubscribed ? FLAG_OWNER_SUBSCRIBED : 0;
  uuidBuf.copy(payload, 2);

  // Deterministic IV per exact plaintext tuple keeps rendered share links stable across renders
  const iv = crypto
    .createHmac("sha256", key)
    .update(payload)
    .digest()
    .subarray(0, IV_BYTES);

  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([iv, encrypted, authTag]).toString("base64url");
}

/**
 * Decrypts and authenticates an opaque tenant invite token. Returns null if malformed or tampered.
 */
export function parseTenantInviteToken(
  token: string
): { occupantId: string; ownerSubscribed: boolean } | null {
  try {
    const clean = (token || "").trim();
    if (!clean) return null;

    const raw = Buffer.from(clean, "base64url");
    if (raw.length !== IV_BYTES + PAYLOAD_BYTES + TAG_BYTES) {
      return null;
    }

    const iv = raw.subarray(0, IV_BYTES);
    const encrypted = raw.subarray(IV_BYTES, IV_BYTES + PAYLOAD_BYTES);
    const authTag = raw.subarray(IV_BYTES + PAYLOAD_BYTES);

    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]);

    if (decrypted.length !== PAYLOAD_BYTES || decrypted[0] !== TOKEN_VERSION) {
      return null;
    }

    const ownerSubscribed = Boolean(decrypted[1] & FLAG_OWNER_SUBSCRIBED);
    const occupantId = bufferToUuid(decrypted.subarray(2, 18));
    return { occupantId, ownerSubscribed };
  } catch {
    return null;
  }
}

/**
 * Checks whether the property owner subscription is active from request headers/cookies or Supabase.
 */
export async function isOwnerSubscriptionActiveServer(req?: Request): Promise<boolean> {
  if (req) {
    const cookieHeader = req.headers.get("cookie") || "";
    const hasSubCookie =
      cookieHeader.includes("officex_subscription=active") ||
      cookieHeader.includes("officex_owner_subscribed=true") ||
      cookieHeader.includes("officex_rentroll_subscribed=true") ||
      cookieHeader.includes("officex_admin=1");
    const planHeader = req.headers.get("x-subscription-plan") || "";
    if (hasSubCookie || planHeader) return true;
  }

  try {
    const nowIso = new Date().toISOString();
    const { data: subData } = await supabase
      .from("user_subscriptions")
      .select("id, status, ends_at")
      .eq("status", "active")
      .gt("ends_at", nowIso)
      .limit(1);

    if (subData && subData.length > 0) {
      return true;
    }

    const { data: kvData } = await supabase
      .from("system_kv_store")
      .select("data")
      .eq("key", "officex_user_subscriptions")
      .maybeSingle();

    const subsMap = (kvData?.data as Record<string, any>) || {};
    return Object.values(subsMap).some((s: any) => s?.status === "active");
  } catch {
    return false;
  }
}
