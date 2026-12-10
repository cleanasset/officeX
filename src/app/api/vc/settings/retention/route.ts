import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcVisits } from "@/db/visitor-compliance-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  canRoleManageVisitorSettings,
  getOrgVcSettings,
  recordVcAuditLog,
  requireVisitorSubscription,
  resolveVisitorOrgIdForCaller,
} from "@/lib/vc-visitor-helpers";
import { and, eq, inArray, lt } from "drizzle-orm";

export const dynamic = "force-dynamic";

// POST /api/vc/settings/retention — Preview or archive closed visitor records past retentionDays (PDF Section 13 & 14)
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleManageVisitorSettings(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const orgId = await resolveVisitorOrgIdForCaller(auth, body.orgId);
    const subErr = await requireVisitorSubscription(orgId, auth.isSuperAdmin);
    if (subErr) return subErr;

    const settings = await getOrgVcSettings(orgId);
    const retentionDays = Math.max(30, Number(body.retentionDays ?? settings.retentionDays ?? 365));
    const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    const dryRun = body.dryRun !== false;

    const eligible = await db
      .select({ id: vcVisits.id })
      .from(vcVisits)
      .where(
        and(
          eq(vcVisits.orgId, orgId),
          inArray(vcVisits.status, ["checked_out", "cancelled", "denied"]),
          lt(vcVisits.visitEnd, cutoffDate)
        )
      );

    if (!dryRun && eligible.length > 0) {
      // Soft-anonymize purpose/notes per BR-C12 (retain audit history without hard-deleting rows)
      await db
        .update(vcVisits)
        .set({
          specialInstructions: "[ARCHIVED PER RETENTION POLICY]",
          checkoutNotes: "[ARCHIVED PER RETENTION POLICY]",
          updatedAt: new Date(),
        })
        .where(
          inArray(
            vcVisits.id,
            eligible.map((e) => e.id)
          )
        );

      await recordVcAuditLog({
        orgId,
        actorEmail: auth.userEmail,
        action: `Executed data retention archival (> ${retentionDays} days) across ${eligible.length} closed visit records`,
        entityType: "retention",
        severity: "info",
      });
    }

    return NextResponse.json({
      success: true,
      dryRun,
      retentionDays,
      cutoffDate: cutoffDate.toISOString(),
      eligibleCount: eligible.length,
      message: dryRun
        ? `${eligible.length} closed visit record(s) are older than ${retentionDays} days.`
        : `Archived/anonymized ${eligible.length} closed visit record(s) past ${retentionDays}-day retention.`,
    });
  } catch (err: any) {
    console.error("Retention execution error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to evaluate retention policy" },
      { status: 500 }
    );
  }
}
