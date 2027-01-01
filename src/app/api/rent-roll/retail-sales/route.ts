import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { contract, contractCharge, occupant, tenant_sales_declaration } from "@/db/rent-roll-schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolvePortalOccupant } from "@/lib/rent-roll/portal-occupant";
import { computeTurnoverRent } from "@/lib/rent-roll/billing/advanced-calculations";
import { and, desc, eq, sql } from "drizzle-orm";

const OPERATOR_READ_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
  "property_manager", "finance_manager", "finance_checker", "finance_controller", "finance", "auditor", "super_admin",
]);
// RBAC: Auditor MUST stay strictly read-only — never allow POST writes via OPERATOR_READ_ROLES
const OPERATOR_WRITE_ROLES = new Set([
  "owner", "org_admin", "owner_principal",
  "property_manager", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
]);
const OPERATOR_APPROVE_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
  "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
]);

function isValidYm(p: string): boolean {
  return /^\d{4}-\d{2}$/.test(p);
}

/**
 * GET /api/rent-roll/retail-sales?period=YYYY-MM&contract_id=...
 * Lists monthly retail sales declarations with live turnover / MG rent calculation.
 */
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const isTenant = auth.role === "occupant" || auth.role === "tenant";
    if (!isTenant && !auth.isSuperAdmin && !OPERATOR_READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || "";
    const contractId = searchParams.get("contract_id") || "";

    let tenantOccupantId: string | null = null;
    if (isTenant) {
      const resolved = await resolvePortalOccupant(req, auth, {});
      if (resolved.forbidden || !resolved.occupantId) {
        return NextResponse.json({ success: true, declarations: [], retail_contracts: [] });
      }
      tenantOccupantId = resolved.occupantId;
    }

    const rows = await db
      .select({
        decl: tenant_sales_declaration,
        contract_code: contract.contract_code,
        occupant_name: occupant.occupant_name,
      })
      .from(tenant_sales_declaration)
      .leftJoin(contract, eq(tenant_sales_declaration.contract_id, contract.id))
      .leftJoin(occupant, eq(tenant_sales_declaration.occupant_id, occupant.id))
      .where(
        and(
          isTenant
            ? eq(tenant_sales_declaration.occupant_id, tenantOccupantId!)
            : auth.isSuperAdmin
              ? sql`1=1`
              : eq(tenant_sales_declaration.org_id, auth.orgId),
          period && isValidYm(period) ? eq(tenant_sales_declaration.period, period) : undefined,
          contractId ? eq(tenant_sales_declaration.contract_id, contractId) : undefined
        )
      )
      .orderBy(desc(tenant_sales_declaration.period), desc(tenant_sales_declaration.updated_at));

    // Fetch turnover-configured charges so each row shows exact live calculated rent
    const chargeRows = await db
      .select()
      .from(contractCharge)
      .where(
        and(
          isTenant
            ? sql`1=1`
            : auth.isSuperAdmin
              ? sql`1=1`
              : eq(contractCharge.org_id, auth.orgId),
          sql`${contractCharge.deleted_at} IS NULL`,
          sql`(${contractCharge.calc_basis}::text = 'pct_of_turnover' OR ${contractCharge.turnover_mode} IS NOT NULL)`
        )
      );
    const chargeByContract = new Map<string, (typeof chargeRows)[0]>();
    for (const ch of chargeRows) chargeByContract.set(ch.contract_id, ch);

    const enriched = rows.map((r) => {
      const ch = chargeByContract.get(r.decl.contract_id);
      const calc = ch
        ? computeTurnoverRent({
            turnover_mode: ch.turnover_mode || "higher_of_mg_or_pct",
            net_sales: parseFloat(String(r.decl.net_sales || 0)) || 0,
            // RR-69: Never treat ch.rate (%) as ₹ MG amount on legacy rows
            mg_amount: parseFloat(String(ch.mg_amount || 0)) || 0,
            turnover_pct: parseFloat(String(ch.turnover_pct || 0)) || 0,
            sales_breakpoint: parseFloat(String(ch.sales_breakpoint || 0)) || 0,
            sales_approved: r.decl.status === "approved",
          })
        : null;
      return {
        ...r.decl,
        contract_code: r.contract_code,
        occupant_name: r.occupant_name,
        turnover_terms: ch
          ? {
              turnover_mode: ch.turnover_mode || "higher_of_mg_or_pct",
              // RR-69: Never treat ch.rate (%) as ₹ MG amount on legacy rows
            mg_amount: parseFloat(String(ch.mg_amount || 0)) || 0,
              turnover_pct: parseFloat(String(ch.turnover_pct || 0)) || 0,
              sales_breakpoint: parseFloat(String(ch.sales_breakpoint || 0)) || 0,
            }
          : null,
        calculated_rent: calc,
      };
    });

    return NextResponse.json({ success: true, declarations: enriched });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch retail sales declarations", message: err?.message }, { status: 500 });
  }
}

/**
 * POST /api/rent-roll/retail-sales — Submit/upsert monthly sales declaration
 */
export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const isTenant = auth.role === "occupant" || auth.role === "tenant";
    if (!isTenant && !auth.isSuperAdmin && !OPERATOR_WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Read-only or unauthorized role cannot submit retail sales" }, { status: 403 });
    }

    const body = await req.json();
    const contractId = String(body.contract_id || "").trim();
    const period = String(body.period || "").trim();
    const grossSales = Number(body.gross_sales);
    const netSales = Number(body.net_sales ?? body.gross_sales);

    if (!contractId || !isValidYm(period)) {
      return NextResponse.json({ error: "contract_id and period (YYYY-MM) are required." }, { status: 400 });
    }
    if (!Number.isFinite(grossSales) || grossSales < 0 || !Number.isFinite(netSales) || netSales < 0) {
      return NextResponse.json({ error: "gross_sales and net_sales must be non-negative numbers." }, { status: 400 });
    }
    if (netSales > grossSales * 1.001) {
      return NextResponse.json({ error: "net_sales cannot exceed gross_sales." }, { status: 422 });
    }

    const [conRow] = await db
      .select()
      .from(contract)
      .where(and(eq(contract.id, contractId), sql`${contract.deleted_at} IS NULL`))
      .limit(1);
    if (!conRow) {
      return NextResponse.json({ error: "Contract not found." }, { status: 404 });
    }

    if (isTenant) {
      const resolved = await resolvePortalOccupant(req, auth, {});
      if (resolved.forbidden || resolved.occupantId !== conRow.occupant_id) {
        return NextResponse.json({ error: "Forbidden: Contract does not belong to your account." }, { status: 403 });
      }
    } else if (!auth.isSuperAdmin && conRow.org_id !== auth.orgId) {
      return NextResponse.json({ error: "Forbidden: Cross-organization contract access denied." }, { status: 403 });
    }

    const [saved] = await db
      .insert(tenant_sales_declaration)
      .values({
        org_id: conRow.org_id,
        contract_id: conRow.id,
        occupant_id: conRow.occupant_id,
        period,
        gross_sales: String(Math.round(grossSales * 100) / 100),
        net_sales: String(Math.round(netSales * 100) / 100),
        document_id: body.document_id || null,
        status: "submitted",
        remarks: body.remarks ? String(body.remarks).slice(0, 300) : null,
        submitted_by: auth.userId,
        updated_at: new Date(),
      })
      .onConflictDoUpdate({
        target: [tenant_sales_declaration.contract_id, tenant_sales_declaration.period],
        set: {
          gross_sales: String(Math.round(grossSales * 100) / 100),
          net_sales: String(Math.round(netSales * 100) / 100),
          document_id: body.document_id || null,
          status: "submitted",
          remarks: body.remarks ? String(body.remarks).slice(0, 300) : null,
          submitted_by: auth.userId,
          updated_at: new Date(),
        },
      })
      .returning();

    return NextResponse.json({ success: true, declaration: saved }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to save sales declaration", message: err?.message }, { status: 500 });
  }
}

/**
 * PATCH /api/rent-roll/retail-sales — Operator approves or rejects a sales declaration & returns exact rent
 */
export async function PATCH(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !OPERATOR_APPROVE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Finance or Owner role required to approve sales." }, { status: 403 });
    }

    const body = await req.json();
    const id = String(body.id || "").trim();
    const action = String(body.action || "").trim().toLowerCase();
    if (!id || !["approve", "reject"].includes(action)) {
      return NextResponse.json({ error: "id and action ('approve' | 'reject') are required." }, { status: 400 });
    }

    const [decl] = await db
      .select()
      .from(tenant_sales_declaration)
      .where(
        and(
          eq(tenant_sales_declaration.id, id),
          auth.isSuperAdmin ? sql`1=1` : eq(tenant_sales_declaration.org_id, auth.orgId)
        )
      )
      .limit(1);
    if (!decl) {
      return NextResponse.json({ error: "Sales declaration not found." }, { status: 404 });
    }

    const newStatus = action === "approve" ? "approved" : "rejected";
    const [updated] = await db
      .update(tenant_sales_declaration)
      .set({
        status: newStatus,
        remarks: body.remarks ? String(body.remarks).slice(0, 300) : decl.remarks,
        approved_by: action === "approve" ? auth.userId : null,
        approved_at: action === "approve" ? new Date() : null,
        updated_at: new Date(),
      })
      .where(eq(tenant_sales_declaration.id, decl.id))
      .returning();

    // Compute exact turnover / MG billable rent if turnover terms exist on the contract
    const [ch] = await db
      .select()
      .from(contractCharge)
      .where(
        and(
          eq(contractCharge.contract_id, decl.contract_id),
          sql`${contractCharge.deleted_at} IS NULL`,
          sql`(${contractCharge.calc_basis}::text = 'pct_of_turnover' OR ${contractCharge.turnover_mode} IS NOT NULL)`
        )
      )
      .limit(1);

    const calculated_rent = ch
      ? computeTurnoverRent({
          turnover_mode: ch.turnover_mode || "higher_of_mg_or_pct",
          net_sales: parseFloat(String(updated.net_sales || 0)) || 0,
          // RR-69: Never treat ch.rate (%) as ₹ MG amount on legacy rows
            mg_amount: parseFloat(String(ch.mg_amount || 0)) || 0,
          turnover_pct: parseFloat(String(ch.turnover_pct || 0)) || 0,
          sales_breakpoint: parseFloat(String(ch.sales_breakpoint || 0)) || 0,
          sales_approved: newStatus === "approved",
        })
      : null;

    return NextResponse.json({ success: true, declaration: updated, calculated_rent });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to review sales declaration", message: err?.message }, { status: 500 });
  }
}
