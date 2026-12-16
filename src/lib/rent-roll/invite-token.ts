import crypto from "node:crypto";
import { supabase } from "@/lib/supabase";
import { db } from "@/db";
import { organization } from "@/db/rent-roll-schema";
import { extractVerifiedSession } from "@/lib/auth-server";
import { getDeterministicOrgId } from "@/lib/rent-roll/ensure-org";
import { eq } from "drizzle-orm";

const TOKEN_VERSION = 0x01;
const FLAG_OWNER_SUBSCRIBED = 0x01;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PAYLOAD_BYTES = 18; // 1B version + 1B flags + 16B UUID

function getEncryptionKey(): Buffer {
  const secret =
    process.env.INVITE_TOKEN_SECRET ||
    process.env.AUTH_SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.DATABASE_URL;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("[INVITE_TOKEN] Missing encryption secret in production environment.");
    }
    return crypto
      .createHash("sha256")
      .update("officex-invite-token-local-dev-only-v1")
      .digest();
  }
  return crypto
    .createHmac("sha256", "officex-invite-token-key-derivation-v1")
    .update(secret)
    .digest();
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

export interface DelegationInvitePayload {
  email: string;
  role: string;
  orgId: string;
  exp: number;
}

/**
 * Signs a delegated property/team invitation payload with HMAC-SHA256.
 */
export function createDelegationInviteToken(params: {
  email: string;
  role: string;
  orgId: string;
  ttlDays?: number;
}): string {
  const payload: DelegationInvitePayload = {
    email: params.email.trim().toLowerCase(),
    role: params.role.trim().toLowerCase(),
    orgId: params.orgId.trim(),
    exp: Date.now() + (params.ttlDays || 14) * 86400 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getEncryptionKey())
    .update(`deleg:${encoded}`)
    .digest("base64url");
  return `inv_v1.${encoded}.${sig}`;
}

export function parseDelegationInviteToken(token: string): DelegationInvitePayload | null {
  try {
    const clean = (token || "").trim();
    if (!clean.startsWith("inv_v1.")) return null;
    const parts = clean.split(".");
    if (parts.length !== 3) return null;
    const [, encoded, sig] = parts;
    const expected = crypto
      .createHmac("sha256", getEncryptionKey())
      .update(`deleg:${encoded}`)
      .digest("base64url");
    const bufSig = Buffer.from(sig, "utf8");
    const bufExp = Buffer.from(expected, "utf8");
    if (bufSig.length !== bufExp.length || !crypto.timingSafeEqual(bufSig, bufExp)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as DelegationInvitePayload;
    if (!parsed?.email || !parsed?.role || typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Checks whether the property owner subscription is strictly active via signed session,
 * target organization DB status, or scoped user_subscriptions records.
 * Never trusts spoofable headers (`x-subscription-plan`) or unsigned admin/sub cookies.
 */
export async function isOwnerSubscriptionActiveServer(req?: Request, targetOrgId?: string): Promise<boolean> {
  let verifiedEmail: string | null = null;
  let verifiedOrgId: string | null = targetOrgId || null;

  if (req) {
    const verified = extractVerifiedSession(req);
    if (verified?.isSuperAdmin) return true;
    if (verified?.email) {
      verifiedEmail = verified.email.trim().toLowerCase();
      if (!verifiedOrgId) {
        verifiedOrgId = getDeterministicOrgId(verifiedEmail);
      }
    }
  }

  if (verifiedOrgId) {
    try {
      const [orgRow] = await db
        .select({ status: organization.subscription_status })
        .from(organization)
        .where(eq(organization.id, verifiedOrgId))
        .limit(1);
      if (orgRow?.status === "active") return true;
    } catch {}
  }

  try {
    const nowIso = new Date().toISOString();
    if (verifiedEmail) {
      const { data: subData } = await supabase
        .from("user_subscriptions")
        .select("id, status, ends_at, user_email")
        .eq("status", "active")
        .eq("user_email", verifiedEmail)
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
      const entry = subsMap[verifiedEmail];
      if (entry?.status === "active") return true;
    }

    if (verifiedOrgId) {
      const { data: kvData } = await supabase
        .from("system_kv_store")
        .select("data")
        .eq("key", "officex_user_subscriptions")
        .maybeSingle();

      const subsMap = (kvData?.data as Record<string, any>) || {};
      const orgMatched = Object.entries(subsMap).some(([emailKey, subVal]: [string, any]) => {
        if (subVal?.status !== "active") return false;
        if (subVal?.org_id === verifiedOrgId || subVal?.orgId === verifiedOrgId) return true;
        return emailKey.includes("@") && getDeterministicOrgId(emailKey) === verifiedOrgId;
      });
      if (orgMatched) return true;
    }
    return false;
  } catch {
    return false;
  }
}
