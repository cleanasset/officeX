import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, occupant } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { isValidUuid } from "@/lib/rent-roll/uuid";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";
import { eq, and, sql } from "drizzle-orm";

/**
 * POST /api/contracts/[id]/assign
 * Lease Assignment (UAT-16-01): Transfers an active lease to a new occupant entity
 * in the same organization with effective date, version bump, and full audit log.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_ASSIGN_ROLES = new Set(["owner", "org_admin", "owner_principal", "approver", "super_admin"]);
    if (!auth.isSuperAdmin && !ALLOWED_ASSIGN_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to assign lease" }, { status: 403 });
    }

    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const newOccupantId = body.new_occupant_id || body.occupant_id;
    const effectiveDate = String(body.effective_date || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10)).trim();
    const reason = String(body.reason || "Lease assignment executed").trim();

    if (!isValidUuid(newOccupantId)) {
      return NextResponse.json({ error: "Valid new_occupant_id is required" }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      return NextResponse.json({ error: "effective_date must be YYYY-MM-DD" }, { status: 400 });
    }

    const [existing] = await db
      .select()
      .from(contract)
      .where(and(eq(contract.id, id), sql`${contract.deleted_at} IS NULL`))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }
    if (!auth.isSuperAdmin && existing.org_id !== auth.orgId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (existing.occupant_id === newOccupantId) {
      return NextResponse.json({ error: "New occupant must be different from current occupant" }, { status: 400 });
    }

    const [newOcc] = await db
      .select({ id: occupant.id, org_id: occupant.org_id, occupant_name: occupant.occupant_name })
      .from(occupant)
      .where(and(eq(occupant.id, newOccupantId), sql`${occupant.deleted_at} IS NULL`))
      .limit(1);

    if (!newOcc || newOcc.org_id !== existing.org_id) {
      return NextResponse.json({ error: "Target occupant not found in this organization" }, { status: 404 });
    }

    const previousOccupantId = existing.occupant_id;
    const nextVersion = (Number(existing.version) || 1) + 1;
    const assignmentNote = `[Assigned ${effectiveDate} v${nextVersion}] From ${previousOccupantId} to ${newOcc.occupant_name} (${newOcc.id}). Reason: ${reason}`;

    const [updated] = await db
      .update(contract)
      .set({
        occupant_id: newOccupantId,
        version: nextVersion,
        remarks: existing.remarks ? `${existing.remarks}\n${assignmentNote}` : assignmentNote,
        updated_by: auth.userId,
        updated_at: new Date(),
      })
      .where(eq(contract.id, id))
      .returning();

    await writeRentRollAuditLog({
      orgId: existing.org_id,
      actorEmail: auth.userEmail,
      actorRole: auth.role,
      leaseId: existing.id,
      entityName: `contract:${existing.contract_code}`,
      action: "LEASE_ASSIGNED",
      oldValues: { occupant_id: previousOccupantId, version: existing.version },
      newValues: { occupant_id: newOccupantId, effective_date: effectiveDate, reason, version: nextVersion },
    });

    return NextResponse.json({
      success: true,
      contract: updated,
      version: nextVersion,
      previous_occupant_id: previousOccupantId,
      new_occupant_id: newOccupantId,
    });
  } catch (err) {
    console.error("POST /api/contracts/[id]/assign error:", err);
    return NextResponse.json({ error: sanitizeApiError(err, "Failed to assign lease") }, { status: 500 });
  }
}
