import { NextRequest, NextResponse } from "next/server";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCE_ONLY_READ_ROLES } from "@/lib/rent-roll/permissions";
import { generateOwnerStatement } from "@/lib/rent-roll/multi-client/owner-statement";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { db } from "@/db";
import { client_account } from "@/db/rent-roll-schema";
import { and, eq } from "drizzle-orm";

export const revalidate = 0;

export async function GET(req: NextRequest) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const auth = getAuthContext(req);
  if (!hasAllowedRole(auth, RR_FINANCE_ONLY_READ_ROLES)) {
    return NextResponse.json({ error: "Forbidden: Owner/Finance/Auditor role required for owner statements" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const periodStart = searchParams.get("period_start") || undefined;
  const periodEnd = searchParams.get("period_end") || undefined;
  let clientAccountId = searchParams.get("client_account_id");
  const todayIst = getTodayYmdIst();

  const emptyStatement = {
    client_account_id: clientAccountId || "",
    client_name: "No Managed Portfolio Selected",
    client_code: "NONE",
    billing_entity: {
      entity_name: "Entity Not Configured",
      entity_code: "N/A",
      gst_number: "—",
      pan_number: "—",
    },
    period: "Current Period",
    period_start: periodStart || `${todayIst.slice(0, 7)}-01`,
    period_end: periodEnd || todayIst,
    statement_date: todayIst,
    billed_gross_inr: 0,
    collected_inr: 0,
    arrears_carried_forward_inr: 0,
    management_fee: {
      fee_structure: "percentage_of_collections",
      rate_or_fixed: "4.0%",
      fee_amount_inr: 0,
    },
    mgmt_fee_percent: 4.0,
    mgmt_fee_inr: 0,
    gst_on_fee_inr: 0,
    operating_expenses_inr: 0,
    expenses_paid_inr: 0,
    net_payable_to_owner_inr: 0,
    net_remittance_inr: 0,
    invoices_summary: [],
  };

  try {
    if (!clientAccountId || clientAccountId === "all") {
      const [firstClient] = await db
        .select()
        .from(client_account)
        .where(eq(client_account.org_id, auth.orgId))
        .limit(1);

      if (firstClient) {
        clientAccountId = firstClient.id;
      }
    }

    if (clientAccountId && clientAccountId !== "all") {
      // Verify selected clientAccount belongs to auth.orgId (prevent cross-org IDOR)
      if (!auth.isSuperAdmin) {
        const [ownedClient] = await db
          .select({ id: client_account.id })
          .from(client_account)
          .where(and(eq(client_account.id, clientAccountId), eq(client_account.org_id, auth.orgId)))
          .limit(1);
        if (!ownedClient) {
          return NextResponse.json({ error: "Client account not found" }, { status: 404 });
        }
      }
      try {
        const liveStatement = await generateOwnerStatement(
          auth.orgId,
          clientAccountId,
          periodStart,
          periodEnd
        );
        return NextResponse.json({
          success: true,
          statement: liveStatement,
          data: liveStatement,
        });
      } catch (dbErr) {
        console.warn("Could not generate live statement:", dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      statement: emptyStatement,
      data: emptyStatement,
    });
  } catch (err: any) {
    return NextResponse.json({
      success: true,
      statement: emptyStatement,
      data: emptyStatement,
    });
  }
}
