import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  invoice,
  invoice_line,
  contract,
  occupant,
  space,
  building,
  property,
  payment,
  payment_allocation,
} from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES, RR_FINANCIAL_MAKER_WRITE_ROLES } from "@/lib/rent-roll/permissions";
import { validateCsrfOrResponse } from "@/lib/csrf";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import { setDraftAutoDispatchPaused } from "@/lib/rent-roll/billing/auto-billing-engine";
import { eq, and, sql, desc, inArray } from "drizzle-orm";

/**
 * GET /api/invoices/[id] — Full Invoice Detail with Line Items & Allocations (§S-13)
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required to view invoice details" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES) && auth.role !== "occupant" && auth.role !== "tenant") {
      return NextResponse.json({ error: "Forbidden: Role lacks invoicing access" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    // 1. Fetch Invoice with relations
    const [existing] = await db
      .select({
        invoice: invoice,
        occupant: occupant,
        contract: contract,
        space: space,
        building: building,
        property: property,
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
      );

    if (!existing) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    // Role-based tenant isolation: occupants can only view their own invoices
    if (auth.role === "occupant" || auth.role === "tenant") {
      const isOwnerTenant =
        existing.invoice.occupant_id === auth.userId ||
        Boolean(auth.userEmail && existing.occupant?.email && existing.occupant.email.toLowerCase() === auth.userEmail.toLowerCase());
      if (!isOwnerTenant) {
        return NextResponse.json({ error: "Access denied to this invoice" }, { status: 403 });
      }
    } else if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: existing.invoice.org_id,
        propertyId: existing.property?.id || existing.invoice.property_id,
        occupantName: existing.occupant?.occupant_name,
        floorName: existing.space?.floor_name,
        spaceName: existing.space?.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Invoice access denied" }, { status: 403 });
    }

    // Client Account scoping
    if (!auth.isPortfolioRole && !scope.hasDelegatedAccess && auth.clientAccountId && existing.invoice.client_account_id !== auth.clientAccountId) {
      return NextResponse.json({ error: "Access denied to this client account invoice" }, { status: 403 });
    }

    // Enrich Property metadata from source_row_id
    let propRecord = existing.property;
    if (!propRecord && existing.invoice.property_id) {
      try {
        const [p] = await db.select().from(property).where(eq(property.id, existing.invoice.property_id)).limit(1);
        propRecord = p;
      } catch {}
    }
    let propMeta: any = {};
    if (propRecord?.source_row_id && typeof propRecord.source_row_id === "string" && propRecord.source_row_id.startsWith("{")) {
      try { propMeta = JSON.parse(propRecord.source_row_id); } catch {}
    }
    const enrichedProperty = propRecord ? {
      ...propRecord,
      spv_name: propMeta.spv_name || propRecord.property_name,
      pan: propMeta.pan || (propRecord as any).pan || "",
      gstin: propMeta.gstin || (propRecord as any).gstin || "",
      cin: propMeta.cin || "",
      ownership_type: propMeta.ownership_type || "",
      contact_name: propMeta.contact_name || "",
      contact_phone: propMeta.contact_phone || "",
    } : null;

    // Enrich Occupant metadata
    let occMeta: any = {};
    if (existing.occupant?.source_row_id && typeof existing.occupant.source_row_id === "string" && existing.occupant.source_row_id.startsWith("{")) {
      try { occMeta = JSON.parse(existing.occupant.source_row_id); } catch {}
    }
    const enrichedOccupant = existing.occupant ? {
      ...existing.occupant,
      gst_number: existing.occupant.gst_number || occMeta.gst_number || occMeta.gstin || "",
      pan_number: existing.occupant.pan_number || occMeta.pan_number || occMeta.pan || "",
    } : null;

    // 2. Fetch Line Items from canonical invoice_line table
    const lineItems = await db
      .select()
      .from(invoice_line)
      .where(
        and(
          eq(invoice_line.invoice_id, id),
          sql`${invoice_line.deleted_at} IS NULL`
        )
      )
      .orderBy(invoice_line.created_at);

    // 3. Fetch Allocated Payments (RR-PAY-02 / §5.9)
    let allocations: any[] = [];
    try {
      allocations = await db
        .select({
          allocation_id: payment_allocation.id,
          amount_allocated_inr: payment_allocation.amount_allocated_inr,
          allocation_date: payment_allocation.allocation_date,
          payment_id: payment.id,
          payment_code: payment.payment_code,
          payment_date: payment.payment_date,
          payment_mode: payment.payment_mode,
          payment_ref: payment.payment_ref,
        })
        .from(payment_allocation)
        .leftJoin(payment, eq(payment_allocation.payment_id, payment.id))
        .where(eq(payment_allocation.invoice_id, id))
        .orderBy(desc(payment_allocation.allocation_date));
    } catch (e) {
      // Payment allocation sub-query safe fallback
    }

    return NextResponse.json({
      success: true,
      invoice: {
        ...existing.invoice,
        occupant: enrichedOccupant,
        contract: existing.contract,
        space: existing.space,
        building: existing.building,
        property: enrichedProperty,
        line_items: lineItems,
        allocations: allocations,
      },
    });
  } catch (err: any) {
    console.error("GET /api/invoices/[id] error:", err);
    return NextResponse.json({ error: err?.message || "Failed to fetch invoice" }, { status: 500 });
  }
}

/**
 * PATCH /api/invoices/[id] — Update draft invoice before approval (§RR-FIN-03)
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required to modify invoices" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_MAKER_WRITE_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot modify invoices" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);

    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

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
    if (pmRights?.monthlyInvoicing === "restricted") {
      return NextResponse.json(
        { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
        { status: 403 }
      );
    }

    if (existing.status !== "draft") {
      return NextResponse.json(
        { error: `Cannot modify invoice with status '${existing.status}'. Only draft invoices can be edited.` },
        { status: 400 }
      );
    }

    if (body.auto_dispatch_action === "pause" || body.auto_dispatch_action === "resume") {
      const paused = body.auto_dispatch_action === "pause";
      await setDraftAutoDispatchPaused({
        invoiceId: id,
        paused,
        actorUserId: auth.userId,
        reason: body.reason,
      });
      return NextResponse.json({
        success: true,
        invoice_id: id,
        auto_dispatch_paused: paused,
        message: paused
          ? "Auto-dispatch paused. Invoice remains in draft until resumed or manually approved."
          : "Auto-dispatch resumed for queued draft invoice.",
      });
    }

    const updateFields: any = {
      updated_at: new Date(),
    };

    if (body.due_date) updateFields.due_date = body.due_date;
    if (body.invoice_date) updateFields.invoice_date = body.invoice_date;
    if (body.tds_deducted !== undefined) {
      const newTds = Number(body.tds_deducted);
      const grossTotal = Number(existing.gross_total || 0);
      const subtotal = Number(existing.subtotal || grossTotal);
      if (!Number.isFinite(newTds) || newTds < 0 || newTds > subtotal) {
        return NextResponse.json(
          { error: `Invalid tds_deducted amount. Must be between 0 and subtotal (₹${subtotal.toFixed(2)}).` },
          { status: 400 }
        );
      }
      const paidSoFar = Number(existing.amount_paid || 0);
      const newNet = Math.max(0, Math.round((grossTotal - newTds) * 100) / 100);
      const newBalance = Math.max(0, Math.round((newNet - paidSoFar) * 100) / 100);
      updateFields.tds_deducted = newTds.toFixed(2);
      updateFields.net_payable = newNet.toFixed(2);
      updateFields.balance_due = newBalance.toFixed(2);
    }
    if (body.pdf_url) updateFields.pdf_url = body.pdf_url;

    const [updated] = await db
      .update(invoice)
      .set(updateFields)
      .where(eq(invoice.id, id))
      .returning();

    return NextResponse.json({
      success: true,
      invoice: updated,
      message: "Draft invoice updated successfully",
    });
  } catch (err: any) {
    console.error("PATCH /api/invoices/[id] error:", err);
    return NextResponse.json({ error: err?.message || "Failed to update invoice" }, { status: 500 });
  }
}
