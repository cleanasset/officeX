import { db } from "@/db";
import { rentRollAuditLogs, users } from "@/db/schema";
import { eq } from "drizzle-orm";

/**
 * Resolves a valid `users.id` UUID for `rent_roll_audit_logs.changed_by` FK.
 * Never passes an unverified synthetic deterministic ID (`auth.userId`), which may not
 * exist in `users.id` and would violate `rent_roll_audit_logs_changed_by_users_id_fk`.
 */
export async function resolveAuditActorUserId(
  actorEmail?: string | null,
  dbHandle: any = db
): Promise<string | null> {
  const email = String(actorEmail || "").trim().toLowerCase();
  if (!email) return null;
  try {
    const [row] = await dbHandle
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return row?.id || null;
  } catch {
    return null;
  }
}

export async function writeRentRollAuditLog(params: {
  tx?: any;
  orgId: string;
  actorEmail?: string | null;
  actorRole?: string | null;
  leaseId?: string | null;
  entityName: string;
  action: string;
  oldValues?: Record<string, any> | null;
  newValues?: Record<string, any> | null;
}) {
  const dbHandle = params.tx || db;
  const changedBy = await resolveAuditActorUserId(params.actorEmail, dbHandle);
  await dbHandle.insert(rentRollAuditLogs).values({
    leaseId: params.leaseId || null,
    entityName: params.entityName,
    action: params.action,
    oldValues: params.oldValues || null,
    newValues: {
      orgId: params.orgId,
      actorEmail: params.actorEmail || "Unknown",
      actorRole: params.actorRole || "owner",
      ...(params.newValues || {}),
    },
    changedBy,
  });
}
