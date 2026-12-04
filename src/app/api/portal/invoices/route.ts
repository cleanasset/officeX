import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  occupant,
  invoice,
  invoice_line,
  contract,
  space,
  building,
  property,
  dispute,
} from "@/db/rent-roll-schema";
import { billingEntities, organization } from "@/db/schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import {
  getSiblingOccupantIds,
  isTenantAuthorizedForOccupant,
  parseJsonMeta,
  resolvePortalOccupant,
} from "@/lib/rent-roll/portal-occupant";
import { parseContractFinancialMeta } from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, desc, inArray, or, ilike } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized: Sign in required." }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);

    const statusFilter = searchParams.get("status") || "all";
    const requestedOccupantId = searchParams.get("occupant_id");

    // 0. Immediate check: If requested occupant is deactivated or property deleted
    if (requestedOccupantId) {
      const [specOcc] = await db
        .select({
          id: occupant.id,
          org_id: occupant.org_id,
          email: occupant.email,
          name: occupant.occupant_name,
          deleted_at: occupant.deleted_at,
          status: occupant.occupant_status,
        })
        .from(occupant)
        .where(eq(occupant.id, requestedOccupantId))
        .limit(1);

      if (!specOcc) {
        return NextResponse.json({ success: true, invoices: [] });
      }

      if (specOcc.deleted_at || specOcc.status === "inactive") {
        return NextResponse.json(
          {
            success: false,
            property_deleted: true,
            account_deactivated: true,
            property_name: "Commercial Asset",
            message: "The property owner has deleted or decommissioned this commercial property. Associated leases and your tenant portal session have been deactivated.",
          },
          { status: 410 }
        );
      }

      // Security check: Verify tenant boundary across org / email / accepted-invite cookie
      if (!isTenantAuthorizedForOccupant(req, auth, specOcc)) {
        return NextResponse.json({ error: "Access denied to this tenant's invoices" }, { status: 403 });
      }
    }

    // 1. Determine occupant - strictly scoped to user, invite cookie, or verified requested ID
    let occupantId = requestedOccupantId || null;
    if (!occupantId) {
      const resolved = await resolvePortalOccupant(req, auth);
      if (resolved.forbidden) {
        return NextResponse.json({ error: "Access denied to this tenant's invoices" }, { status: 403 });
      }
      occupantId = resolved.occupantId;
    }

    if (!occupantId) {
      return NextResponse.json({ success: true, invoices: [] });
    }

    const allOccIds = await getSiblingOccupantIds(occupantId);

    // Get all contract IDs for this occupant
    const occContracts = await db
      .select({ id: contract.id })
      .from(contract)
      .where(
        and(
          inArray(contract.occupant_id, allOccIds),
          sql`${contract.deleted_at} IS NULL`
        )
      );
    const contractIds = occContracts.map((c) => c.id);

    // 2. Query invoices for this occupant (by occupant ID or contract ID)
    const rawInvoices = await db
      .select({
        id: invoice.id,
        org_id: invoice.org_id,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        period_start: invoice.period_start,
        period_end: invoice.period_end,
        subtotal: invoice.subtotal,
        gst_amount: invoice.gst_amount,
        gross_total: invoice.gross_total,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        tds_deducted: invoice.tds_deducted,
        status: invoice.status,
        pdf_url: invoice.pdf_url,
        contract_code: contract.contract_code,
        contract_source_row_id: contract.source_row_id,
        space_name: space.space_name,
        property_name: property.property_name,
        property_address: property.address,
        property_city: property.city,
        property_state: property.state,
        property_postal_code: property.postal_code,
        property_source_row_id: property.source_row_id,
        occupant_name: occupant.occupant_name,
        occupant_email: occupant.email,
        occupant_phone: occupant.phone,
        occupant_gst_number: occupant.gst_number,
        occupant_pan_number: occupant.pan_number,
        occupant_address: occupant.address,
        occupant_city: occupant.city,
        occupant_state: occupant.state,
        occupant_postal_code: occupant.postal_code,
        occupant_source_row_id: occupant.source_row_id,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        or(
          inArray(invoice.occupant_id, allOccIds),
          contractIds.length > 0 ? inArray(invoice.contract_id, contractIds) : sql`FALSE`
        )!
      )
      .orderBy(desc(invoice.invoice_date));

    // 3. Filter by status
    const filtered = rawInvoices.filter((inv) => {
      const bal = Number(inv.balance_due) || 0;
      if (statusFilter === "unpaid") {
        return bal > 0 && inv.status !== "void" && inv.status !== "draft" && inv.status !== "cancelled";
      }
      if (statusFilter === "paid") {
        return bal <= 0 || inv.status === "paid";
      }
      return inv.status !== "draft" && inv.status !== "void" && inv.status !== "cancelled";
    });

    // 4. Attach line items & active disputes for each invoice
    const invoiceIds = filtered.map((i) => i.id);
    let allLines: any[] = [];
    const disputedInvoiceIds = new Set<string>();
    if (invoiceIds.length > 0) {
      const [linesRes, disputesRes] = await Promise.all([
        db
          .select()
          .from(invoice_line)
          .where(
            and(
              inArray(invoice_line.invoice_id, invoiceIds),
              sql`${invoice_line.deleted_at} IS NULL`
            )
          ),
        db
          .select({ invoice_id: dispute.invoice_id, status: dispute.dispute_status })
          .from(dispute)
          .where(
            and(
              inArray(dispute.invoice_id, invoiceIds),
              sql`${dispute.deleted_at} IS NULL`
            )
          )
          .catch(() => [] as Array<{ invoice_id: string | null; status: string | null }>),
      ]);
      allLines = linesRes;
      for (const d of disputesRes) {
        if (d.invoice_id && d.status !== "resolved" && d.status !== "rejected") {
          disputedInvoiceIds.add(d.invoice_id);
        }
      }
    }

    const linesByInvoice: Record<string, any[]> = {};
    for (const line of allLines) {
      if (!linesByInvoice[line.invoice_id]) linesByInvoice[line.invoice_id] = [];
      linesByInvoice[line.invoice_id].push(line);
    }

    const orgIds = Array.from(
      new Set(filtered.map((i) => i.org_id).filter((id): id is string => typeof id === "string" && id.length > 0))
    );
    const billingEntityByOrg = new Map<string, any>();
    const orgNameByOrg = new Map<string, string>();
    if (orgIds.length > 0) {
      const [beRows, orgRows] = await Promise.all([
        db.select().from(billingEntities).where(inArray(billingEntities.orgId, orgIds)).catch(() => []),
        db.select({ id: organization.id, name: organization.name }).from(organization).where(inArray(organization.id, orgIds)).catch(() => []),
      ]);
      for (const be of beRows) {
        if (!billingEntityByOrg.has(be.orgId)) billingEntityByOrg.set(be.orgId, be);
      }
      for (const o of orgRows) {
        if (o.name) orgNameByOrg.set(o.id, o.name);
      }
    }

    const invoicesWithLines = filtered.map((inv) => {
      const propMeta = parseJsonMeta(inv.property_source_row_id);
      const occMeta = parseJsonMeta(inv.occupant_source_row_id);
      const contractMeta = parseContractFinancialMeta(inv.contract_source_row_id);
      const be = inv.org_id ? billingEntityByOrg.get(inv.org_id) : null;

      const landlordName =
        contractMeta.billing_entity ||
        propMeta.spv_name ||
        be?.legalName ||
        (inv.org_id ? orgNameByOrg.get(inv.org_id) : null) ||
        (inv.property_name ? `${inv.property_name} Operations SPV` : "Commercial Property Asset SPV");
      const landlordGstin = propMeta.gstin || be?.gstin || null;
      const landlordPan =
        propMeta.pan ||
        be?.pan ||
        (landlordGstin && landlordGstin.length >= 12 && /^[0-9]{2}/.test(landlordGstin) ? landlordGstin.slice(2, 12) : null);
      const landlordAddress =
        be?.registeredAddress ||
        propMeta.registered_address ||
        [inv.property_address, inv.property_city, inv.property_state, inv.property_postal_code].filter(Boolean).join(", ") ||
        null;

      const occupantGstin = inv.occupant_gst_number || occMeta.gst_number || occMeta.gstin || null;
      const occupantPan =
        inv.occupant_pan_number ||
        occMeta.pan_number ||
        occMeta.pan ||
        (occupantGstin && occupantGstin.length >= 12 && /^[0-9]{2}/.test(occupantGstin) ? occupantGstin.slice(2, 12) : null);
      const occupantAddress =
        [inv.occupant_address || occMeta.address, inv.occupant_city, inv.occupant_state, inv.occupant_postal_code]
          .filter(Boolean)
          .join(", ") || null;

      return {
        ...inv,
        landlord_name: landlordName,
        landlord_gstin: landlordGstin,
        landlord_pan: landlordPan,
        landlord_address: landlordAddress,
        landlord_email: propMeta.contact_email || propMeta.owner_email || be?.email || null,
        occupant_gstin: occupantGstin,
        occupant_pan: occupantPan,
        occupant_address: occupantAddress,
        tds_policy: contractMeta.tds_policy,
        dispute_status: disputedInvoiceIds.has(inv.id) ? "under_dispute" : "none",
        line_items: linesByInvoice[inv.id] || [],
      };
    });

    return NextResponse.json({
      success: true,
      occupant_id: occupantId,
      invoices: invoicesWithLines,
    });
  } catch (err: any) {
    console.error("GET /api/portal/invoices error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
