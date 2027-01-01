import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { import_batch } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, and } from "drizzle-orm";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ batch_id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_IMPORT_APPROVE_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "approver",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_IMPORT_APPROVE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { batch_id } = await params;

    const [batch] = await db
      .select()
      .from(import_batch)
      .where(and(eq(import_batch.id, batch_id), eq(import_batch.org_id, auth.orgId)));

    if (!batch) {
      return NextResponse.json({ error: "Batch not found" }, { status: 404 });
    }

    if (["committed", "approved", "cancelled", "rejected"].includes(batch.import_status || "")) {
      return NextResponse.json(
        { error: `Import batch cannot be approved from status '${batch.import_status}'.` },
        { status: 409 }
      );
    }

    // RR-73: Strict maker-checker on import batch approval
    if (batch.created_by && auth.userId && batch.created_by === auth.userId) {
      return NextResponse.json(
        { error: "Maker-checker violation: The user who uploaded this import batch cannot approve it." },
        { status: 403 }
      );
    }

    const [updated] = await db
      .update(import_batch)
      .set({
        import_status: "approved",
        updated_at: new Date(),
        updated_by: auth.userId,
      })
      .where(eq(import_batch.id, batch_id))
      .returning();

    return NextResponse.json({
      success: true,
      batch: updated,
    });
  } catch (err: any) {
    console.error("Approve import failed:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
