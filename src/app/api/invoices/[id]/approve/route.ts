import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { invoice, auditLogs, occupant, contract, space, building, property } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { issueAndNotifyInvoice } from "@/lib/rent-roll/billing/auto-billing-engine";
import { getOrgHostBooksConfig, markHostBooksSynced, pushHostBooksEvent } from "@/lib/rent-roll/hostbooks-sync";
import { eq, and, inArray, sql } from "drizzle-orm";

/**
 * POST /api/invoices/[id]/approve — Approve Draft Invoice (§RR-FIN-02, §S-05, §S-13)
 * Enforces Maker-Checker role permissions and delegated Owner rights (`monthlyInvoicing`).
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
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));

    const allowedRoles = [
      "finance_manager",
      "finance",
      "approver",
      "owner",
      "client_principal",
      "org_admin",
      "super_admin",
      "property_manager",
    ];
    const userRoleKey = ((auth as any).roleKey || auth.role || "").toLowerCase();

    if (!allowedRoles.includes(userRoleKey) && !auth.isPortfolioRole) {
      return NextResponse.json(
        {
          error: `Role '${auth.role}' is unauthorized to approve invoices.`,
        },
        { status: 403 }
      );
    }

    const [row] = await db
      .select({
        invoice: invoice,
        property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        occupant_name: occupant.occupant_name,
        floor_name: space.floor_name,
        space_name: space.space_name,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(invoice.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(invoice.org_id, scope.authorizedOrgIds)
              : eq(invoice.org_id, auth.orgId)
        )
      )
      .limit(1);

    if (!row) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    const existing = row.invoice;
    if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: existing.org_id,
        propertyId: row.property_id,
        occupantName: row.occupant_name,
        floorName: row.floor_name,
        spaceName: row.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
    }

    const pmRights = resolvePropertyRightsForScope(scope, {
      propertyId: row.property_id,
      recordOrgId: existing.org_id,
      isSuperAdmin: auth.isSuperAdmin,
    });

    if (pmRights) {
      if (pmRights.monthlyInvoicing === "restricted") {
        return NextResponse.json(
          { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
          { status: 403 }
        );
      }
      if (pmRights.monthlyInvoicing === "draft_only") {
        return NextResponse.json(
          { error: "Draft Only: Property Owner approval is required before issuing invoices." },
          { status: 403 }
        );
      }
    } else if (userRoleKey === "property_manager" && !auth.isSuperAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Property Manager cannot approve non-delegated org invoices." },
        { status: 403 }
      );
    }

    if (existing.status !== "draft") {
      return NextResponse.json(
        { error: `Invoice is already '${existing.status}'. Only draft invoices can be approved.` },
        { status: 400 }
      );
    }

    const released = await issueAndNotifyInvoice({ invoiceId: id });
    if (!released.released) {
      return NextResponse.json(
        { error: "Unable to approve and issue invoice." },
        { status: 400 }
      );
    }

    const approvedInvoice = {
      id: existing.id,
      invoice_number: existing.invoice_number,
    };

    // Audit log
    try {
      await db.insert(auditLogs).values({
        traceId: `INV-APPR-${id.slice(0, 8)}-${Date.now()}`,
        module: "Rent Roll Invoices",
        action: `Invoice ${existing.invoice_number} approved by User ${auth.userId} (${auth.role}). Gross: ₹${existing.gross_total}. Comment: ${body.approval_comment || "Approved by Finance"}`,
        ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
        severity: "info",
      });
    } catch (e) {
      // safe fallback
    }

    try {
      if (existing.org_id) {
        const hbCfg = await getOrgHostBooksConfig(existing.org_id);
        if (hbCfg.enabled && hbCfg.auto_sync && hbCfg.api_base_url) {
          const hbRes = await pushHostBooksEvent({
            orgId: existing.org_id,
            eventType: "invoice.issued",
            idempotencyKey: `officex:${existing.org_id}:invoice.issued:${existing.id}`,
            forceCfg: hbCfg,
            payload: {
              invoice_id: existing.id,
              invoice_number: existing.invoice_number,
              invoice_date: existing.invoice_date,
              due_date: existing.due_date,
              party_name: row.occupant_name,
              sac_code: "997212",
              subtotal: Number(existing.subtotal || 0),
              gst_amount: Number(existing.gst_amount || 0),
              gross_total: Number(existing.gross_total || 0),
              tds_deducted: Number(existing.tds_deducted || 0),
              net_payable: Number(existing.net_payable ?? existing.gross_total ?? 0),
              status: "issued",
            },
          });
          if (hbRes.sent) {
            await markHostBooksSynced(existing.org_id, "invoiceIds", [existing.id]);
          }
        }
      }
    } catch {}

    return NextResponse.json({
      success: true,
      invoice_id: approvedInvoice.id,
      invoice_number: approvedInvoice.invoice_number,
      status: "issued",
      message: `Invoice ${approvedInvoice.invoice_number} approved and issued successfully`,
    });
  } catch (err: any) {
    console.error("POST /api/invoices/[id]/approve error:", err);
    return NextResponse.json({ error: err?.message || "Failed to approve invoice" }, { status: 500 });
  }
}
