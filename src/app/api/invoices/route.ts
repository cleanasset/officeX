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
} from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrfOrResponse } from "@/lib/csrf";
import {
  resolveWorkspaceDelegationScope,
  resolveScopedAccessTargets,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";
import {
  generateInvoicesBatch,
  generateInvoiceNumber,
  getFiscalYear,
} from "@/lib/rent-roll/jobs/invoice-generation";
import {
  getDraftBufferStates,
  releaseExpiredBufferInvoices,
} from "@/lib/rent-roll/billing/auto-billing-engine";
import { eq, and, sql, desc, or, ilike, count, inArray } from "drizzle-orm";

/**
 * GET /api/invoices — List invoices with multi-tenant filtering, search & KPI aggregates (§S-12)
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required to view invoices" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (["facility_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role lacks invoicing access" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);

    // Opportunistically release any expired 2-hour buffer drafts on dashboard load (no external cron required)
    if (auth.role !== "occupant" && auth.role !== "tenant") {
      await releaseExpiredBufferInvoices(
        auth.isSuperAdmin
          ? undefined
          : scope.authorizedOrgIds.length > 0
            ? { orgIds: scope.authorizedOrgIds }
            : { orgId: auth.orgId }
      ).catch(() => {});
    }

    const { searchParams } = new URL(req.url);

    const statusFilter = searchParams.get("status"); // 'draft' | 'issued' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled'
    const monthFilter = searchParams.get("month");   // 'YYYY-MM'
    const occupantId = searchParams.get("occupant_id");
    const propertyId = searchParams.get("property_id");
    const contractId = searchParams.get("contract_id");
    const search = searchParams.get("search");
    const rawPage = parseInt(searchParams.get("page") || "1", 10);
    const rawLimit = parseInt(searchParams.get("limit") || "50", 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, rawLimit) : 50;
    const offset = (page - 1) * limit;

    const allOrgs = searchParams.get("all_orgs") === "1";
    const orgScopeFilter =
      auth.isSuperAdmin && (allOrgs || !auth.orgId)
        ? sql`1=1`
        : scope.authorizedOrgIds.length > 0
          ? inArray(invoice.org_id, scope.authorizedOrgIds)
          : auth.orgId
            ? eq(invoice.org_id, auth.orgId)
            : sql`FALSE`;

    const conditions = [orgScopeFilter];

    // Strict occupant/tenant role isolation (§3.3 & §7.3)
    if (auth.role === "occupant" || auth.role === "tenant") {
      const tenantMatch = await db
        .select({ id: occupant.id })
        .from(occupant)
        .where(
          and(
            eq(occupant.org_id, auth.orgId),
            or(
              eq(occupant.id, auth.userId),
              auth.userEmail ? ilike(occupant.email, auth.userEmail) : sql`FALSE`
            )!
          )
        );
      const tenantIds = tenantMatch.map((t) => t.id);
      if (tenantIds.length === 0) {
        return NextResponse.json({
          invoices: [],
          total: 0,
          page,
          limit,
          kpis: {
            total_billed_inr: 0,
            total_collected_inr: 0,
            total_outstanding_inr: 0,
            pending_approval_count: 0,
            pending_approval_inr: 0,
            overdue_count: 0,
            overdue_inr: 0,
            collections_realized_inr: 0,
          },
          pagination: { page, limit, count: 0, total: 0 },
        });
      }
      conditions.push(inArray(invoice.occupant_id, tenantIds));
    }

    // Client Account scoping (for own portfolio, never block owner-org records of delegated properties)
    if (!scope.hasDelegatedAccess && !auth.isSuperAdmin && !auth.isPortfolioRole && auth.clientAccountId) {
      conditions.push(eq(invoice.client_account_id, auth.clientAccountId));
    } else if (!scope.hasDelegatedAccess || auth.isSuperAdmin) {
      const paramClientId = searchParams.get("client_account_id");
      if (paramClientId) {
        conditions.push(eq(invoice.client_account_id, paramClientId));
      }
    }

    const VALID_INVOICE_STATUSES = new Set([
      "draft",
      "issued",
      "partially_paid",
      "paid",
      "overdue",
      "cancelled",
      "disputed",
      "written_off",
    ]);
    if (statusFilter === "unpaid") {
      conditions.push(
        and(
          inArray(invoice.status, ["issued", "partially_paid", "overdue", "disputed"] as any),
          sql`CAST(${invoice.balance_due} AS numeric) > 0`
        )!
      );
    } else if (statusFilter && statusFilter !== "all") {
      if (!VALID_INVOICE_STATUSES.has(statusFilter)) {
        return NextResponse.json({ error: `Invalid invoice status filter '${statusFilter}'.` }, { status: 400 });
      }
      conditions.push(eq(invoice.status, statusFilter as any));
    } else if (!statusFilter) {
      conditions.push(sql`${invoice.status} != 'cancelled'`);
    }

    // Exclude invoices tied to deleted properties/contracts, but NEVER hide unpaid or historical invoices of terminated contracts from AR
    conditions.push(sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`);
    conditions.push(sql`(${contract.id} IS NULL OR ${contract.deleted_at} IS NULL)`);

    if (monthFilter) {
      conditions.push(
        or(
          sql`to_char(${invoice.period_start}, 'YYYY-MM') = ${monthFilter}`,
          sql`to_char(${invoice.invoice_date}, 'YYYY-MM') = ${monthFilter}`
        )!
      );
    }

    if (occupantId) {
      conditions.push(eq(invoice.occupant_id, occupantId));
    }

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (propertyId && propertyId !== "all") {
      if (UUID_RE.test(propertyId)) {
        conditions.push(
          or(eq(invoice.property_id, propertyId), eq(building.property_id, propertyId))!
        );
      } else {
        conditions.push(ilike(property.property_name, propertyId));
      }
    }

    if (contractId) {
      conditions.push(eq(invoice.contract_id, contractId));
    }

    if (search) {
      conditions.push(
        or(
          ilike(invoice.invoice_number, `%${search}%`),
          ilike(occupant.occupant_name, `%${search}%`),
          ilike(occupant.occupant_code, `%${search}%`),
          ilike(property.property_name, `%${search}%`)
        )!
      );
    }

    // Query Invoices with joins (fetch scoped pool and apply per-property delegation filter)
    const rawRows = await db
      .select({
        id: invoice.id,
        org_id: invoice.org_id,
        invoice_number: invoice.invoice_number,
        fy_year: invoice.fy_year,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        period_start: invoice.period_start,
        period_end: invoice.period_end,
        base_rent: invoice.base_rent,
        cam_charges: invoice.cam_charges,
        utility_charges: invoice.utility_charges,
        other_charges: invoice.other_charges,
        subtotal: invoice.subtotal,
        gst_rate: invoice.gst_rate,
        gst_amount: invoice.gst_amount,
        gross_total: invoice.gross_total,
        tds_deducted: invoice.tds_deducted,
        net_payable: invoice.net_payable,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        status: invoice.status,
        pdf_url: invoice.pdf_url,
        sent_at: invoice.sent_at,
        created_at: invoice.created_at,
        occupant_id: invoice.occupant_id,
        occupant_name: occupant.occupant_name,
        occupant_code: occupant.occupant_code,
        property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        property_name: property.property_name,
        building_name: building.building_name,
        space_name: space.space_name,
        space_code: space.space_code,
        floor_name: space.floor_name,
        contract_id: invoice.contract_id,
        contract_code: contract.contract_code,
        billing_model: contract.billing_model,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, or(eq(invoice.property_id, property.id), eq(building.property_id, property.id)))
      .where(and(...conditions))
      .orderBy(desc(invoice.created_at), desc(invoice.invoice_date));

    const scopedRows = rawRows.filter((r) =>
      scope.canAccessPropertyRecord({
        recordOrgId: r.org_id,
        propertyId: r.property_id,
        occupantName: r.occupant_name,
        floorName: r.floor_name,
        spaceName: r.space_name,
      })
    );
    const rows = scopedRows.slice(offset, offset + limit);

    // Compute KPI Aggregates strictly from accessible org/delegated invoices
    const allRawInvoices = await db
      .select({
        org_id: invoice.org_id,
        gross_total: invoice.gross_total,
        net_payable: invoice.net_payable,
        amount_paid: invoice.amount_paid,
        balance_due: invoice.balance_due,
        status: invoice.status,
        due_date: invoice.due_date,
        property_id: sql<string | null>`COALESCE(${invoice.property_id}, ${property.id})`,
        property_name: property.property_name,
        occupant_name: occupant.occupant_name,
        floor_name: space.floor_name,
        space_name: space.space_name,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, or(eq(invoice.property_id, property.id), eq(building.property_id, property.id)))
      .where(
        and(
          orgScopeFilter,
          sql`${invoice.status} != 'cancelled'`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`,
          sql`(${contract.id} IS NULL OR ${contract.deleted_at} IS NULL)`,
          !scope.hasDelegatedAccess && !auth.isSuperAdmin && !auth.isPortfolioRole && auth.clientAccountId
            ? eq(invoice.client_account_id, auth.clientAccountId)
            : undefined,
          propertyId && propertyId !== "all"
            ? (UUID_RE.test(propertyId)
                ? or(eq(invoice.property_id, propertyId), eq(building.property_id, propertyId))
                : ilike(property.property_name, propertyId))
            : undefined
        )
      );

    const allInvoices = allRawInvoices.filter((inv) =>
      scope.canAccessPropertyRecord({
        recordOrgId: inv.org_id,
        propertyId: inv.property_id,
        occupantName: inv.occupant_name,
        floorName: inv.floor_name,
        spaceName: inv.space_name,
      })
    );

    const todayStr = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];

    let totalInvoicedInr = 0;
    let pendingApprovalCount = 0;
    let pendingApprovalInr = 0;
    let overdueCount = 0;
    let overdueInr = 0;
    let collectionsRealizedInr = 0;

    for (const inv of allInvoices) {
      const gross = parseFloat(inv.gross_total || "0");
      const paid = parseFloat(inv.amount_paid || "0");
      const balance = parseFloat(inv.balance_due || "0");

      if (inv.status !== "cancelled" && inv.status !== "draft" && inv.status !== "written_off") {
        totalInvoicedInr += gross;
        collectionsRealizedInr += paid;
      }

      if (inv.status === "draft") {
        pendingApprovalCount++;
        pendingApprovalInr += gross;
      }

      const isOverdue =
        balance > 0.01 &&
        (inv.status === "overdue" ||
          ((inv.status === "issued" || inv.status === "partially_paid") && inv.due_date && inv.due_date < todayStr));
      if (isOverdue) {
        overdueCount++;
        overdueInr += balance;
      }
    }

    const draftIds = rows.filter((r) => r.status === "draft").map((r) => r.id);
    const bufferStates = draftIds.length > 0 ? await getDraftBufferStates(draftIds) : {};
    const enrichedRows = rows.map((r) => ({
      ...r,
      auto_dispatch: bufferStates[r.id] || null,
    }));

    return NextResponse.json({
      success: true,
      invoices: enrichedRows,
      kpis: {
        total_invoiced_inr: Math.round(totalInvoicedInr * 100) / 100,
        pending_approval_count: pendingApprovalCount,
        pending_approval_inr: Math.round(pendingApprovalInr * 100) / 100,
        overdue_count: overdueCount,
        overdue_inr: Math.round(overdueInr * 100) / 100,
        collections_realized_inr: Math.round(collectionsRealizedInr * 100) / 100,
      },
      pagination: {
        page,
        limit,
        count: rows.length,
        total: allInvoices.length,
      },
    });
  } catch (err: any) {
    console.error("GET /api/invoices error:", err);
    return NextResponse.json({ error: err?.message || "Failed to fetch invoices" }, { status: 500 });
  }
}

/**
 * POST /api/invoices — Generate invoice from contract or trigger batch run (§4.10, §13)
 */
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required to generate invoices" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    if (["occupant", "tenant", "facility_manager", "leasing_manager", "auditor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot generate invoices" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json().catch(() => ({}));

    // If contract_id provided, verify contract authorization and generate invoice for that contract's org
    if (body.contract_id) {
      const [cRow] = await db
        .select({
          contract: contract,
          property_id: property.id,
          property_name: property.property_name,
          occupant_name: occupant.occupant_name,
          floor_name: space.floor_name,
          space_name: space.space_name,
        })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .leftJoin(property, eq(building.property_id, property.id))
        .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
        .where(and(eq(contract.id, body.contract_id), sql`${contract.deleted_at} IS NULL`))
        .limit(1);

      if (
        !cRow ||
        !scope.canAccessPropertyRecord({
          recordOrgId: cRow.contract.org_id,
          propertyId: cRow.property_id,
          occupantName: cRow.occupant_name,
          floorName: cRow.floor_name,
          spaceName: cRow.space_name,
        })
      ) {
        return NextResponse.json({ error: "Forbidden: Contract access denied" }, { status: 403 });
      }

      const pmRights = resolvePropertyRightsForScope(scope, {
        propertyId: cRow.property_id,
        recordOrgId: cRow.contract.org_id,
        isSuperAdmin: auth.isSuperAdmin,
      });
      if (pmRights?.monthlyInvoicing === "restricted") {
        return NextResponse.json(
          { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
          { status: 403 }
        );
      }

      const batchResult = await generateInvoicesBatch({
        orgId: cRow.contract.org_id,
        clientAccountId: cRow.contract.client_account_id || auth.clientAccountId || undefined,
        contractId: body.contract_id,
        billingMonth: body.billing_month,
        periodStart: body.period_start,
        periodEnd: body.period_end,
        overrideCharges: body.override_charges,
        autoApprove: pmRights?.monthlyInvoicing === "draft_only" ? false : (body.auto_approve ?? false),
        userId: auth.userId,
      });

      if (batchResult.errors.length > 0) {
        return NextResponse.json(
          { error: batchResult.errors[0].error, details: batchResult.errors },
          { status: 400 }
        );
      }

      if (batchResult.invoices_created === 0 && batchResult.invoices_skipped > 0) {
        if ((batchResult.skipped_rent_free || 0) > 0) {
          return NextResponse.json({
            success: true,
            skipped_rent_free: true,
            invoices_created: 0,
            invoices_skipped: batchResult.invoices_skipped,
            message: "No invoice generated: this billing period is 100% within the Rent-Free Fit-out / Waiver window (₹0.00 payable).",
          });
        }
        return NextResponse.json({
          success: false,
          message: "An active invoice already exists for this contract and billing period.",
          invoices_skipped: batchResult.invoices_skipped,
        }, { status: 409 });
      }

      const created = batchResult.created_invoices[0];
      if (!created) {
        return NextResponse.json({ error: "No invoice could be generated." }, { status: 400 });
      }

      // Fetch newly created line items to return complete structure
      const lines = await db
        .select()
        .from(invoice_line)
        .where(eq(invoice_line.invoice_id, created.id));

      return NextResponse.json({
        success: true,
        invoice_id: created.id,
        invoice_number: created.invoice_number,
        total_amount: created.gross_total,
        status: created.status,
        line_items: lines,
        message: "Invoice generated successfully",
      });
    }

    const reqPropertyId =
      typeof body.property_id === "string" && body.property_id.trim() && body.property_id !== "all"
        ? body.property_id.trim()
        : null;

    // Otherwise, trigger batch run strictly for authorized / delegated contracts (and optional selected property)
    let batchResult;
    if (scope.hasDelegatedAccess || scope.authorizedOrgIds.length > 1 || reqPropertyId) {
      let rawContractIds: string[];
      if (scope.hasDelegatedAccess || scope.authorizedOrgIds.length > 1) {
        const accessible = await resolveScopedAccessTargets(scope, auth.isSuperAdmin);
        rawContractIds = Array.from(accessible.contractIds);
      } else {
        const ownContracts = await db
          .select({ id: contract.id })
          .from(contract)
          .where(and(eq(contract.org_id, auth.orgId), sql`${contract.deleted_at} IS NULL`));
        rawContractIds = ownContracts.map((c) => c.id);
      }
      let accessibleContractIds = rawContractIds;
      let forceDraftOnly = false;

      if (rawContractIds.length > 0 && (!auth.isSuperAdmin || reqPropertyId)) {
        const contractProps = await db
          .select({
            contract_id: contract.id,
            org_id: contract.org_id,
            property_id: building.property_id,
          })
          .from(contract)
          .leftJoin(space, eq(contract.space_id, space.id))
          .leftJoin(building, eq(space.building_id, building.id))
          .where(inArray(contract.id, rawContractIds));

        const allowedIds: string[] = [];
        for (const cp of contractProps) {
          if (reqPropertyId && cp.property_id !== reqPropertyId) continue;
          if (!auth.isSuperAdmin) {
            const r = resolvePropertyRightsForScope(scope, {
              propertyId: cp.property_id,
              recordOrgId: cp.org_id,
              isSuperAdmin: auth.isSuperAdmin,
            });
            if (r?.monthlyInvoicing === "restricted") continue;
            if (r?.monthlyInvoicing === "draft_only") forceDraftOnly = true;
          }
          allowedIds.push(cp.contract_id);
        }

        if (allowedIds.length === 0 && !reqPropertyId) {
          return NextResponse.json(
            { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
            { status: 403 }
          );
        }
        accessibleContractIds = allowedIds;
      } else if (
        !auth.isSuperAdmin &&
        scope.delegatedProperties.length > 0 &&
        scope.delegatedProperties.every((d) => d.rightsConfig.monthlyInvoicing === "restricted")
      ) {
        return NextResponse.json(
          { error: "Restricted: Monthly Invoicing & CAM Billing is frozen by the Property Owner." },
          { status: 403 }
        );
      }

      if (accessibleContractIds.length === 0) {
        return NextResponse.json({
          success: true,
          invoices_created: 0,
          invoices_skipped: 0,
          total_amount: 0,
          created_invoices: [],
          errors: [],
          message: "Batch complete: 0 invoices generated, 0 skipped",
        });
      }
      batchResult = await generateInvoicesBatch({
        contractIds: accessibleContractIds,
        billingMonth: body.billing_month,
        periodStart: body.period_start,
        periodEnd: body.period_end,
        autoApprove: forceDraftOnly ? false : (body.auto_approve ?? false),
        userId: auth.userId,
      });
    } else {
      batchResult = await generateInvoicesBatch({
        orgId: auth.orgId,
        clientAccountId: body.client_account_id || (auth.isPortfolioRole ? undefined : auth.clientAccountId || undefined),
        billingMonth: body.billing_month,
        periodStart: body.period_start,
        periodEnd: body.period_end,
        autoApprove: body.auto_approve ?? false,
        userId: auth.userId,
      });
    }

    return NextResponse.json({
      success: true,
      invoices_created: batchResult.invoices_created,
      invoices_skipped: batchResult.invoices_skipped,
      total_amount: batchResult.total_amount,
      created_invoices: batchResult.created_invoices,
      errors: batchResult.errors,
      message: `Batch complete: ${batchResult.invoices_created} invoices generated, ${batchResult.invoices_skipped} skipped`,
    });
  } catch (err: any) {
    console.error("POST /api/invoices error:", err);
    return NextResponse.json({ error: err?.message || "Failed to generate invoice" }, { status: 500 });
  }
}
