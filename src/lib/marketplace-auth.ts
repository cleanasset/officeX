import { db } from "@/db";
import { users } from "@/db/schema";
import { marketplaceOwners } from "@/db/marketplace-schema";
import { eq, or } from "drizzle-orm";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the caller's actual `public.users.id` UUID when present in PostgreSQL,
 * preventing FK violations when deterministic session UUIDs don't have a row in `users`.
 */
export async function resolveMarketplaceDbUserId(
  auth: RentRollAuthContext | null | undefined
): Promise<string | null> {
  if (!auth?.isAuthenticated) return null;
  const conds: any[] = [];
  if (auth.userId && UUID_RE.test(auth.userId)) {
    conds.push(eq(users.id, auth.userId));
  }
  if (auth.userEmail) {
    conds.push(eq(users.email, auth.userEmail.trim().toLowerCase()));
  }
  if (conds.length === 0) return null;

  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(conds.length === 1 ? conds[0] : or(...conds))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Resolves all `marketplace_owners.id` values owned by the authenticated caller.
 */
export async function resolveCallerMarketplaceOwnerIds(
  auth: RentRollAuthContext | null | undefined
): Promise<string[]> {
  if (!auth?.isAuthenticated) return [];
  const conds: any[] = [];
  const dbUserId = await resolveMarketplaceDbUserId(auth);
  if (dbUserId) {
    conds.push(eq(marketplaceOwners.userId, dbUserId));
  } else if (auth.userId && UUID_RE.test(auth.userId)) {
    conds.push(eq(marketplaceOwners.userId, auth.userId));
  }
  if (auth.userEmail) {
    conds.push(eq(marketplaceOwners.email, auth.userEmail.trim().toLowerCase()));
  }
  if (conds.length === 0) return [];

  const rows = await db
    .select({ id: marketplaceOwners.id })
    .from(marketplaceOwners)
    .where(conds.length === 1 ? conds[0] : or(...conds));
  return rows.map((r) => r.id);
}
